import { signOssRequest, ossOrigin } from "./oss-private-transport.ts";
import type { OssPrivateResultStorageConfig } from "./oss-private-result-storage.ts";
import { materialError, materialKey, verifyMaterialBytes, type Material, type RevokedMaterial, type MaterialObjectStore } from "../context/creative-material.ts";

/** Separate immutable prefix; the existing private-result storage policy is unchanged. */
export function createMaterialOssStore(config: OssPrivateResultStorageConfig, privacy: (signal: AbortSignal) => Promise<void>, fetcher: typeof fetch = fetch): MaterialObjectStore {
  const origin = ossOrigin({ ...config, internal: false });
  const check = (m: Material) => { if (m.objectKey !== materialKey(m.ownerId, m.id, m.contentType)) throw materialError("STORAGE_INVALID", 500); };
  async function read(m: Material, signal: AbortSignal, route?: "public") {
    check(m); await privacy(signal);
    // Only a publication read may use the configured VPC endpoint. Signed uploads stay public.
    const readOrigin = route === "public" ? ossOrigin(config) : origin;
    const response = await fetcher(`${readOrigin}/${m.objectKey}`, { method: "GET", redirect: "error", signal,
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
  async function remove(m: RevokedMaterial, signal: AbortSignal) {
    // Only revoked materials (account deletion); OSS answers 204 whether or not the object existed.
    if (m.objectKey !== materialKey(m.ownerId, m.id, m.contentType) || m.state !== "revoked") throw materialError("STORAGE_INVALID", 500);
    await privacy(signal);
    const removed = await fetcher(`${origin}/${m.objectKey}`, { method: "DELETE", redirect: "error", signal,
      headers: signOssRequest({ ...config, key: m.objectKey, method: "DELETE", headers: {}, now: new Date() }) });
    await removed.body?.cancel(); if (removed.status !== 204) throw materialError("DELETE_UNCONFIRMED", 503);
    const head = await fetcher(`${origin}/${m.objectKey}`, { method: "HEAD", redirect: "error", signal,
      headers: signOssRequest({ ...config, key: m.objectKey, method: "HEAD", headers: {}, now: new Date() }) });
    await head.body?.cancel(); if (head.status !== 404) throw materialError("DELETE_UNCONFIRMED", 503);
  }
  return { sign, read, remove, async write(m, bytes, signal) {
    verifyMaterialBytes(m, bytes); const upload = await sign(m);
    const result = await fetcher(upload.url, { method: "PUT", headers: upload.headers, body: Buffer.from(bytes), redirect: "error", signal });
    await result.body?.cancel(); if (result.status !== 200 && result.status !== 409) throw materialError("UPLOAD_FAILED", 503);
    // A lost PUT response or immutable-object conflict is resolved by exact byte verification.
    await read(m, signal);
  } };
}
