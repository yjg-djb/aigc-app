import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import {
  ASSET_BUCKET,
  AI_ASSET_SIGNED_URL_TTL_SECONDS,
  configured,
  generatedDir,
  SUPABASE_SECRET_KEY,
  SUPABASE_URL,
} from "../config.mjs";

const storageAdmin = configured.database
  ? createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    })
  : null;

function imageFileInfo(contentType = "image/png") {
  const normalized = contentType.toLowerCase();
  if (normalized.includes("jpeg") || normalized.includes("jpg")) {
    return { extension: "jpg", contentType: "image/jpeg" };
  }
  if (normalized.includes("webp")) {
    return { extension: "webp", contentType: "image/webp" };
  }
  return { extension: "png", contentType: "image/png" };
}

export function storageAssetUri(bucket, objectPath) {
  return `storage://${bucket}/${objectPath}`;
}

export function parsePrivateAssetReference(reference) {
  const value = String(reference || "").trim();
  const storageMatch = value.match(/^storage:\/\/([^/]+)\/(.+)$/);
  if (storageMatch) {
    return storageMatch[1] === ASSET_BUCKET
      ? { bucket: storageMatch[1], path: storageMatch[2] }
      : null;
  }
  if (!SUPABASE_URL || !value.startsWith(`${SUPABASE_URL}/storage/v1/object/`)) {
    return null;
  }
  try {
    const url = new URL(value);
    const prefixes = [
      `/storage/v1/object/public/${ASSET_BUCKET}/`,
      `/storage/v1/object/sign/${ASSET_BUCKET}/`,
      `/storage/v1/object/authenticated/${ASSET_BUCKET}/`,
    ];
    const prefix = prefixes.find(item => url.pathname.startsWith(item));
    if (!prefix) return null;
    return {
      bucket: ASSET_BUCKET,
      path: decodeURIComponent(url.pathname.slice(prefix.length)),
    };
  } catch {
    return null;
  }
}

export function canonicalAssetReference(reference) {
  const parsed = parsePrivateAssetReference(reference);
  return parsed ? storageAssetUri(parsed.bucket, parsed.path) : reference;
}

export async function signAssetReference(reference) {
  const parsed = parsePrivateAssetReference(reference);
  if (!parsed || !storageAdmin) {
    return { imageUrl: reference, imageExpiresAt: null };
  }
  const { data, error } = await storageAdmin.storage
    .from(parsed.bucket)
    .createSignedUrl(parsed.path, AI_ASSET_SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) {
    throw Object.assign(new Error("私有设计素材暂时无法读取"), {
      statusCode: 503,
      cause: error,
    });
  }
  return {
    imageUrl: data.signedUrl,
    imageExpiresAt: new Date(
      Date.now() + AI_ASSET_SIGNED_URL_TTL_SECONDS * 1000,
    ).toISOString(),
  };
}

export async function downloadPrivateAsset(reference) {
  const parsed = parsePrivateAssetReference(reference);
  if (!parsed || !storageAdmin) return null;
  const { data, error } = await storageAdmin.storage
    .from(parsed.bucket)
    .download(parsed.path);
  if (error || !data) {
    throw Object.assign(new Error("私有设计素材暂时无法读取"), {
      statusCode: 503,
      cause: error,
    });
  }
  return {
    bytes: Buffer.from(await data.arrayBuffer()),
    type: data.type || "image/png",
    name: path.basename(parsed.path),
  };
}

export async function hydrateGeneratedAsset(asset) {
  if (!asset?.imageUrl) return asset;
  const signed = await signAssetReference(asset.imageUrl);
  return {
    ...asset,
    ...signed,
    storedImageUrl: canonicalAssetReference(asset.imageUrl),
  };
}

export async function hydrateFinalDesign(finalDesign = {}) {
  const versions = Array.isArray(finalDesign.versions)
    ? await Promise.all(finalDesign.versions.map(hydrateGeneratedAsset))
    : finalDesign.versions;
  const current = await hydrateGeneratedAsset(finalDesign);
  return {
    ...current,
    ...(versions ? { versions } : {}),
  };
}

export async function hydrateCreationRecord(record) {
  const imageReference = record?.payload?.item?.img;
  if (!imageReference) return record;
  const signed = await signAssetReference(imageReference);
  return {
    ...record,
    payload: {
      ...record.payload,
      assetExpiresAt: signed.imageExpiresAt,
      item: {
        ...record.payload.item,
        img: signed.imageUrl,
      },
    },
  };
}

export async function storeGeneratedImage(
  bytes,
  folder,
  id,
  generatedContentType,
  ownerId,
) {
  const file = imageFileInfo(generatedContentType);
  const ownerSegment = String(ownerId || "").trim();
  if (!/^[a-z0-9-]{1,80}$/i.test(ownerSegment)) {
    throw Object.assign(new Error("设计素材缺少有效所有者"), {
      statusCode: 400,
    });
  }
  const objectPath = `${ownerSegment}/${folder}/${id}.${file.extension}`;
  if (storageAdmin) {
    const { error } = await storageAdmin.storage
      .from(ASSET_BUCKET)
      .upload(objectPath, bytes, {
        cacheControl: "3600",
        contentType: file.contentType,
        upsert: true,
      });
    if (error) {
      throw Object.assign(new Error("设计素材持久化失败"), {
        statusCode: 503,
        cause: error,
      });
    }
    const storedImageUrl = storageAssetUri(ASSET_BUCKET, objectPath);
    const signed = await signAssetReference(storedImageUrl);
    return {
      ...signed,
      storedImageUrl,
      storageBucket: ASSET_BUCKET,
      storagePath: objectPath,
    };
  }

  await mkdir(generatedDir, { recursive: true });
  await writeFile(path.join(generatedDir, `${id}.${file.extension}`), bytes);
  const imageUrl = `/generated/${id}.${file.extension}`;
  return {
    imageUrl,
    imageExpiresAt: null,
    storedImageUrl: imageUrl,
    storageBucket: null,
    storagePath: `generated/${id}.${file.extension}`,
  };
}
