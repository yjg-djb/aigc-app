import { MobileApiError } from "./apiError.ts";
import { assertNotAborted } from "./assertNotAborted.ts";

export const PRIVATE_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export type PrivateImageResponse = { readonly dataUri: string; readonly expiresAt: string };
export const privateImagePathPattern = /^\/api\/ai\/private-results\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/content$/u;
const invalid = () => new MobileApiError({ kind: "protocol", code: "PRIVATE_IMAGE_RESPONSE_INVALID", message: "私有图片暂不可显示，请重新读取。" });

// Native runtimes need not expose the browser's btoa. Keep temporary strings bounded.
function encodeImageBytes(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", encoded: string[] = [];
  for (let start = 0; start < bytes.length; start += 24576) {
    const groups: string[] = [], end = Math.min(start + 24576, bytes.length);
    for (let i = start; i < end; i += 3) {
      const a = bytes[i]!, b = bytes[i + 1] ?? 0, c = bytes[i + 2] ?? 0;
      groups.push(alphabet[a >> 2]! + alphabet[((a & 3) << 4) | (b >> 4)]!
        + (i + 1 < end ? alphabet[((b & 15) << 2) | (c >> 6)]! : "=")
        + (i + 2 < end ? alphabet[c & 63]! : "="));
    }
    encoded.push(groups.join(""));
  }
  return encoded.join("");
}

/** Streaming response only. Never buffer an unbounded native XHR response or persist a preview. */
export async function readPrivateImage(response: Response, signal: AbortSignal): Promise<PrivateImageResponse> {
  const type = response.headers.get("Content-Type"), lengthText = response.headers.get("Content-Length"), expiresAt = response.headers.get("X-AI-Result-Expires-At");
  const length = Number(lengthText), cache = response.headers.get("Cache-Control")?.split(",").map(s => s.trim().toLowerCase());
  const reader = response.body?.getReader();
  if (!reader) throw new MobileApiError({ kind: "configuration", code: "PRIVATE_IMAGE_STREAM_UNAVAILABLE", message: "当前构建暂不支持私有图片读取。" });
  const cancellation: { pending: Promise<{ error: unknown } | null> | null } = { pending: null };
  const stop = () => { cancellation.pending = reader.cancel().then(() => null, error => ({ error })); };
  signal.addEventListener("abort", stop, { once: true });
  try {
    assertNotAborted(signal);
    if (response.status !== 200 || !type || !["image/png", "image/jpeg", "image/webp"].includes(type) || !lengthText || !/^[1-9]\d*$/u.test(lengthText) ||
      !Number.isSafeInteger(length) || length > PRIVATE_IMAGE_MAX_BYTES || !cache?.includes("no-store") || !cache.includes("private") ||
      !expiresAt || !/^\d{4}-\d{2}-\d{2}T/u.test(expiresAt) || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) throw invalid();
    const bytes = new Uint8Array(length); let offset = 0, chunks = 0;
    while (true) {
      const item = await reader.read(); assertNotAborted(signal); if (item.done) break;
      if (Object.prototype.toString.call(item.value) !== "[object Uint8Array]" || ++chunks > 1024 || item.value.byteLength > length - offset) throw invalid();
      bytes.set(item.value, offset); offset += item.value.byteLength;
    }
    if (offset !== length || Date.parse(expiresAt) <= Date.now()) throw invalid();
    const signature = type === "image/png" ? [137,80,78,71,13,10,26,10].every((b,i) => bytes[i] === b)
      : type === "image/jpeg" ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : [82,73,70,70].every((b,i) => bytes[i] === b) && [87,69,66,80].every((b,i) => bytes[i+8] === b);
    if (!signature) throw invalid();
    return { dataUri: `data:${type};base64,${encodeImageBytes(bytes)}`, expiresAt: new Date(expiresAt).toISOString() };
  } finally {
    signal.removeEventListener("abort", stop);
    try { if (cancellation.pending) await cancellation.pending.then(failure => { if (failure) throw failure.error; }); else await reader.cancel(); }
    finally { reader.releaseLock(); }
  }
}
