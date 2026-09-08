// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { assertCandidateAdminIssuer, assertCandidateAdminUrl, candidateAdminOidcClient, candidateAdminTotp, parseCandidateAdminForm } from "../../scripts/mobile-candidate-admin-oidc.ts";

const origin = "https://127.0.0.1:35443", issuer = `${origin}/mobile-candidate/auth/realms/ido-candidate-${"1".repeat(32)}`;
const callback = `${origin}/mobile-candidate/admin/callback`, subject = "12345678-1234-4123-8123-123456789abc";
const password = "abcdef0123456789".repeat(4), secret = "12345678901234567890123456789012", timestamp = 1_780_000_000_000;
const context = { issuer, origin, subject, username: `candidate-admin-${subject}`, password, now: () => timestamp };
const action = `${issuer}/login-actions/authenticate?session_code=synthetic&execution=fixture`;
const html = (id: string, inputs: string, target = action) => `<form id='${id}' method='post' action='${target.replaceAll("&", "&amp;")}'>${inputs}</form>`;
const loginPage = (target = action) => html("kc-form-login", '<input name="username"><input type="password" name="password">', target);
const otpPage = () => html("kc-otp-login-form", '<input name="otp"><input type="submit" name="login" value="Sign In">');
const configurePage = () => html("kc-totp-settings-form", `<input name="totp"><input type="hidden" name="totpSecret" value="${secret}"><input name="userLabel">`);
const jwt = (claims: object) => `${Buffer.from('{"alg":"RS256","kid":"fixture"}').toString("base64url")}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.synthetic-signature`;

function fixture(settings: { enrolled?: boolean; target?: string; passwordBypass?: boolean; negativeBypass?: boolean; acr?: unknown; nonceWrong?: boolean; stateWrong?: boolean } = {}) {
  let enrolled = settings.enrolled ?? false, state = "", nonce = "", challenge = "";
  const calls: { url: string; values: URLSearchParams; cookie: string; method: string }[] = [];
  const redirect = () => new Response(null, { status: 302, headers: { location: `${callback}?${new URLSearchParams({ code: "synthetic-code", state: settings.stateWrong ? "wrong" : state, iss: issuer })}` } });
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input), values = new URLSearchParams(String(init?.body ?? ""));
    calls.push({ url, values, cookie: new Headers(init?.headers).get("Cookie") ?? "", method: init?.method ?? "GET" });
    expect(init?.redirect).toBe("manual");
    if (url.startsWith(`${issuer}/protocol/openid-connect/auth?`)) {
      const query = new URL(url).searchParams; state = query.get("state")!; nonce = query.get("nonce")!; challenge = query.get("code_challenge")!;
      expect(query.get("code_challenge_method")).toBe("S256"); expect(query.get("acr_values")).toBe("2");
      expect(query.get("prompt")).toBe("login"); expect(query.get("redirect_uri")).toBe(callback);
      return new Response(loginPage(settings.target), { headers: { "Set-Cookie": `AUTH_SESSION_ID=synthetic-cookie; Path=${new URL(issuer).pathname}/; HttpOnly; Secure` } });
    }
    if (url === action) {
      if (values.has("password")) {
        expect(values.get("password")).toBe(password); expect(values.get("username")).toBe(context.username);
        return settings.passwordBypass ? redirect() : new Response(enrolled ? otpPage() : configurePage());
      }
      if (values.has("totpSecret")) {
        expect(values.get("totpSecret")).toBe(secret); expect(values.get("totp")).toBe(candidateAdminTotp(secret, timestamp));
        enrolled = true; return redirect();
      }
      return values.get("otp") === candidateAdminTotp(secret, timestamp) || settings.negativeBypass ? redirect() : new Response(otpPage());
    }
    if (url === `${issuer}/protocol/openid-connect/token`) {
      expect(values.get("grant_type")).toBe("authorization_code");
      expect(createHash("sha256").update(values.get("code_verifier")!).digest("base64url")).toBe(challenge);
      const common = { iss: issuer, sub: subject, exp: timestamp / 1000 + 60, acr: "acr" in settings ? settings.acr : "2" };
      return Response.json({ token_type: "Bearer", access_token: jwt({ ...common, aud: "ido-app-api", realm_access: { roles: ["admin"] } }),
        id_token: jwt({ ...common, aud: "ido-candidate-admin", nonce: settings.nonceWrong ? "bad" : nonce }), refresh_token: "synthetic-refresh-token-never-real" });
    }
    throw Error("UNEXPECTED_FIXTURE_REQUEST");
  };
  return { client: candidateAdminOidcClient(context, fetcher), calls };
}

