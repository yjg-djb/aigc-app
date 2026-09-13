import { createHash, createHmac, randomBytes } from "node:crypto";
import { CANDIDATE_ADMIN_CLIENT, candidateAdminCallback } from "./mobile-candidate-admin-identity.ts";

const LIMIT = 1_048_576;
function fail(code: string): never { throw Error(`CANDIDATE_ADMIN_${code}`); }
type Page = { status: number; headers: Headers; text: string };
export interface CandidateAdminTokens { access_token: string; refresh_token: string; id_token: string }
export interface CandidateAdminEvidence {
  flow: "enrollment" | "login";
  passwordFormObserved: true;
  otpFormObserved: boolean;
  configureTotpObserved: boolean;
  otpMode: "valid" | "missing" | "incorrect";
  authorizationCodeReceived: boolean;
  tokenExchangeCompleted: boolean;
  acr2ClaimObserved: boolean;
  signatureVerified: false;
  freshCookieJar: true;
  nativeAcceptance: false;
}

export function assertCandidateAdminIssuer(issuer: string, origin: string): void {
  candidateAdminCallback(origin);
  let url: URL;
  try { url = new URL(issuer); } catch { return fail("ISSUER_INVALID"); }
  if (url.origin !== origin || issuer !== url.href || url.search || url.hash || url.username || url.password
    || !/^\/(?:mobile-candidate\/auth\/)?realms\/ido-candidate-[a-f0-9]{32}$/u.test(url.pathname)) fail("ISSUER_INVALID");
}

