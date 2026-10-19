import type { IncomingMessage, ServerResponse } from "node:http";

export function createAgentMediaRoutes(dependencies: {
  readonly media: {
    read(token: string, signal: AbortSignal): Promise<{ readonly bytes: Uint8Array; readonly contentType: string; readonly expiresAt: string }>;
    readModel(userId: string, modelId: string, signal: AbortSignal): Promise<{ readonly bytes: Uint8Array; readonly contentType: string; readonly expiresAt: string }>;
    readModelCard(userId: string, modelId: string, signal: AbortSignal): Promise<{ readonly bytes: Uint8Array; readonly contentType: string; readonly expiresAt: string }>;
    listModels(userId: string, after?: string): Promise<readonly { readonly id: string; readonly title: string }[]>;
  };
  authenticate(req: IncomingMessage): Promise<{ readonly accountId: string }>;
}) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    const model = /^\/api\/ai\/system-models\/([0-9a-f-]{36})\/(content|card)$/u.exec(url.pathname);
    if (req.method !== "GET" || !(model || ["/api/ai/agent-media/content", "/api/ai/system-models"].includes(url.pathname))) return false;
    res.setHeader("Cache-Control", "private, no-store"); res.setHeader("Pragma", "no-cache");
    res.setHeader("Referrer-Policy", "no-referrer"); res.setHeader("X-Content-Type-Options", "nosniff");
    const fail = () => Object.assign(new Error("素材不可访问。"), { code: "AI_AGENT_MEDIA_UNAVAILABLE", statusCode: 404, expose: true });
    const content = !!model || url.pathname.endsWith("/content"), key = content ? "access_token" : "after";
    if ((model && url.search) || [...url.searchParams.keys()].some(name => name !== key) || url.searchParams.getAll(key).length > 1) throw fail();
    const controller = new AbortController(), stop = () => controller.abort();
    req.once("aborted", stop); res.once("close", stop); if (req.aborted || res.destroyed) stop();
    try {
      if (content) {
        const result = model
          ? await (model[2] === "card" ? dependencies.media.readModelCard : dependencies.media.readModel)((await dependencies.authenticate(req)).accountId, model[1]!, controller.signal)
          : await dependencies.media.read(url.searchParams.get(key) ?? "", controller.signal);
        controller.signal.throwIfAborted();
        res.setHeader("Content-Type", result.contentType); res.setHeader("Content-Length", result.bytes.byteLength);
        res.setHeader("Content-Disposition", 'inline; filename="agent-reference"'); res.setHeader("X-AI-Result-Expires-At", result.expiresAt);
        res.statusCode = 200; res.end(result.bytes);
      } else {
        const actor = await dependencies.authenticate(req), models = await dependencies.media.listModels(actor.accountId, url.searchParams.get(key) ?? undefined);
        controller.signal.throwIfAborted(); res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.statusCode = 200; res.end(JSON.stringify({ models: models.map(item => ({ ...item, contentPath: `/api/ai/system-models/${item.id}/content` })), nextAfter: models.length === 100 ? models.at(-1)!.id : null }));
      }
      return true;
    } finally { req.removeListener("aborted", stop); res.removeListener("close", stop); }
  };
}
