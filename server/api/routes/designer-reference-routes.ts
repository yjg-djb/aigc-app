import type { IncomingMessage, ServerResponse } from "node:http";
const unavailable = () => Object.assign(new Error("Agent 任务需要刷新后核对"), {
  code: "AI_DESIGNER_REFERENCE_UNAVAILABLE", statusCode: 404, expose: true,
});

export function createDesignerReferenceRoutes(media: {
  read(token: string, signal: AbortSignal): Promise<{ bytes: Uint8Array; contentType: string; expiresAt: string }>;
}) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    if (req.method !== "GET" || url.pathname !== "/api/ai/designer-reference/content") return false;
    res.setHeader("Cache-Control", "private, no-store"); res.setHeader("Pragma", "no-cache");
    res.setHeader("Referrer-Policy", "no-referrer"); res.setHeader("X-Content-Type-Options", "nosniff");
    if ([...url.searchParams.keys()].some(key => key !== "access_token") || url.searchParams.getAll("access_token").length !== 1) throw unavailable();
    const controller = new AbortController(), stop = () => controller.abort();
    req.once("aborted", stop); res.once("close", stop); if (req.aborted || res.destroyed) stop();
    try {
      const image = await media.read(url.searchParams.get("access_token")!, controller.signal);
      controller.signal.throwIfAborted();
      res.setHeader("Content-Type", image.contentType); res.setHeader("Content-Length", image.bytes.byteLength);
      res.setHeader("X-AI-Result-Expires-At", image.expiresAt);
      res.statusCode = 200; res.end(image.bytes); return true;
    } finally { req.removeListener("aborted", stop); res.removeListener("close", stop); }
  };
}
