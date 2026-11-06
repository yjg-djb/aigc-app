import type { IncomingMessage, ServerResponse } from "node:http";
import { tryOnError } from "../../context/display-try-on.ts";
import { AI_PRIVATE_RESULT_MAX_BYTES } from "../../context/ai-private-result.ts";

export interface WearableGrantReader {
  readGrant(token: string, signal: AbortSignal): Promise<{ readonly bytes: Uint8Array;
    readonly contentType: "image/jpeg" | "image/png" | "image/webp"; readonly expiresAt: string }>;
}

/** Only the short-lived opaque grant is public; the service rechecks its owner and source. */
export function createWearableMediaRoutes(service?: WearableGrantReader) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    if (url.pathname !== "/api/ai/wearable/source-media/content" || req.method !== "GET") return false;
    if (!service) throw tryOnError("AI_WEARABLE_NOT_CONFIGURED", 503);
    if ([...url.searchParams.keys()].join(",") !== "access_token") throw tryOnError();
    const token = url.searchParams.get("access_token");
    if (token === null || !/^[A-Za-z0-9_-]{43}$/u.test(token)) throw tryOnError();
    const controller = new AbortController();
    const stop = () => { if (!res.writableEnded) controller.abort(); };
    req.once("aborted", stop); res.once("close", stop);
    try {
      const value = await service.readGrant(token, controller.signal);
      controller.signal.throwIfAborted();
      if (!(value.bytes instanceof Uint8Array) || value.bytes.byteLength < 16 || value.bytes.byteLength > AI_PRIVATE_RESULT_MAX_BYTES
        || !["image/jpeg", "image/png", "image/webp"].includes(value.contentType)
        || !Number.isFinite(Date.parse(value.expiresAt)) || Date.parse(value.expiresAt) <= Date.now())
        throw tryOnError("AI_WEARABLE_SOURCE_MEDIA_UNAVAILABLE", 404);
      res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache");
      res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Content-Type", value.contentType);
      res.setHeader("Content-Length", String(value.bytes.byteLength)); res.setHeader("X-AI-Result-Expires-At", value.expiresAt);
      res.statusCode = 200; res.end(value.bytes); return true;
    } finally { req.removeListener("aborted", stop); res.removeListener("close", stop); }
  };
}