/** No credentials or cookies are ever sent outside the exact owned origin/realm. */
export function assertCandidateAdminUrl(input: string, issuer: string): string {
  let url: URL;
  try { url = new URL(input); } catch { return fail("URL_REJECTED"); }
  const base = new URL(issuer);
  if (input.length > 16_384 || /[\s\\]/u.test(input) || url.href !== input || url.origin !== base.origin
    || url.username || url.password || url.hash || !url.pathname.startsWith(`${base.pathname}/`)
    || /%|\/\//u.test(url.pathname)) fail("URL_REJECTED");
  const tail = url.pathname.slice(base.pathname.length);
  if (!/^\/(?:login-actions\/(?:authenticate|required-action|restart)|protocol\/openid-connect\/(?:auth|token))$/u.test(tail)) fail("URL_REJECTED");
  return url.href;
}

function entities(input: string): string {
  return input.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/giu, value => {
    const named: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&apos;": "'", "&lt;": "<", "&gt;": ">" };
    if (named[value]) return named[value];
    const n = value.startsWith("&#x") ? parseInt(value.slice(3, -1), 16) : Number(value.slice(2, -1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : fail("FORM_ENCODING_INVALID");
  });
}

function attributes(tag: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const input = tag.replace(/^<\/?[a-z][a-z0-9-]*/iu, "").replace(/\/?>$/u, "");
  const pattern = /\s+([a-z_:][a-z0-9_:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/giy;
  let offset = 0;
  while (offset < input.length) {
    if (!input.slice(offset).trim()) break;
    pattern.lastIndex = offset;
    const match = pattern.exec(input);
    if (!match) fail("FORM_ATTRIBUTES_INVALID");
    const name = match[1].toLowerCase();
    if (attrs.has(name)) fail("FORM_ATTRIBUTES_DUPLICATE");
    attrs.set(name, entities(match[2] ?? match[3] ?? match[4] ?? ""));
    offset = pattern.lastIndex;
  }
  return attrs;
}

/** A bounded parser for the pinned Keycloak forms; it does not execute HTML or load resources. */
export function parseCandidateAdminForm(html: string, id: "kc-form-login" | "kc-totp-settings-form" | "kc-otp-login-form" | "kc-passwd-update-form", issuer: string) {
  if (Buffer.byteLength(html) > LIMIT || html.includes("\0")) fail("BODY_LIMIT");
  const clean = html.replace(/<!--[\s\S]*?-->|<(script|style|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, "");
  const forms = [...clean.matchAll(/<form\b[^>]*>[\s\S]*?<\/form\s*>/giu)].filter(match => attributes(match[0].slice(0, match[0].indexOf(">") + 1)).get("id") === id);
  if (forms.length !== 1) fail("FORM_MISSING_OR_AMBIGUOUS");
  const form = forms[0][0], start = form.slice(0, form.indexOf(">") + 1), attrs = attributes(start);
  if (attrs.get("method")?.toLowerCase() !== "post" || /<form\b/iu.test(form.slice(start.length))) fail("FORM_METHOD_INVALID");
  const action = assertCandidateAdminUrl(attrs.get("action") ?? "", issuer);
  if (!new URL(action).pathname.startsWith(`${new URL(issuer).pathname}/login-actions/`)) fail("FORM_ACTION_INVALID");
  const inputs = new Map<string, { value: string; type: string }>();
  for (const match of form.matchAll(/<input\b[^>]*>/giu)) {
    const attr = attributes(match[0]), name = attr.get("name");
    if (!name) continue;
    if (inputs.has(name) || inputs.size >= 32 || (attr.get("value")?.length ?? 0) > 8192) fail("FORM_INPUTS_INVALID");
    inputs.set(name, { value: attr.get("value") ?? "", type: attr.get("type")?.toLowerCase() ?? "text" });
  }
  const required = id === "kc-form-login" ? ["username", "password"] : id === "kc-totp-settings-form" ? ["totp", "totpSecret"] : id === "kc-passwd-update-form" ? ["password-new", "password-confirm"] : ["otp"];
  if (required.some(name => !inputs.has(name)) || (id === "kc-form-login" && inputs.get("password")?.type !== "password")) fail("FORM_INPUTS_MISSING");
  if (id === "kc-passwd-update-form" && required.some(name => inputs.get(name)?.type !== "password")) fail("FORM_INPUTS_MISSING");
  return { action, inputs };
}

/** Keycloak's hidden totpSecret is raw ASCII, not the base32 value displayed in manual mode.
 * RFC 6238: HMAC-SHA256, 6 digits, 30-second step (the realm policy above).
 */
export function candidateAdminTotp(secret: string, nowMs = Date.now(), digits = 6): string {
  if (!/^[\x21-\x7e]{20,128}$/u.test(secret) || !Number.isSafeInteger(nowMs) || nowMs < 0 || ![6, 8].includes(digits)) fail("OTP_INPUT_INVALID");
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(nowMs / 30_000)));
  const digest = createHmac("sha256", Buffer.from(secret, "utf8")).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}

function claims(token: string): Record<string, unknown> {
  if (token.length > 32768 || !/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(token)) fail("TOKEN_INVALID");
  try {
    const value: unknown = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) fail("TOKEN_INVALID");
    return value as Record<string, unknown>;
  } catch { return fail("TOKEN_INVALID"); }
}

/** HTTP-only real IdP form driver. No disk writes, browser/native claims, raw response logging,
 * password grant or external URL following. Token claim checks here do NOT verify signatures.
 */
export function candidateAdminOidcClient(options: {
  issuer: string; origin: string; subject: string; username: string; password: string; now?: () => number;
}, fetcher: typeof fetch = fetch) {
  const { issuer, origin, subject, username, password } = options;
  assertCandidateAdminIssuer(issuer, origin);
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(subject)
    || username !== `candidate-admin-${subject}` || !/^[a-f0-9]{64}$/u.test(password)) fail("IDENTITY_INVALID");
  const callback = candidateAdminCallback(origin), now = options.now ?? Date.now;
  const endpoint = (name: string) => `${issuer}/protocol/openid-connect/${name}`;

  async function session() {
    // A new invocation always requires a fresh password and OTP; no SSO cookie is reused.
    const cookies = new Map<string, { value: string; path: string }>();
    let requestCount = 0;
    async function read(input: string, values?: Record<string, string>): Promise<Page> {
      const url = assertCandidateAdminUrl(input, issuer);
      if (++requestCount > 16) fail("REQUEST_LIMIT");
      const headers: Record<string, string> = {};
      const cookie = [...cookies.entries()].filter(([, v]) => new URL(url).pathname.startsWith(v.path)).map(([k, v]) => `${k}=${v.value}`).join("; ");
      if (cookie) headers.Cookie = cookie;
      if (values) headers["Content-Type"] = "application/x-www-form-urlencoded";
      let response: Response;
      try { response = await fetcher(url, { method: values ? "POST" : "GET", headers,
        ...(values ? { body: new URLSearchParams(values) } : {}), redirect: "manual", signal: AbortSignal.timeout(8000) }); }
      catch { return fail("HTTP_FAILED"); } // Do not propagate a transport error containing a URL/body.
      for (const raw of response.headers.getSetCookie()) {
        if (raw.length > 8192) fail("COOKIE_REJECTED");
        const pieces = raw.split(";"), pair = pieces.shift() ?? "", eq = pair.indexOf("=");
        const name = pair.slice(0, eq), value = pair.slice(eq + 1);
        if (eq < 1 || !/^[\w-]+$/u.test(name) || !/^[\x21-\x3a\x3c-\x7e]*$/u.test(value)) fail("COOKIE_REJECTED");
        const attrs = new Map(pieces.map(item => { const [k, ...v] = item.trim().split("="); return [k.toLowerCase(), v.join("=")]; }));
        if (attrs.has("domain") && attrs.get("domain") !== "127.0.0.1") fail("COOKIE_REJECTED");
        const path = attrs.get("path") ?? `${new URL(issuer).pathname}/`;
        if (!path.startsWith("/") || /[\s%\\]/u.test(path)) fail("COOKIE_REJECTED");
        if (attrs.get("max-age") === "0") cookies.delete(name); else cookies.set(name, { value, path });
        if (cookies.size > 32 || [...cookies.values()].reduce((n, v) => n + v.value.length, 0) > 32768) fail("COOKIE_REJECTED");
      }
      const reader = response.body?.getReader(), chunks: Uint8Array[] = []; let size = 0;
      try {
        if (reader) while (true) {
          const part = await reader.read(); if (part.done) break;
          size += part.value.byteLength; if (size > LIMIT) fail("BODY_LIMIT"); chunks.push(part.value);
        }
      } catch { return fail(size > LIMIT ? "BODY_LIMIT" : "HTTP_BODY_FAILED"); }
      finally { if (reader) try { await reader.cancel(); } catch { /* A closed transport has no further data to retain. */ } }
      return { status: response.status, headers: response.headers, text: Buffer.concat(chunks).toString("utf8") };
    }
    function authorizationCode(page: Page, state: string): string | undefined {
      if (![302, 303].includes(page.status)) return;
      const location = page.headers.get("location"); if (!location) fail("REDIRECT_INVALID");
      let url: URL; try { url = new URL(location); } catch { return fail("REDIRECT_INVALID"); }
      if (`${url.origin}${url.pathname}` !== callback) return;
      if (location.length > 16384 || url.href !== location || url.username || url.password || url.hash
        || [...url.searchParams.keys()].some(key => !["code", "state", "session_state", "iss"].includes(key))
        || ["code", "state", "session_state", "iss"].some(key => url.searchParams.getAll(key).length > 1)
        || url.searchParams.get("state") !== state || !url.searchParams.get("code")
        || (url.searchParams.has("iss") && url.searchParams.get("iss") !== issuer)) fail("CALLBACK_INVALID");
      return url.searchParams.get("code")!;
    }
    async function follow(page: Page, state: string): Promise<Page> {
      while ([302, 303].includes(page.status)) {
        if (authorizationCode(page, state)) return page;
        const location = page.headers.get("location") ?? "";
        const url = assertCandidateAdminUrl(location, issuer);
        if (url.startsWith(endpoint("token"))) fail("REDIRECT_INVALID");
        page = await read(url);
      }
      return page;
    }
    const verifier = randomBytes(48).toString("base64url"), state = randomBytes(24).toString("hex"), nonce = randomBytes(24).toString("hex");
    const url = new URL(endpoint("auth"));
    url.search = new URLSearchParams({ client_id: CANDIDATE_ADMIN_CLIENT, redirect_uri: callback, response_type: "code", response_mode: "query",
      scope: "openid profile email", state, nonce, prompt: "login", max_age: "0", acr_values: "2",
      claims: JSON.stringify({ id_token: { acr: { essential: true, values: ["2"] } } }),
      code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") }).toString();
    const initial = await follow(await read(url.href), state);
    if (initial.status !== 200) fail("PASSWORD_FORM_REQUIRED");
    const login = parseCandidateAdminForm(initial.text, "kc-form-login", issuer);
    const page = await follow(await read(login.action, { username, password, credentialId: "" }), state);
    return { page, state, nonce, verifier, read, follow, authorizationCode };
  }
  const evidence = (flow: "login" | "enrollment", otpMode: "valid" | "missing" | "incorrect"): CandidateAdminEvidence => ({
    flow, passwordFormObserved: true, otpFormObserved: false, configureTotpObserved: false, otpMode,
    authorizationCodeReceived: false, tokenExchangeCompleted: false, acr2ClaimObserved: false,
    signatureVerified: false, freshCookieJar: true, nativeAcceptance: false,
  });
  return {
    async enrollTotp(): Promise<{ totpSecret: string; evidence: CandidateAdminEvidence }> {
      const s = await session(), result = evidence("enrollment", "valid");
      if (s.page.status !== 200) fail("CONFIGURE_TOTP_REQUIRED");
      const form = parseCandidateAdminForm(s.page.text, "kc-totp-settings-form", issuer);
      const totpSecret = form.inputs.get("totpSecret")!;
      if (totpSecret.type !== "hidden") fail("OTP_SECRET_INVALID");
      const values: Record<string, string> = { totpSecret: totpSecret.value, totp: candidateAdminTotp(totpSecret.value, now()), userLabel: "candidate-synthetic-totp" };
      if (form.inputs.has("mode")) { if (form.inputs.get("mode")?.value !== "manual") fail("OTP_MODE_INVALID"); values.mode = "manual"; }
      const page = await s.follow(await s.read(form.action, values), s.state);
      if (!s.authorizationCode(page, s.state)) fail("OTP_ENROLLMENT_REJECTED");
      result.configureTotpObserved = true; result.authorizationCodeReceived = true;
      // Enrollment code is deliberately not exchanged; login() must start an independent session.
      return { totpSecret: totpSecret.value, evidence: result };
    },
    async login(input: { totpSecret: string; otpMode?: "valid" | "missing" | "incorrect" }): Promise<
      { authorized: true; tokens: CandidateAdminTokens; evidence: CandidateAdminEvidence } |
      { authorized: false; evidence: CandidateAdminEvidence }
    > {
      const mode = input.otpMode ?? "valid";
      if (!["valid", "missing", "incorrect"].includes(mode)) fail("OTP_MODE_INVALID");
      const s = await session(), result = evidence("login", mode);
      if (s.authorizationCode(s.page, s.state)) fail("OTP_BYPASSED");
      if (s.page.status !== 200) fail("OTP_FORM_REQUIRED");
      const form = parseCandidateAdminForm(s.page.text, "kc-otp-login-form", issuer);
      result.otpFormObserved = true;
      const timestamp = now(), valid = candidateAdminTotp(input.totpSecret, timestamp);
      let otp = valid;
      if (mode === "incorrect") {
        const accepted = new Set([-1, 0, 1].map(delta => candidateAdminTotp(input.totpSecret, Math.max(0, timestamp + delta * 30_000))));
        otp = "000000"; while (accepted.has(otp)) otp = String(Number(otp) + 1).padStart(6, "0");
      }
      const page = await s.follow(await s.read(form.action, mode === "missing" ? {} : { otp }), s.state);
      const code = s.authorizationCode(page, s.state);
      if (mode !== "valid") {
        if (code) fail("OTP_NEGATIVE_AUTHORIZED");
        if (page.status !== 200) fail("OTP_REJECTION_UNVERIFIED");
        parseCandidateAdminForm(page.text, "kc-otp-login-form", issuer);
        return { authorized: false, evidence: result };
      }
      if (!code) fail("OTP_LOGIN_REJECTED");
      result.authorizationCodeReceived = true;
      const response = await s.read(endpoint("token"), { grant_type: "authorization_code", client_id: CANDIDATE_ADMIN_CLIENT,
        redirect_uri: callback, code, code_verifier: s.verifier });
      if (response.status !== 200) fail("TOKEN_EXCHANGE_REJECTED");
      let parsed: unknown; try { parsed = JSON.parse(response.text); } catch { return fail("TOKEN_RESPONSE_INVALID"); }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) fail("TOKEN_RESPONSE_INVALID");
      const value = parsed as Record<string, unknown>;
      if (!["access_token", "refresh_token", "id_token"].every(key => typeof value[key] === "string" && value[key].length >= 20 && value[key].length <= 32768)
        || typeof value.token_type !== "string" || value.token_type.toLowerCase() !== "bearer") fail("TOKEN_RESPONSE_INVALID");
      const tokens: CandidateAdminTokens = { access_token: value.access_token as string, refresh_token: value.refresh_token as string, id_token: value.id_token as string };
      const access = claims(tokens.access_token), id = claims(tokens.id_token);
      const audience = (v: unknown, expected: string) => v === expected || Array.isArray(v) && v.includes(expected);
      for (const claim of [access, id]) {
        if (claim.iss !== issuer || claim.sub !== subject || !["2", 2].includes(claim.acr as string | number)
          || typeof claim.exp !== "number" || !Number.isSafeInteger(claim.exp) || claim.exp <= Math.floor(now() / 1000)) fail("ACR2_TOKEN_REQUIRED");
      }
      if (!audience(access.aud, "ido-app-api") || !audience(id.aud, CANDIDATE_ADMIN_CLIENT) || id.nonce !== s.nonce) fail("TOKEN_CONTEXT_INVALID");
      result.tokenExchangeCompleted = true; result.acr2ClaimObserved = true;
      return { authorized: true, tokens, evidence: result };
    },
  };
}
