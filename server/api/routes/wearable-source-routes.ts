import type { IncomingMessage, ServerResponse } from "node:http";
import { send } from "../http.mjs";
import { privateResultId, AI_PRIVATE_RESULT_MAX_BYTES } from "../../context/ai-private-result.ts";
import { tryOnError, tryOnSource, type TryOnSource } from "../../context/display-try-on.ts";
import { wearableSlots, type WearableSourceView } from "../../context/wearable-display.ts";

export interface WearableSourceRouteServices {
  readonly list: (user: string, source: TryOnSource, after?: string) => Promise<{ readonly items: readonly WearableSourceView[]; readonly nextAfter: string | null }>;
  readonly inspectView: (user: string, source: TryOnSource, id: string) => Promise<WearableSourceView>;
  readonly readSource: (user: string, source: TryOnSource, id: string, signal: AbortSignal) => Promise<{ readonly bytes: Uint8Array;
    readonly contentType: "image/jpeg" | "image/png" | "image/webp"; readonly expiresAt: string }>;
}
function safeView(value: WearableSourceView, source: TryOnSource, expectedId?: string): WearableSourceView {
  if (!value || value.source !== source || expectedId !== undefined && value.id !== expectedId
    || typeof value.title !== "string" || !value.title.trim() || Array.from(value.title).length > 500
    || value.slot !== null && !(wearableSlots as readonly string[]).includes(value.slot)
    || value.unavailableReason !== null && (typeof value.unavailableReason !== "string" || value.unavailableReason.length > 160)
    || value.unavailableReason === null && (value.slot === null || value.contentPath !== `/api/ai/wearable/sources/${source}/${privateResultId(value.id)}/content`)
    || value.unavailableReason !== null && (value.slot !== null || value.contentPath !== null)) throw tryOnError("AI_WEARABLE_SOURCE_MISMATCH", 502);
  return Object.freeze({ source, id: privateResultId(value.id), productKey: privateResultId(value.productKey),
    productId: value.productId === null ? null : privateResultId(value.productId),
    variantId: value.variantId === null ? null : privateResultId(value.variantId), title: value.title,
    slot: value.slot, contentPath: value.contentPath, unavailableReason: value.unavailableReason });
}
export function createWearableSourceRoutes(options: { authenticate(req: IncomingMessage): Promise<{ readonly accountId: string }>;
  readonly service?: WearableSourceRouteServices }) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    const root = "/api/ai/wearable/sources", match = /^\/api\/ai\/wearable\/sources\/(work|favorite|cart)\/([0-9a-f-]{36})(?:\/(content))?$/u.exec(url.pathname);
    if (req.method !== "GET" || url.pathname !== root && !match) return false;
    if (!options.service) throw tryOnError("AI_WEARABLE_NOT_CONFIGURED", 503);
    if (match && url.search || !match && (url.searchParams.getAll("source").length !== 1 || url.searchParams.getAll("after").length > 1
      || [...url.searchParams.keys()].some(key => key !== "source" && key !== "after"))) throw tryOnError();
    const controller = new AbortController(), stop = () => { if (!res.writableEnded) controller.abort(); };
    req.once("aborted", stop); res.once("close", stop);
    try {
      const { accountId } = await options.authenticate(req); controller.signal.throwIfAborted();
      res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache"); res.setHeader("X-Content-Type-Options", "nosniff");
      if (!match) {
        const source = tryOnSource(url.searchParams.get("source")), after = url.searchParams.get("after") ?? undefined;
        const page = await options.service.list(accountId, source, after === undefined ? undefined : privateResultId(after));
        if (!page || !Array.isArray(page.items) || page.items.length > 50) throw tryOnError("AI_WEARABLE_SOURCE_MISMATCH", 502);
        const items = page.items.map(item => safeView(item, source)), ids = items.map(item => item.id);
        if (new Set(ids).size !== ids.length || after && ids.includes(after) || page.nextAfter !== null && page.nextAfter === after)
          throw tryOnError("AI_WEARABLE_SOURCE_MISMATCH", 502);
        send(res, 200, { items, nextAfter: page.nextAfter === null ? null : privateResultId(page.nextAfter) }); return true;
      }
      const source = tryOnSource(match[1]), id = privateResultId(match[2]);
      if (!match[3]) { send(res, 200, safeView(await options.service.inspectView(accountId, source, id), source, id)); return true; }
      const value = await options.service.readSource(accountId, source, id, controller.signal); controller.signal.throwIfAborted();
      if (!(value.bytes instanceof Uint8Array) || value.bytes.byteLength < 16 || value.bytes.byteLength > AI_PRIVATE_RESULT_MAX_BYTES
        || !["image/jpeg", "image/png", "image/webp"].includes(value.contentType)
        || !Number.isFinite(Date.parse(value.expiresAt)) || Date.parse(value.expiresAt) <= Date.now())
        throw tryOnError("AI_WEARABLE_SOURCE_MEDIA_UNAVAILABLE", 404);
      res.setHeader("Content-Type", value.contentType); res.setHeader("Content-Length", String(value.bytes.byteLength));
      res.setHeader("X-AI-Result-Expires-At", value.expiresAt); res.statusCode = 200; res.end(value.bytes); return true;
    } finally { req.removeListener("aborted", stop); res.removeListener("close", stop); }
  };
}
