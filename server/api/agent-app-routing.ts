import type { IncomingMessage } from "node:http";

/** The managed Agent owns only these API families; account, commerce and admin stay on the ordinary API. */
export function isManagedAgentPath(raw: string | undefined): boolean {
  const path = (raw ?? "").split("?", 1)[0]!;
  return /^\/api\/ai\/(?:agent-tasks|system-models|agent-media|private-results|display-results|designer|designer-reference|try-on)(?:\/|$)/u.test(path)
    && !/[\\%#\s]/u.test(path) && !path.includes("//") && !path.split("/").some(part => part === "." || part === "..");
}

/** Only public catalogue reads may pass the managed ingress without a consumer JWT. */
export function isAnonymousDesignerTemplateRead(request: Pick<IncomingMessage, "url" | "method" | "headers">): boolean {
  if (request.method !== "GET" || request.headers.authorization !== undefined || request.headers["x-ido-identity-scope"] !== undefined
    || (request.url ?? "").split("?", 1)[0] !== "/api/ai/designer/sessions/templates") return false;
  const parameters = new URL(request.url!, "http://127.0.0.1").searchParams;
  return (parameters.get("mode") ?? "recommended") === "recommended"
    && [...parameters.keys()].every(key => ["mode", "q", "after"].includes(key) && parameters.getAll(key).length === 1);
}
