import type { IncomingMessage } from "node:http";

/** The managed Agent owns only these API families; account, commerce and admin stay on the ordinary API.
 * wearable, vehicle-product and display-vehicles are mounted by the Agent host (0148); without them here they fell
 * through to the legacy AI gate (503 AI_REAL_USER_TRAFFIC_DISABLED) and could never be reached (2026-11-08). */
export function isManagedAgentPath(raw: string | undefined): boolean {
  const path = (raw ?? "").split("?", 1)[0]!;
  return /^\/api\/ai\/(?:agent-tasks|system-models|agent-media|private-results|display-results|designer|designer-reference|materials|try-on|wearable|vehicle-product|display-vehicles)(?:\/|$)/u.test(path)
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

/** Access to bytes is rechecked by the material service; this only lets the read reach it. */
export function isAnonymousMaterialRead(request: Pick<IncomingMessage,"url"|"method"|"headers">): boolean {
  if(!["GET","HEAD"].includes(request.method??"")||request.headers.authorization!==undefined||request.headers["x-ido-identity-scope"]!==undefined)return false;
  const url=new URL(request.url??"/","http://127.0.0.1");
  return /^\/api\/ai\/materials\/[a-f0-9-]{36}\/public$/u.test(url.pathname)&&!url.search
    ||url.pathname==="/api/ai/materials/preview"&&[...url.searchParams.keys()].join(",")==="token"
      &&/^[A-Za-z0-9_-]{43}$/u.test(url.searchParams.get("token")??"");
}