describe("candidate administrator HTTP MFA boundaries (synthetic transport, not Keycloak acceptance)", () => {
  it("matches RFC6238 SHA256 vectors, using raw secret bytes", () => {
    expect(candidateAdminTotp(secret, 59_000, 8)).toBe("46119246");
    expect(candidateAdminTotp(secret, 1_111_111_109_000, 8)).toBe("68084774");
    expect(candidateAdminTotp(secret, 59_000)).toBe("119246");
  });
  it("enrolls from the live form secret, then uses an independent password+OTP+PKCE session", async () => {
    const f = fixture(), enrollment = await f.client.enrollTotp();
    expect(enrollment.totpSecret).toBe(secret);
    expect(enrollment.evidence).toMatchObject({ configureTotpObserved: true, authorizationCodeReceived: true, tokenExchangeCompleted: false });
    const result = await f.client.login({ totpSecret: enrollment.totpSecret });
    expect(result.authorized).toBe(true);
    expect(result.evidence).toMatchObject({ otpFormObserved: true, acr2ClaimObserved: true, signatureVerified: false, nativeAcceptance: false });
    expect(f.calls.filter(call => call.url.includes("/auth?")).map(call => call.cookie)).toEqual(["", ""]);
    expect(f.calls.filter(call => call.url === action).every(call => call.cookie.includes("AUTH_SESSION_ID=synthetic-cookie"))).toBe(true);
    expect(f.calls.filter(call => call.url.endsWith("/token"))).toHaveLength(1);
    expect(f.calls.every(call => !call.url.startsWith(callback))).toBe(true);
    const report = JSON.stringify({ enrollment: enrollment.evidence, login: result.evidence });
    for (const value of [secret, password, "synthetic-cookie", "synthetic-refresh", "synthetic-code", "<form", "https://"]) expect(report).not.toContain(value);
  });
  it.each(["missing", "incorrect"] as const)("checks that %s OTP obtains neither code nor tokens", async otpMode => {
    const f = fixture({ enrolled: true }), result = await f.client.login({ totpSecret: secret, otpMode });
    expect(result).toMatchObject({ authorized: false, evidence: { authorizationCodeReceived: false, tokenExchangeCompleted: false, otpFormObserved: true } });
    expect(result).not.toHaveProperty("tokens");
    expect(f.calls.filter(call => call.url.endsWith("/token"))).toHaveLength(0);
  });
  it("fails loudly if the IdP grants a code for an invalid OTP", async () => {
    await expect(fixture({ enrolled: true, negativeBypass: true }).client.login({ totpSecret: secret, otpMode: "incorrect" })).rejects.toThrow("CANDIDATE_ADMIN_OTP_NEGATIVE_AUTHORIZED");
  });
  it("rejects password-only authorization before any exchange", async () => {
    const f = fixture({ enrolled: true, passwordBypass: true });
    await expect(f.client.login({ totpSecret: secret })).rejects.toThrow("CANDIDATE_ADMIN_OTP_BYPASSED");
    expect(f.calls.some(call => call.url.endsWith("/token"))).toBe(false);
  });
  it.each([undefined, "1", "aal2", "gold"])("requires actual ACR2 in both tokens, rejecting %s", async acr => {
    await expect(fixture({ enrolled: true, acr }).client.login({ totpSecret: secret })).rejects.toThrow("CANDIDATE_ADMIN_ACR2_TOKEN_REQUIRED");
  });
  it("rejects mismatched callback state before exchanging a code", async () => {
    const f = fixture({ enrolled: true, stateWrong: true });
    await expect(f.client.login({ totpSecret: secret })).rejects.toThrow("CANDIDATE_ADMIN_CALLBACK_INVALID");
    expect(f.calls.some(call => call.url.endsWith("/token"))).toBe(false);
  });
  it("rejects a token from a different authorization nonce", async () => {
    await expect(fixture({ enrolled: true, nonceWrong: true }).client.login({ totpSecret: secret })).rejects.toThrow("CANDIDATE_ADMIN_TOKEN_CONTEXT_INVALID");
  });
  it.each(["https://example.com/receive", `${origin}/realms/master/login-actions/authenticate`, `${issuer}/../../other`, `${issuer}/login-actions/%61uthenticate`, `${issuer}/protocol/openid-connect/token#x`])("rejects unsafe target before transmitting credentials: %s", async target => {
    const f = fixture({ target });
    await expect(f.client.enrollTotp()).rejects.toThrow("CANDIDATE_ADMIN_");
    expect(f.calls).toHaveLength(1); expect(f.calls[0].values.has("password")).toBe(false);
  });
  it("redacts transport errors which may embed credentials and URLs", async () => {
    const client = candidateAdminOidcClient(context, async () => { throw Error(`${password}:${secret}:${issuer}`); });
    await expect(client.enrollTotp()).rejects.toThrow(/^CANDIDATE_ADMIN_HTTP_FAILED$/u);
  });
  it("bounds response bodies before parsing or password transmission", async () => {
    let calls = 0;
    const client = candidateAdminOidcClient(context, async () => { calls++; return new Response("x".repeat(1_048_577)); });
    await expect(client.enrollTotp()).rejects.toThrow("CANDIDATE_ADMIN_BODY_LIMIT"); expect(calls).toBe(1);
  });
});

describe("pinned Keycloak form and target parser", () => {
  it("accepts encoded ampersand and single/double-quoted fields", () => {
    expect(parseCandidateAdminForm(loginPage(), "kc-form-login", issuer).action).toBe(action);
  });
  it("does not use forms embedded in scripts or comments", () => {
    expect(() => parseCandidateAdminForm(`<script>${loginPage()}</script><!--${loginPage()}-->`, "kc-form-login", issuer)).toThrow("CANDIDATE_ADMIN_FORM_MISSING_OR_AMBIGUOUS");
  });
  it.each([
    loginPage() + loginPage(), loginPage().replace("method='post'", "method='get'"),
    loginPage().replace("method='post'", "method='post' action='https://example.com'"),
    loginPage().replace("</form>", '<input name="username"></form>'),
    loginPage().replace('type="password"', 'type="text"'),
  ])("rejects ambiguous, duplicate and incomplete forms", value => {
    expect(() => parseCandidateAdminForm(value, "kc-form-login", issuer)).toThrow("CANDIDATE_ADMIN_");
  });
  it("rejects non-owned issuer and endpoints even on the same host", () => {
    expect(() => assertCandidateAdminIssuer(`${origin}/realms/master`, origin)).toThrow("CANDIDATE_ADMIN_ISSUER_INVALID");
    expect(() => assertCandidateAdminUrl(`${issuer}/account`, issuer)).toThrow("CANDIDATE_ADMIN_URL_REJECTED");
    expect(() => assertCandidateAdminUrl(`${issuer}/login-actions/authenticate?x=1\n`, issuer)).toThrow("CANDIDATE_ADMIN_URL_REJECTED");
  });
});
