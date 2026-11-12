import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";

export const candidateIssuer = "https://oidc.candidate.example.test/realms/ido";

/** Stateful protocol fixture; never a deployable IdP. All identities and grants are synthetic. */
export async function startOidcProtocolServer({ clientId = "ido-mobile", redirectUri = "fcztcx://oauth/callback" } = {}) {
  const codes = new Map(), refreshTokens = new Map(), accessTokens = new Map();
  const state = { subject: "buyer-a", browser: "success", discoveryPatch: {}, actionStatus: "success", tokenFailure: null, revokeFailure: false, refreshGate: null,
    requests: [], exchanges: 0, refreshes: 0, revocations: 0, logouts: 0, pkceVerified: 0, lastCode: null };
  function tokens(subject) {
    const access = `synthetic-access-${randomUUID()}`, refresh = `synthetic-refresh-${randomUUID()}`;
    accessTokens.set(access, subject); refreshTokens.set(refresh, subject);
    return { access_token: access, refresh_token: refresh, id_token: `synthetic-id-${randomUUID()}`, token_type: "Bearer", expires_in: 60, scope: "openid profile email" };
  }
  const server = createServer((req, res) => { void handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "server_error" })); }); });
  const json = (res, status, body) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); };
  async function handle(req, res) {
    const url = new URL(req.url, candidateIssuer), path = url.pathname;
    state.requests.push({ method: req.method, path }); // No query, body, token, verifier or authorization logging.
    if (req.method === "GET" && path.endsWith("/.well-known/openid-configuration")) return json(res, 200, {
      issuer: candidateIssuer, authorization_endpoint: `${candidateIssuer}/authorize`, token_endpoint: `${candidateIssuer}/token`,
      userinfo_endpoint: `${candidateIssuer}/userinfo`, revocation_endpoint: `${candidateIssuer}/revoke`, end_session_endpoint: `${candidateIssuer}/logout`,
      response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], ...state.discoveryPatch,
    });
    if (req.method === "GET" && path.endsWith("/authorize")) {
      const p = url.searchParams;
      if (p.get("client_id") !== clientId || p.get("redirect_uri") !== redirectUri || p.get("response_type") !== "code"
        || p.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/u.test(p.get("code_challenge") ?? "") || !p.get("state")) return json(res, 400, { error: "invalid_request" });
      const code = randomUUID(); codes.set(code, { challenge: p.get("code_challenge"), subject: state.subject }); state.lastCode = code;
      const result = new URL(redirectUri); result.searchParams.set("code", code); result.searchParams.set("state", state.browser === "wrong-state" ? "wrong-state" : p.get("state"));
      if (p.get("kc_action") === "UPDATE_PASSWORD" && state.actionStatus !== null) result.searchParams.set("kc_action_status", state.actionStatus);
      res.writeHead(302, { Location: result.href }); res.end(); return;
    }
    if (req.method === "GET" && path.endsWith("/userinfo")) {
      const subject = accessTokens.get(String(req.headers.authorization ?? "").replace(/^Bearer /u, ""));
      return json(res, subject ? 200 : 401, subject ? { sub: subject, preferred_username: state.phoneUsername ?? subject } : { error: "invalid_token" });
    }
    if (req.method === "GET" && path.endsWith("/logout")) {
      if (url.searchParams.get("client_id") !== clientId || url.searchParams.get("post_logout_redirect_uri") !== redirectUri) return json(res, 400, { error: "invalid_request" });
      state.logouts += 1; res.writeHead(302, { Location: redirectUri }); res.end(); return;
    }
    if ((req.method === "GET" && path.endsWith("/account")) || (req.method === "POST" && path.endsWith("/command"))) {
      const token = String(req.headers.authorization ?? "").replace(/^Bearer /u, "");
      const subject = accessTokens.get(token); res.setHeader("X-Request-Id", `candidate-${randomUUID()}`);
      return json(res, subject ? 200 : 401, subject ? { subject } : { code: "AUTHENTICATION_REQUIRED" });
    }
    if (req.method !== "POST" || !["/token", "/revoke"].some(suffix => path.endsWith(suffix))) return json(res, 404, { error: "not_found" });
    let body = "";
    for await (const chunk of req) { body += chunk; if (body.length > 16384) return json(res, 413, { error: "invalid_request" }); }
    const p = new URLSearchParams(body);
    if (p.get("client_id") !== clientId || p.has("client_secret")) return json(res, 400, { error: "invalid_client" });
    if (path.endsWith("/revoke")) {
      if (state.revokeFailure) return json(res, 503, { error: "temporarily_unavailable" });
      if (p.get("token_type_hint") !== "refresh_token") return json(res, 400, { error: "invalid_request" });
      refreshTokens.delete(p.get("token")); state.revocations += 1; return json(res, 200, {});
    }
    if (p.get("grant_type") === "authorization_code") {
      state.exchanges += 1;
      const code = codes.get(p.get("code")); codes.delete(p.get("code"));
      if (!code || p.get("redirect_uri") !== redirectUri || createHash("sha256").update(p.get("code_verifier") ?? "").digest("base64url") !== code.challenge) return json(res, 400, { error: "invalid_grant" });
      state.pkceVerified += 1; return json(res, 200, tokens(code.subject));
    }
    if (p.get("grant_type") === "refresh_token") {
      state.refreshes += 1; if (state.refreshGate) await state.refreshGate;
      if (state.tokenFailure) return json(res, state.tokenFailure === "invalid_grant" ? 400 : 503, { error: state.tokenFailure });
      const subject = refreshTokens.get(p.get("refresh_token")); refreshTokens.delete(p.get("refresh_token"));
      if (!subject) return json(res, 400, { error: "invalid_grant" });
      return json(res, 200, tokens(subject));
    }
    return json(res, 400, { error: "unsupported_grant_type" });
  }
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const port = server.address().port, nativeFetch = globalThis.fetch;
  const transport = async (url, options) => {
    const target = new URL(String(url));
    if (target.origin !== new URL(candidateIssuer).origin || !target.pathname.startsWith("/realms/ido/")) throw Error("Candidate transport refused external origin");
    // Test-only logical HTTPS-to-loopback routing; this is explicitly NOT TLS/device evidence.
    const response = await nativeFetch(`http://127.0.0.1:${port}${target.pathname}${target.search}`, { ...options, redirect: "manual", signal: options?.signal ?? AbortSignal.timeout(5000) });
    Object.defineProperty(response, "url", { value: target.href }); // Preserve the fixture's logical URL through routing.
    return response;
  };
  return { state, transport,
    expireAccess() { accessTokens.clear(); },
    async browser(url, redirect) {
      if (redirect !== redirectUri) throw Error("Unexpected native redirect");
      if (state.browser === "cancel") return { type: "cancel" };
      const response = await transport(url);
      const location = response.headers.get("location"); await response.body?.cancel();
      if (response.status !== 302 || !location?.startsWith(redirectUri)) throw Error("Authorization did not produce a registered callback");
      return { type: "success", url: location };
    },
    async stop() { await new Promise((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }); },
  };
}
