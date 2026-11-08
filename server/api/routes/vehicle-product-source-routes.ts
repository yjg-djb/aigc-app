import type { IncomingMessage, ServerResponse } from "node:http";
import { send } from "../http.mjs";
import { privateResultId, AI_PRIVATE_RESULT_MAX_BYTES } from "../../context/ai-private-result.ts";
import { tryOnError, tryOnSource, type TryOnSource } from "../../context/display-try-on.ts";
import type { VehicleDisplaySource } from "../../context/vehicle-product-display.ts";

export interface VehicleProductSourceServices {
  resolve(user: string, item: { source: TryOnSource; id: string }): Promise<VehicleDisplaySource>;
    readSource(user: string, source: TryOnSource, id: string, signal: AbortSignal): Promise<{ readonly bytes: Uint8Array;
      readonly contentType: "image/jpeg" | "image/png" | "image/webp"; readonly expiresAt: string }>;
}
export function createVehicleProductSourceRoutes(options: { authenticate(req: IncomingMessage): Promise<{ readonly accountId: string }>;
  readonly service: VehicleProductSourceServices }) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    const match = /^\/api\/ai\/vehicle-product\/sources\/(work|favorite|cart)\/([0-9a-f-]{36})(?:\/(content))?$/u.exec(url.pathname);
    if (req.method !== "GET" || !match) return false;
    if (url.search) throw tryOnError();
    const controller = new AbortController(), stop = () => { if (!res.writableEnded) controller.abort(); };
    req.once("aborted", stop); res.once("close", stop);
    try {
      const { accountId } = await options.authenticate(req), source = tryOnSource(match[1]), id = privateResultId(match[2]);
      controller.signal.throwIfAborted();
      res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache"); res.setHeader("X-Content-Type-Options", "nosniff");
      if (!match[3]) {
        const value = await options.service.resolve(accountId, { source, id });
        if (value.source !== source || value.id !== id || typeof value.title !== "string" || !value.title.trim() || Array.from(value.title).length > 500)
          throw tryOnError("AI_VEHICLE_SOURCE_MISMATCH", 502);
        send(res, 200, { source, id, productKey: privateResultId(value.productKey),
          productId: value.productId === null ? null : privateResultId(value.productId), variantId: value.variantId === null ? null : privateResultId(value.variantId),
          title: value.title, contentPath: `/api/ai/vehicle-product/sources/${source}/${id}/content` }); return true;
      }
      const value = await options.service.readSource(accountId, source, id, controller.signal); controller.signal.throwIfAborted();
      if (!(value.bytes instanceof Uint8Array) || value.bytes.byteLength < 16 || value.bytes.byteLength > AI_PRIVATE_RESULT_MAX_BYTES
        || !["image/jpeg", "image/png", "image/webp"].includes(value.contentType) || !Number.isFinite(Date.parse(value.expiresAt))
        || Date.parse(value.expiresAt) <= Date.now()) throw tryOnError("AI_TRY_ON_SOURCE_MEDIA_UNAVAILABLE", 404);
      res.setHeader("Content-Type", value.contentType); res.setHeader("Content-Length", String(value.bytes.byteLength));
      res.setHeader("X-AI-Result-Expires-At", value.expiresAt); res.statusCode = 200; res.end(value.bytes); return true;
    } finally { req.removeListener("aborted", stop); res.removeListener("close", stop); }
  };
}
