import { MobileApiError } from "./apiError.ts";

export const PRIVATE_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export type PrivateImageResponse = { readonly dataUri: string; readonly expiresAt: string };
export const privateImagePathPattern = /^\/api\/ai\/private-results\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/content$/u;
const invalid = () => new MobileApiError({ kind: "protocol", code: "PRIVATE_IMAGE_RESPONSE_INVALID", message: "私有图片暂不可显示，请重新读取。" });

/** Streaming response only. Never buffer an unbounded native XHR response or persist a preview. */
export async function readPrivateImage(response: Response, signal: AbortSignal): Promise<PrivateImageResponse> {
  const type = response.headers.get("Content-Type"), lengthText = response.headers.get("Content-Length"), expiresAt = response.headers.get("X-AI-Result-Expires-At");
  const length = Number(lengthText), cache = response.headers.get("Cache-Control")?.split(",").map(s => s.trim().toLowerCase());
  const reader = response.body?.getReader();
  if (!reader) throw new MobileApiError({ kind: "configuration", code: "PRIVATE_IMAGE_STREAM_UNAVAILABLE", message: "当前构建暂不支持私有图片读取。" });
  let cancellation: Promise<unknown> | null = null;
  const stop = () => { cancellation = reader.cancel().then(() => null, cause => cause); };
  signal.addEventListener("abort", stop, { once: true });
  try {
    signal.throwIfAborted();
    if (response.status !== 200 || !type || !["image/png", "image/jpeg", "image/webp"].includes(type) || !lengthText || !/^[1-9]\d*$/u.test(lengthText) ||
      !Number.isSafeInteger(length) || length > PRIVATE_IMAGE_MAX_BYTES || !cache?.includes("no-store") || !cache.includes("private") ||
      !expiresAt || !/^\d{4}-\d{2}-\d{2}T/u.test(expiresAt) || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) throw invalid();
    const bytes = new Uint8Array(length); let offset = 0, chunks = 0;
    while (true) {
      const item = await reader.read(); signal.throwIfAborted(); if (item.done) break;
      if (Object.prototype.toString.call(item.value) !== "[object Uint8Array]" || ++chunks > 1024 || item.value.byteLength > length - offset) throw invalid();
      bytes.set(item.value, offset); offset += item.value.byteLength;
    }
    if (offset !== length || Date.parse(expiresAt) <= Date.now()) throw invalid();
    const signature = type === "image/png" ? [137,80,78,71,13,10,26,10].every((b,i) => bytes[i] === b)
      : type === "image/jpeg" ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : [82,73,70,70].every((b,i) => bytes[i] === b) && [87,69,66,80].every((b,i) => bytes[i+8] === b);
    if (!signature) throw invalid();
    const encoded: string[] = [];
    for (let start = 0; start < bytes.length; start += 24576) encoded.push(btoa(String.fromCharCode(...bytes.subarray(start, start + 24576))));
    return { dataUri: `data:${type};base64,${encoded.join("")}`, expiresAt: new Date(expiresAt).toISOString() };
  } finally {
    signal.removeEventListener("abort", stop);
    try { if (cancellation) await cancellation.then(failure => { if (failure) throw failure; }); else await reader.cancel(); }
    finally { reader.releaseLock(); }
  }
}
