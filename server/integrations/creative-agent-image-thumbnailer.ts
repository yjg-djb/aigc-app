import { createHash } from "node:crypto";
import { privateResultError } from "../context/ai-private-result.ts";
import { createCreativeAgentRequest } from "./creative-agent-http.ts";

/** A display copy of bytes the caller already authorized; never a source of truth. */
export interface CardThumbnailer {
  thumbnail(bytes: Uint8Array, contentType: string, signal: AbortSignal): Promise<Uint8Array>;
}
export const CARD_THUMBNAIL_EDGE = 640;
const KEYS = "byteLength,contentType,dataBase64,height,policy,sourceSha256,width";
const unavailable = () => privateResultError("AI_AGENT_MEDIA_THUMBNAIL_UNAVAILABLE", 503);
function record(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value); }

/** The engine's /media/image-thumbnail over the existing authenticated Agent transport. */
export function createCreativeAgentImageThumbnailer(options: {
  readonly baseUrl: string; readonly token: string; readonly timeoutMs: number; readonly fetcher: typeof fetch;
}): CardThumbnailer {
  if (options.token.length < 32 || !Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1) throw unavailable();
  const request = createCreativeAgentRequest({ ...options, timeoutMs: Math.min(options.timeoutMs, 15_000) });
  return Object.freeze({ async thumbnail(bytes: Uint8Array, contentType: string, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!["image/png", "image/jpeg", "image/webp"].includes(contentType) || bytes.byteLength < 16 || bytes.byteLength > 7_000_000) throw unavailable();
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    let response: unknown;
    try {
      response = await request("/media/image-thumbnail", { method: "POST", body: new Uint8Array(bytes), signal, headers: {
        "Content-Type": contentType, "Content-Length": String(bytes.byteLength), "X-Content-Sha256": sha256, "X-Thumbnail-Edge": String(CARD_THUMBNAIL_EDGE) } }, "binary");
    } catch { signal.throwIfAborted(); throw unavailable(); }
    signal.throwIfAborted();
    if (!record(response) || response.status !== 200 || !record(response.body)) throw unavailable();
    const body = response.body;
    if (Object.keys(body).sort().join(",") !== KEYS || body.policy !== "card-thumbnail-v1" || body.sourceSha256 !== sha256
      || body.contentType !== "image/jpeg" || typeof body.dataBase64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/u.test(body.dataBase64)
      || !Number.isSafeInteger(body.width) || !Number.isSafeInteger(body.height) || Number(body.width) < 1 || Number(body.height) < 1
      || Math.max(Number(body.width), Number(body.height)) > CARD_THUMBNAIL_EDGE) throw unavailable();
    const jpeg = Buffer.from(body.dataBase64, "base64");
    if (jpeg.toString("base64") !== body.dataBase64 || jpeg.byteLength !== body.byteLength || jpeg.byteLength > 400_000
      || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff) throw unavailable();
    return new Uint8Array(jpeg);
  } });
}
