import { createHash } from "node:crypto";
import { tryOnError } from "../context/display-try-on.ts";
import { isRelativeCatalogImageAddress } from "../context/catalog-image-address.ts";

/** The caller supplies a repository-resolved URL. Deployment owns the origin allowlist. */
export function createTryOnCatalogImageReader(allowedOrigins: readonly string[], fetcher: typeof fetch = fetch, relativeOrigin?: string) {
  const origins = new Set(allowedOrigins.map(value => {
    let url: URL;
    try { url = new URL(value); } catch { throw tryOnError("AI_TRY_ON_MEDIA_CONFIGURATION_INVALID", 500); }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw tryOnError("AI_TRY_ON_MEDIA_CONFIGURATION_INVALID", 500);
    return url.origin;
  }));
  return async (address: string, signal: AbortSignal) => {
    signal.throwIfAborted();
    let url: URL;
    try { url = isRelativeCatalogImageAddress(address) && relativeOrigin ? new URL(address, relativeOrigin) : new URL(address); } catch { throw tryOnError("AI_TRY_ON_IMAGE_ORIGIN_UNAVAILABLE", 409); }
    if (url.protocol !== "https:" || url.username || url.password || url.hash || address.length > 8192 || !origins.has(url.origin)) {
      throw tryOnError("AI_TRY_ON_IMAGE_ORIGIN_UNAVAILABLE", 409);
    }
    const controller = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    controller.throwIfAborted();
    const response = await fetcher(url.href, { signal: controller, redirect: "error", credentials: "omit", cache: "no-store",
      headers: { Accept: "image/png, image/jpeg, image/webp" } });
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const stopReading = () => {
      // Close a pending read even when a supplied transport does not connect its
      // response stream to the fetch signal. The loop reports the abort reason.
      void reader?.cancel(controller.reason).catch(() => {});
    };
    try {
      controller.throwIfAborted();
      const contentType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      const size = response.headers.get("content-length");
      if (response.status !== 200 || response.redirected || !response.body
        || !["image/png", "image/jpeg", "image/webp"].includes(contentType ?? "")
        || size !== null && (!/^\d+$/u.test(size) || Number(size) < 16 || Number(size) > 8 * 1024 * 1024)) throw tryOnError("AI_TRY_ON_IMAGE_UNAVAILABLE", 409);
      reader = response.body.getReader();
      controller.addEventListener("abort", stopReading, { once: true });
      controller.throwIfAborted();
      const chunks: Uint8Array[] = []; let length = 0;
      while (true) {
        const chunk = await reader.read(); controller.throwIfAborted(); if (chunk.done) break;
        length += chunk.value.byteLength;
        if (length > 8 * 1024 * 1024 || chunks.length >= 4096) throw tryOnError("AI_TRY_ON_IMAGE_TOO_LARGE", 413);
        chunks.push(chunk.value);
      }
      const bytes = Buffer.concat(chunks, length);
      const signature = contentType === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : contentType === "image/jpeg" ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
          : bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP";
      if (!signature || length < 16 || size !== null && Number(size) !== length) throw tryOnError("AI_TRY_ON_IMAGE_INVALID", 409);
      return { bytes, contentType: contentType as "image/png" | "image/jpeg" | "image/webp", sha256: createHash("sha256").update(bytes).digest("hex") };
    } finally {
      controller.removeEventListener("abort", stopReading);
      if (reader) { await reader.cancel(); reader.releaseLock(); } else await response.body?.cancel();
    }
  };
}
