import { createHmac, randomUUID } from "node:crypto";
import { safetyError } from "../context/agent-safety-review.ts";
import type { OssCredentials } from "../engines/oss-private-transport.ts";

const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/gu, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
/** Aliyun RPC v1 body signing, as used by the official pop-core client. Never place credentials in a URL. */
export function aliyunRpcBody(credentials: OssCredentials, action: "DescribeUploadToken" | "ImageModeration", parameters: Readonly<Record<string, string>>, now = new Date(), nonce = randomUUID()) {
  const fields = { ...parameters, Action: action, Version: "2022-03-02", Format: "JSON", SignatureMethod: "HMAC-SHA1", SignatureVersion: "1.0",
    AccessKeyId: credentials.accessKeyId, Timestamp: now.toISOString().replace(/\.\d{3}/u, ""), SignatureNonce: nonce,
    ...(credentials.sessionToken ? { SecurityToken: credentials.sessionToken } : {}) };
  const canonical = Object.entries(fields).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, value]) => `${encode(key)}=${encode(value)}`).join("&");
  const signature = createHmac("sha1", `${credentials.secretAccessKey}&`).update(`POST&%2F&${encode(canonical)}`).digest("base64");
  return `${canonical}&Signature=${encode(signature)}`;
}
export function greenRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw safetyError("AI_SAFETY_RESPONSE_UNKNOWN");
  return value as Record<string, unknown>;
}

/** One bounded HTTP exchange, with cancellation even for a transport that ignores AbortSignal. */
export async function greenWire(fetcher: typeof fetch, url: string, init: RequestInit, signal: AbortSignal, maxBytes: number) {
  signal.throwIfAborted(); let reader: ReadableStreamDefaultReader<Uint8Array> | undefined, rejectAbort!: (error: Error) => void;
  const stopped = new Promise<never>((_, reject) => { rejectAbort = reject; });
  const onAbort = () => rejectAbort(safetyError("AI_SAFETY_RESPONSE_UNKNOWN"));
  signal.addEventListener("abort", onAbort, { once: true });
  const operation = async () => {
    const response = await fetcher(url, { ...init, signal, redirect: "error", credentials: "omit", cache: "no-store" });
    if (signal.aborted) { await response.body?.cancel(); throw safetyError(); }
    if (response.status !== 200 || response.redirected) { await response.body?.cancel(); throw safetyError(); }
    const length = response.headers.get("content-length");
    if (length !== null && (!/^\d+$/u.test(length) || Number(length) > maxBytes)) { await response.body?.cancel(); throw safetyError(); }
    const chunks: Uint8Array[] = []; let total = 0, count = 0;
    if (response.body) {
      reader = response.body.getReader();
      try {
        while (true) { const item = await reader.read(); signal.throwIfAborted(); if (item.done) break;
          if (++count > 4096 || item.value.byteLength > maxBytes - total) throw safetyError();
          chunks.push(item.value); total += item.value.byteLength;
        }
      } finally { await reader.cancel(); reader.releaseLock(); reader = undefined; }
    }
    if (length !== null && Number(length) !== total) throw safetyError();
    return { headers: response.headers, bytes: Buffer.concat(chunks, total) };
  };
  try { return await Promise.race([operation(), stopped]); }
  catch { throw safetyError("AI_SAFETY_RESPONSE_UNKNOWN"); }
  finally { signal.removeEventListener("abort", onAbort); }
}
