import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody } from "../http.mjs";
import { sendAgentTask } from "./agent-billing-response.ts";

const failure = () => Object.assign(new Error("Agent 请求参数无效"), { code: "AI_AGENT_APP_INPUT_INVALID", statusCode: 400, expose: true });

export function createAgentAppDraftRoutes(dependencies: {
  authenticate(req: IncomingMessage): Promise<{ readonly accountId: string }>;
  readonly service: {
    session(accountId: string): Promise<unknown>;
    list(accountId: string, after?: string): Promise<unknown>;
    save(accountId: string, body: unknown): Promise<unknown>;
    submit(accountId: string, id: string, body: unknown): Promise<unknown>;
  };
}) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    const root = "/api/ai/agent-tasks", session = url.pathname === `${root}/session`, list = url.pathname === `${root}/drafts`;
    const submit = /^\/api\/ai\/agent-tasks\/drafts\/([0-9a-f-]{36})\/submit$/u.exec(url.pathname);
    if (!(req.method === "GET" && (session || list) || req.method === "POST" && (list || submit))) return false;
    res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache");
    const keys = [...url.searchParams.keys()];
    if (keys.length && !(list && req.method === "GET" && keys.length === 1 && keys[0] === "after")) throw failure();
    const { accountId } = await dependencies.authenticate(req);
    if (req.aborted || res.destroyed) throw failure();
    if (session) sendAgentTask(req, res, 200, await dependencies.service.session(accountId));
    else if (req.method === "GET") sendAgentTask(req, res, 200, await dependencies.service.list(accountId, url.searchParams.get("after") ?? undefined));
    else {
      const body = await readJsonBody(req, 65536);
      if (req.aborted || res.destroyed) throw failure();
      if (submit) {
        // Immutable saved body and key. A lost response cannot cause a different paid task.
        sendAgentTask(req, res, 202, await dependencies.service.submit(accountId, submit[1]!, body));
      } else {
        sendAgentTask(req, res, 200, await dependencies.service.save(accountId, body));
      }
    }
    return true;
  };
}
