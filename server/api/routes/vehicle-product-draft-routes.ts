import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody } from "../http.mjs";
import { sendAgentTask } from "./agent-billing-response.ts";
import { agentAppError } from "./agent-display-boundary.ts";

export function createVehicleProductDraftRoutes(options: { authenticate(req: IncomingMessage): Promise<{ readonly accountId: string }>;
  readonly service: {
    list(accountId: string, after?: string): Promise<unknown>;
    save(accountId: string, body: unknown): Promise<unknown>;
    submit(accountId: string, id: string, body: unknown): Promise<unknown>;
  } }) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    const root = "/api/ai/vehicle-product/drafts", list = url.pathname === root;
    const submit = /^\/api\/ai\/vehicle-product\/drafts\/([0-9a-f-]{36})\/submit$/u.exec(url.pathname);
    if (!(req.method === "GET" && list || req.method === "POST" && (list || submit))) return false;
    const keys = [...url.searchParams.keys()];
    if (keys.length && !(list && req.method === "GET" && keys.length === 1 && keys[0] === "after")) throw agentAppError();
    const { accountId } = await options.authenticate(req);
    if (req.aborted || res.destroyed) throw agentAppError();
    res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache"); res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method === "GET") sendAgentTask(req, res, 200, await options.service.list(accountId, url.searchParams.get("after") ?? undefined));
    else {
      const body = await readJsonBody(req, 65536);
      if (req.aborted || res.destroyed) throw agentAppError();
      if (submit) sendAgentTask(req, res, 202, await options.service.submit(accountId, submit[1]!, body)); else sendAgentTask(req, res, 200, await options.service.save(accountId, body));
    }
    return true;
  };
}
