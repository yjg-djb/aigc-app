import { createHash } from "node:crypto";
import { productPhotoPath, parseProductPhotoKey, type ProductAssetStorage } from "../context/product-assets.ts";
import { ossOrigin, signOssRequest } from "./oss-private-transport.ts";
import type { OssPrivateResultStorageConfig } from "./oss-private-result-storage.ts";

const failure = (code: string, statusCode = 503) => Object.assign(new Error("商品图片暂时无法保存，请稍后重试"), { statusCode, code, retryable: statusCode >= 500, expose: true });
const MAX_BYTES = 6 * 1024 * 1024;

async function body(response: Response, limit: number): Promise<Buffer> {
  const declared = response.headers.get("content-length");
  if (declared !== null && (!/^\d+$/u.test(declared) || Number(declared) > limit)) { await response.body?.cancel(); throw failure("PRODUCT_PHOTO_TOO_LARGE", 502); }
  const reader = response.body?.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    try {
      while (true) {
        const next = await reader.read(); if (next.done) break;
        if (next.value.byteLength > limit - size) throw failure("PRODUCT_PHOTO_TOO_LARGE", 502);
        size += next.value.byteLength; chunks.push(next.value);
      }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  }
  return Buffer.concat(chunks, size);
}

/**
 * Store product photos in the platform's existing private OSS bucket, under the creation-materials/ prefix its access key
 * is already granted (no new credential or bucket policy). Objects are content-addressed, private, AES256 and never
 * overwritten; the public reads them only through the platform API (product-asset-service readPublicPhoto).
 */
export function createProductPhotoOssStorage(config: OssPrivateResultStorageConfig, publicBase: string,
  privacy: (signal: AbortSignal) => Promise<void>, fetcher: typeof fetch = fetch): ProductAssetStorage {
  const origin = ossOrigin(config), base = publicBase.replace(/\/+$/u, "");
  const call = (method: "GET" | "PUT", key: string, signal: AbortSignal, headers: Record<string, string> = {}, payload?: Buffer) =>
    fetcher(`${origin}/${key}`, { method, redirect: "error", signal, ...(payload ? { body: new Uint8Array(payload) } : {}),
      headers: signOssRequest({ ...config, method, key, headers, now: new Date() }) });
  async function read(key: string, signal: AbortSignal) {
    const parsed = parseProductPhotoKey(key);
    if (!parsed) throw failure("PRODUCT_PHOTO_KEY_INVALID", 400);
    const response = await call("GET", key, signal);
    if (response.status === 404) { await response.body?.cancel(); return null; }
    const bytes = await body(response, MAX_BYTES);
    if (response.status !== 200 || response.headers.get("content-type") !== parsed.contentType || response.headers.get("x-oss-server-side-encryption") !== "AES256"
      || createHash("sha256").update(bytes).digest("hex") !== parsed.sha256) throw failure("PRODUCT_PHOTO_CORRUPT", 502);
    const modified = Date.parse(response.headers.get("last-modified") ?? "");
    return { bytes, contentType: parsed.contentType, lastModified: Number.isFinite(modified) ? new Date(modified) : null };
  }
  return {
    configured: true,
    provider: "aliyun-oss-platform",
    publicPhotoBaseUrl: base,
    async store({ key, contentType, bytes }) {
      const parsed = parseProductPhotoKey(key);
      if (!parsed || parsed.contentType !== contentType || createHash("sha256").update(bytes).digest("hex") !== parsed.sha256) throw failure("PRODUCT_PHOTO_KEY_INVALID", 400);
      const signal = AbortSignal.timeout(config.timeoutMs * 3);
      await privacy(signal);  // The bucket must still be private and unversioned before anything is written.
      const put = await call("PUT", key, signal, {
        "content-length": String(bytes.length), "content-type": contentType, "content-md5": createHash("md5").update(bytes).digest("base64"),
        "cache-control": "private, no-store", "x-oss-object-acl": "private", "x-oss-server-side-encryption": "AES256", "x-oss-forbid-overwrite": "true",
      }, Buffer.from(bytes));
      await put.body?.cancel();
      // Content-addressed: an existing object under the same key is the same photo; verify it, never overwrite.
      if (put.status !== 200 && put.status !== 409) throw failure("OBJECT_STORAGE_UPLOAD_FAILED");
      const stored = await read(key, signal);
      if (!stored || !stored.bytes.equals(bytes)) throw failure("OBJECT_STORAGE_UPLOAD_FAILED");
      return { path: key, url: base + productPhotoPath(parsed.storeId, parsed.sha256, parsed.extension) };
    },
    read: (key, signal) => read(key, signal),
  };
}
