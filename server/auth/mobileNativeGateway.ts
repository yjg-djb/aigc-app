import { createHmac } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

export interface NativeLoginQuota {
  /** Atomic shared-store reservation. False denies; storage errors fail closed. */
  reserve(keys: readonly { key: string; limit: number; windowMs: number }[]): Promise<boolean>;
}
type GatewayOptions = {
  issuer: string;
  gatewayClientId: string;
  gatewaySecret: string;
  mobileClientId: string;
  quotaSecret: Uint8Array;
  quota: NativeLoginQuota;
  /** Must use an explicitly trusted proxy policy; never trust arbitrary X-Forwarded-For. */
  networkIdentity(request: IncomingMessage): string | null;
  fetch?: typeof globalThis.fetch;
};
const allowed = new Set(["client_id", "response_type", "scope", "login_hint", "password", "code_challenge", "code_challenge_method", "auth_session", "otp"]);
const response = (status: number, error: string) => ({ status, body: { error } as Record<string, unknown> });
const unavailable = () => response(503, "temporarily_unavailable");

/** Explicitly mounted only after candidate review; never proxies an arbitrary URL,
 * client, Cookie, Authorization or raw provider response from the caller. */
export function createMobileNativeGateway(options: GatewayOptions) {
  const issuer = new URL(options.issuer);
  if (issuer.protocol !== "https:" || issuer.username || issuer.password || issuer.search || issuer.hash
    || options.quotaSecret.byteLength < 32 || options.gatewaySecret.length < 32
    || !/^[\w.-]{1,128}$/u.test(options.gatewayClientId) || !/^[\w.-]{1,128}$/u.test(options.mobileClientId)) throw Error("Native gateway configuration unavailable");
  const endpoint = `${issuer.href.replace(/\/+$/u, "")}/ido-native/challenge`;
  const publicPath = `${issuer.pathname.replace(/\/+$/u, "")}/ido-native-public/challenge`;
  const secret = Buffer.from(options.quotaSecret);
  const digest = (kind: string, value: string) => createHmac("sha256", secret).update(`${kind}:${value}`).digest("hex");
  const authorization = `Basic ${Buffer.from(`${options.gatewayClientId}:${options.gatewaySecret}`).toString("base64")}`;
  async function forward(form: URLSearchParams, network: string, signal: AbortSignal) {
    const fields = [...form.keys()];
    if (fields.length !== new Set(fields).size || fields.some(key => !allowed.has(key)) || fields.length > allowed.size
      || form.get("client_id") !== options.mobileClientId || form.get("response_type") !== "code") return response(400, "invalid_request");
    const handle = form.get("auth_session"), phone = form.get("login_hint");
    if (handle !== null) {
      if (!/^[\w-]{43}$/u.test(handle) || !/^[0-9]{6,8}$/u.test(form.get("otp") ?? "")
        || ["password", "login_hint", "code_challenge", "code_challenge_method", "scope"].some(key => form.has(key))) return response(400, "invalid_request");
    } else if (!/^\+861[3-9][0-9]{9}$/u.test(phone ?? "") || !(form.get("password")?.length)
      || form.get("password")!.length > 4096 || !/^[\w-]{43}$/u.test(form.get("code_challenge") ?? "")
      || form.get("code_challenge_method") !== "S256" || form.has("otp")
      || form.has("scope") && form.get("scope") !== "openid profile email") return response(400, "invalid_request");
    if (!await options.quota.reserve([
      { key: digest("global", "native"), limit: 1000, windowMs: 60000 },
      { key: digest("network", network), limit: 30, windowMs: 60000 },
      { key: digest(handle ? "handle" : "phone", handle ?? phone!), limit: 10, windowMs: 300000 },
    ])) return response(429, "slow_down");
    if (signal.aborted) return unavailable();
    const payload = new URLSearchParams(form);
    payload.set("client_id", options.gatewayClientId); payload.set("target_client_id", options.mobileClientId);
    const upstream = await (options.fetch ?? globalThis.fetch)(endpoint, { method: "POST", redirect: "error", credentials: "omit", cache: "no-store", signal,
      headers: { Authorization: authorization, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: payload.toString() });
    if (upstream.redirected || upstream.url && upstream.url !== endpoint
      || !/^application\/json(?:\s*;|$)/iu.test(upstream.headers.get("content-type") ?? "")
      || !/(?:^|,)\s*no-store\s*(?:,|$)/iu.test(upstream.headers.get("cache-control") ?? "")) return unavailable();
    const reader = upstream.body?.getReader();
    if (!reader) return unavailable();
    let size = 0; const chunks: Uint8Array[] = [];
    try {
      for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength;
        if (size > 16384) return unavailable(); chunks.push(part.value); }
    } finally { await reader.cancel(); }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) return unavailable();
    const data = body as Record<string, unknown>;
    if (["access_token", "refresh_token", "id_token"].some(key => key in data)) return unavailable();
    if (upstream.status === 200 && typeof data.authorization_code === "string" && /^[\x21-\x7e]{1,4096}$/u.test(data.authorization_code)
      && !("error" in data) && !("auth_session" in data)) return { status: 200, body: { authorization_code: data.authorization_code } };
    if ("authorization_code" in data) return unavailable();
    if (upstream.status === 403 && data.error === "insufficient_authorization" && data.challenge === "totp"
      && typeof data.auth_session === "string" && /^[\w-]{43}$/u.test(data.auth_session)
      && typeof data.expires_in === "number" && Number.isInteger(data.expires_in) && data.expires_in > 0 && data.expires_in <= 300)
      return { status: 403, body: { error: data.error, challenge: "totp", auth_session: data.auth_session, expires_in: data.expires_in } };
    if (upstream.status === 400 && ["invalid_grant", "invalid_session"].includes(String(data.error))) return response(400, String(data.error));
    if (upstream.status === 403 && data.error === "redirect_to_web") return response(403, "redirect_to_web");
    if (upstream.status === 429) return response(429, "slow_down");
    return unavailable();
  }
  return async (request: IncomingMessage, reply: ServerResponse): Promise<void> => {
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(); request.destroy(); }, 10000);
    const cancel = () => controller.abort(); request.once("aborted", cancel); reply.once("close", cancel);
    let result = unavailable();
    try {
      if (request.url !== publicPath || request.method !== "POST") result = response(404, "not_found");
      else if (request.headers.cookie || request.headers.authorization || request.headers.origin
        || !/^application\/x-www-form-urlencoded(?:\s*;|$)/iu.test(request.headers["content-type"] ?? "")) result = response(400, "invalid_request");
      else {
        const network = options.networkIdentity(request);
        if (network && network.length <= 256) {
          let size = 0; const chunks: Buffer[] = [];
          for await (const chunk of request) { size += chunk.length; if (size > 32768) { controller.abort(); break; } chunks.push(Buffer.from(chunk)); }
          result = controller.signal.aborted ? response(413, "invalid_request")
            : await forward(new URLSearchParams(Buffer.concat(chunks).toString("utf8")), network, controller.signal);
        }
      }
    } catch { result = unavailable(); }
    finally { clearTimeout(timer); controller.abort(); request.off("aborted", cancel); reply.off("close", cancel); }
    if (!reply.destroyed) { reply.writeHead(result.status, { "Content-Type": "application/json", "Cache-Control": "no-store", Pragma: "no-cache", "X-Content-Type-Options": "nosniff",
      ...(result.status === 429 ? { "Retry-After": "60" } : {}) }); reply.end(JSON.stringify(result.body)); }
  };
}
