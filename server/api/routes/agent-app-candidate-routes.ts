import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody } from "../http.mjs";
import { sendAgentTask } from "./agent-billing-response.ts";

const failure = () => Object.assign(new Error("Agent 请求参数无效"), { code: "AI_AGENT_APP_INPUT_INVALID", statusCode: 400, expose: true });
const extensions = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;
/** Explicit App API contract; the host supplies its existing authenticated account. */
export function createAgentAppCandidateRoutes(dependencies: {
  authenticate(req: IncomingMessage): Promise<{ readonly accountId: string }>;
  readonly service: {
    policies(): unknown;
    create(userId: string, kind: "creative" | "display", body: unknown): Promise<unknown>;
    get(userId: string, id: string): Promise<unknown>;
    displaySource(userId: string, id: string): Promise<unknown>;
    list(userId: string, projectId: string): Promise<unknown>;
    history(userId: string, query: unknown): Promise<unknown>;
    confirmation(userId: string, id: string): Promise<unknown>;
    confirm(userId: string, id: string, body: unknown): Promise<unknown>;
    cancel(userId: string, id: string, body: unknown): Promise<unknown>;
  };
  readonly displayResults: { read(userId: string, id: string, assetId: string, signal: AbortSignal): Promise<{ readonly bytes: Uint8Array; readonly contentType: keyof typeof extensions; readonly expiresAt: string }> };
}) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    const root = "/api/ai/agent-tasks", path = url.pathname;
    const create = /^\/api\/ai\/agent-tasks\/(creative|display)$/u.exec(path);
    const task = /^\/api\/ai\/agent-tasks\/([0-9a-f-]{36})(\/(?:confirm|cancel))?$/u.exec(path);
    const source = /^\/api\/ai\/agent-tasks\/([0-9a-f-]{36})\/display-source$/u.exec(path);
    const confirmation = /^\/api\/ai\/agent-tasks\/([0-9a-f-]{36})\/confirmation$/u.exec(path);
    const image = /^\/api\/ai\/display-results\/([0-9a-f-]{36})\/assets\/([0-9a-f-]{36})\/content$/u.exec(path);
    const policy = path === `${root}/policies`;
    const history = path === `${root}/history`;
    if (!(req.method === "GET" && (path === root || policy || history || image || source || confirmation || task && !task[2]) || req.method === "POST" && (create || task?.[2]))) return false;
    res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache"); res.setHeader("X-Content-Type-Options", "nosniff");
    if (path === root) {
      if ([...url.searchParams.keys()].join(",") !== "projectId") throw failure();
    } else if (history) {
      const keys = [...url.searchParams.keys()];
      if (keys.some(key => key !== "projectId" && key !== "after" && key !== "creative") || new Set(keys).size !== keys.length) throw failure();
    } else if (url.search) throw failure();
    const controller = new AbortController(), stop = () => controller.abort();
    req.once("aborted", stop); res.once("close", stop); if (req.aborted || res.destroyed) stop();
    try {
      const actor = await dependencies.authenticate(req); controller.signal.throwIfAborted();
      if (image) {
        const result = await dependencies.displayResults.read(actor.accountId, image[1]!, image[2]!, controller.signal);
        controller.signal.throwIfAborted();
        res.setHeader("Content-Type", result.contentType); res.setHeader("Content-Length", result.bytes.byteLength);
        res.setHeader("X-AI-Result-Expires-At", result.expiresAt);
        res.setHeader("Content-Disposition", `inline; filename="${image[2]}.${extensions[result.contentType]}"`);
        res.statusCode = 200; res.end(result.bytes);
      } else if (policy) sendAgentTask(req, res, 200, dependencies.service.policies());
      else if (history) sendAgentTask(req, res, 200, await dependencies.service.history(actor.accountId, Object.fromEntries(url.searchParams)));
      else if (path === root) sendAgentTask(req, res, 200, await dependencies.service.list(actor.accountId, url.searchParams.get("projectId")!));
      else if (confirmation) sendAgentTask(req, res, 200, await dependencies.service.confirmation(actor.accountId, confirmation[1]!));
      else if (source) sendAgentTask(req, res, 200, await dependencies.service.displaySource(actor.accountId, source[1]!));
      else if (req.method === "GET" && task) sendAgentTask(req, res, 200, await dependencies.service.get(actor.accountId, task[1]!));
      else {
        const body = await readJsonBody(req, 65536); controller.signal.throwIfAborted();
        // Await command acknowledgement. Disconnecting cannot undo a committed command.
        if (create) sendAgentTask(req, res, 202, await dependencies.service.create(actor.accountId, create[1] as "creative" | "display", body));
        else if (task) sendAgentTask(req, res, 200, await dependencies.service[task[2] === "/cancel" ? "cancel" : "confirm"](actor.accountId, task[1]!, body));
      }
      return true;
    } catch (cause) {
      const source = cause && typeof cause === "object" ? cause as { statusCode?: unknown; code?: unknown; details?: unknown } : {};
      const status = cause instanceof SyntaxError ? 400 : typeof source.statusCode === "number" && source.statusCode >= 400 && source.statusCode <= 599 ? source.statusCode : 503;
      const code = typeof source.code === "string" && /^(AI_[A-Z0-9_]{1,90}|UNAUTHORIZED|ACCOUNT_ACCESS_DISABLED)$/u.test(source.code) ? source.code : "AI_AGENT_APP_REQUEST_FAILED";
      const detail = source.details && typeof source.details === "object" ? source.details as Record<string, unknown> : {};
      const recovery = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T[0-9:.]+Z$/u.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
      const details = status === 429 && ["AI_EXPERIENCE_LIMIT", "AI_EXPERIENCE_RATE_LIMIT"].includes(code)
        ? { retryAt: recovery(detail.retryAt), resetsAt: recovery(detail.resetsAt) }
        : status === 429 && code === "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED"
        ? {
            level: detail.level === "L2" ? "L2" : "L1",
            monthly_limit: typeof detail.monthly_limit === "number" ? detail.monthly_limit : null,
            monthly_used: typeof detail.monthly_used === "number" ? detail.monthly_used : null,
            monthly_remaining: typeof detail.monthly_remaining === "number" ? detail.monthly_remaining : 0,
            verified_monthly_limit: typeof detail.verified_monthly_limit === "number" ? detail.verified_monthly_limit : null,
            can_upgrade_by_real_name: detail.can_upgrade_by_real_name === true,
            resetsAt: recovery(detail.resetsAt),
          }
        : undefined;
      const message = code === "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED"
        ? (detail.can_upgrade_by_real_name === true
            ? `本月免费 AI 次数（${typeof detail.monthly_limit === "number" ? detail.monthly_limit : 10} 次）已用完，完成实名认证可立即提升至 ${typeof detail.verified_monthly_limit === "number" ? detail.verified_monthly_limit : 30} 次/月。`
            : `本月免费 AI 次数（${typeof detail.monthly_limit === "number" ? detail.monthly_limit : 10} 次）已用完，将于下月 1 日自动恢复。`)
        : "Agent 请求未完成，请按原任务编号查询状态。";
      throw Object.assign(new Error(message, { cause }), { statusCode: status, code, retryable: false, expose: true, ...(details ? { details } : {}) });
    } finally { req.removeListener("aborted", stop); res.removeListener("close", stop); }
  };
}
