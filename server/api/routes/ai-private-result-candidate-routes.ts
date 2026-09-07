import type { IncomingMessage, ServerResponse } from "node:http";
const extensions = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;
const failure = (code: string, statusCode: number) => Object.assign(new Error("私有生成结果不可访问，请刷新后重试。"), { code, statusCode, expose: true });

/** Explicit candidate; neither a public object URL nor registration route is exposed. */
export function createPrivateResultCandidateRoutes(dependencies: {
  readonly service: {
    read(userId: string, id: string, signal: AbortSignal): Promise<{ readonly bytes: Uint8Array; readonly contentType: keyof typeof extensions; readonly expiresAt: string }>;
    revoke(userId: string, id: string): Promise<void>;
  };
  authenticate(req: IncomingMessage): Promise<{ readonly accountId: string }>;
}) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    const match = /^\/api\/ai\/private-results\/([0-9a-f-]{36})(\/content)?$/u.exec(url.pathname);
    if (!match || !(req.method === "GET" && match[2] || req.method === "DELETE" && !match[2])) return false;
    res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache"); res.setHeader("X-Content-Type-Options", "nosniff");
    if (url.search) throw failure("AI_PRIVATE_RESULT_INPUT_INVALID", 400);
    const id = match[1]!, controller = new AbortController(), stop = () => controller.abort();
    req.once("aborted", stop); res.once("close", stop); if (req.aborted || res.destroyed) stop();
    try {
      const actor = await dependencies.authenticate(req);
      if (controller.signal.aborted) throw failure("AI_PRIVATE_RESULT_STOPPED", 499);
      if (req.method === "DELETE") { await dependencies.service.revoke(actor.accountId, id); res.statusCode = 204; res.end(); }
      else {
        const result = await dependencies.service.read(actor.accountId, id, controller.signal);
        if (controller.signal.aborted) throw failure("AI_PRIVATE_RESULT_STOPPED", 499);
        res.setHeader("Content-Type", result.contentType); res.setHeader("Content-Length", result.bytes.byteLength);
        res.setHeader("X-AI-Result-Expires-At", result.expiresAt);
        res.setHeader("Content-Disposition", `inline; filename="${id}.${extensions[result.contentType]}"`);
        res.statusCode = 200; res.end(result.bytes);
      }
      return true;
    } finally { req.removeListener("aborted", stop); res.removeListener("close", stop); }
  };
}
