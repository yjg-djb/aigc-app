import { signOssRequest, ossOrigin } from "./oss-private-transport.ts";
import type { OssPrivateResultStorageConfig } from "./oss-private-result-storage.ts";
import { createOssTransport } from "./oss-private-transport.ts";
import { ossPrivateStorageIdentity, assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { materialError, materialKey, verifyMaterialBytes, type Material, type MaterialObjectStore, type MaterialObjectCleaner } from "../context/creative-material.ts";

/** Separate immutable prefix; the existing private-result storage policy is unchanged. */
export function createMaterialOssStore(config: OssPrivateResultStorageConfig, privacy: (signal: AbortSignal) => Promise<void>, fetcher: typeof fetch = fetch): MaterialObjectStore & MaterialObjectCleaner {
  const storageIdentity=ossPrivateStorageIdentity(config), request=createOssTransport(config,fetcher);
  const origin = ossOrigin({ ...config, internal: false });
  const check = (m: Pick<Material,"id"|"ownerId"|"objectKey"|"contentType"|"storageIdentity">) => { assertPrivateStorageIdentity(m.storageIdentity,storageIdentity);if (m.objectKey !== materialKey(m.ownerId, m.id, m.contentType)) throw materialError("STORAGE_INVALID", 500); };
  async function read(m: Material, signal: AbortSignal) {
    check(m); await privacy(signal);
    const response = await fetcher(`${origin}/${m.objectKey}`, { method: "GET", redirect: "error", signal,
      headers: signOssRequest({ ...config, key: m.objectKey, method: "GET", headers: {}, now: new Date() }) });
    if (response.status !== 200 || response.headers.get("content-length") !== String(m.byteLength)
      || response.headers.get("content-type") !== m.contentType || response.headers.get("x-oss-server-side-encryption") !== "AES256"
      || response.headers.get("cache-control") !== "private, no-store" || response.headers.has("x-oss-version-id")) {
      await response.body?.cancel(); throw materialError("UPLOAD_NOT_CONFIRMED");
    }
    const reader = response.body?.getReader(); if (!reader) throw materialError("CONTENT_MISSING");
    let size = 0; const chunks: Uint8Array[] = [];
    try { while (true) { signal.throwIfAborted(); const next = await reader.read(); if (next.done) break;
      if (next.value.byteLength > m.byteLength - size) throw materialError("CONTENT_MISMATCH");
      size += next.value.byteLength; chunks.push(next.value);
    } } finally { await reader.cancel(); reader.releaseLock(); }
    const bytes = Buffer.concat(chunks, size); const sha = verifyMaterialBytes(m, bytes);
    if (m.sha256 && m.sha256 !== sha) throw materialError("CONTENT_MISMATCH"); return bytes;
  }
  async function sign(m: Material) {
    check(m); if (m.state !== "reserved") throw materialError("ALREADY_UPLOADED");
    await privacy(AbortSignal.timeout(config.timeoutMs)); const now = new Date();
    return { url: `${origin}/${m.objectKey}`, method: "PUT" as const, expiresAt: new Date(now.getTime() + 300000).toISOString(),
      headers: signOssRequest({ ...config, method: "PUT", key: m.objectKey, now, headers: {
        "content-type": m.contentType, "content-length": String(m.byteLength),
        "content-md5": Buffer.from(m.md5, "hex").toString("base64"), "cache-control": "private, no-store",
        "x-oss-object-acl": "private", "x-oss-server-side-encryption": "AES256", "x-oss-forbid-overwrite": "true",
      } }) };
  }
  return { storageIdentity, sign, read, async removeMaterial(m,external) {
    check(m);if(m.state!=="revoked") throw materialError("ERASURE_NOT_REVOKED");
    const signal=AbortSignal.any([external,AbortSignal.timeout(config.timeoutMs)]);await privacy(signal);
    const deleted=await request({method:"DELETE",key:m.objectKey,maxBytes:65536,signal});
    if(deleted.status!==204 || deleted.headers.has("x-oss-version-id") || deleted.headers.has("x-oss-delete-marker")) throw materialError("ERASURE_UNCONFIRMED",503);
    const head=await request({method:"HEAD",key:m.objectKey,maxBytes:65536,signal});
    if(head.status!==404 || head.headers.has("x-oss-version-id") || head.headers.has("x-oss-delete-marker")) throw materialError("ERASURE_UNCONFIRMED",503);
    await privacy(signal);signal.throwIfAborted();return {objectKey:m.objectKey,outcome:"absence_observed"};
  }, async write(m, bytes, signal) {
    verifyMaterialBytes(m, bytes); const upload = await sign(m);
    const result = await fetcher(upload.url, { method: "PUT", headers: upload.headers, body: Buffer.from(bytes), redirect: "error", signal });
    await result.body?.cancel(); if (result.status !== 200 && result.status !== 409) throw materialError("UPLOAD_FAILED", 503);
    // A lost PUT response or immutable-object conflict is resolved by exact byte verification.
    await read(m, signal);
  } };
}
