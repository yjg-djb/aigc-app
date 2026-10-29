import assert from "node:assert/strict";
import { createHash, createHmac, createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { createMobileNativeGateway } from "../server/auth/mobileNativeGateway.ts";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Only a fresh, loopback-published dev-mem Keycloak container (the live image's version) and synthetic users.
// Never reads real credentials, external URLs, DATABASE_URL or candidate config. Pulls nothing: the image must
// already be present. IDO_NATIVE_JAR points at the provider built by `mvn package` (a disposable build container).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IMAGE = "quay.io/keycloak/keycloak:26.7.0";
const jar = path.resolve(process.env.IDO_NATIVE_JAR ?? path.join(root, "server/identity/keycloak-native/target/ido-native-auth-0.1.0-SNAPSHOT.jar"));
assert.ok(existsSync(jar), "Build the provider first (see server/identity/keycloak-native/README.md)");
await mkdir(path.join(root, ".tmp"), { recursive: true });
const importDir = await mkdtemp(path.join(root, ".tmp/keycloak-native-import-"));
const reserve = createServer();
await new Promise(resolve => reserve.listen(0, "127.0.0.1", resolve));
const port = reserve.address().port;
await new Promise(resolve => reserve.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const realmName = `ido-native-test-${randomBytes(6).toString("hex")}`;
const issuer = `${origin}/realms/${realmName}`;
const secret = randomBytes(32).toString("base64url");
const password = randomBytes(24).toString("base64url");
const otpSecret = randomBytes(20).toString("hex");
const userId = randomUUID();
const redirect = "ido-test://auth/callback";
const container = `ido-keycloak-native-test-${randomBytes(6).toString("hex")}`;
const execution = (authenticator, priority) => ({ authenticator, requirement: "REQUIRED", priority, authenticatorFlow: false, userSetupAllowed: false });
const flow = (alias, native) => ({ alias, providerId: "basic-flow", topLevel: true, builtIn: false, authenticationExecutions: [
  execution(native ? "ido-native-password" : "auth-username-password-form", 10),
  { flowAlias: `${alias}-2fa`, requirement: "CONDITIONAL", priority: 20, authenticatorFlow: true, userSetupAllowed: false },
] });
const factors = (alias, native) => ({ alias: `${alias}-2fa`, providerId: "basic-flow", topLevel: false, builtIn: false,
  authenticationExecutions: [execution("conditional-user-configured", 10), execution(native ? "ido-native-otp" : "auth-otp-form", 20)] });
const smsFlow = (alias) => ({ alias, providerId: "basic-flow", topLevel: true, builtIn: false, authenticationExecutions: [
  execution("ido-native-sms", 10),
  { flowAlias: `${alias}-2fa`, requirement: "CONDITIONAL", priority: 20, authenticatorFlow: true, userSetupAllowed: false },
] });
function user(username, phone, overrides = {}) {
  return { id: randomUUID(), username, firstName: "Synthetic", lastName: "Test", email: `${username}@example.invalid`, emailVerified: true, enabled: true,
    attributes: { phone_number: [phone], phone_number_verified: ["true"] },
    credentials: [{ type: "password", value: password, temporary: false }], ...overrides };
}
const realm = {
  realm: realmName, enabled: true, sslRequired: "none", registrationAllowed: false,
  attributes: { "ido.native.enabled": "true", "ido.native.local-test": "true" },
  browserFlow: "test-browser", bruteForceProtected: true, failureFactor: 3, waitIncrementSeconds: 60,
  revokeRefreshToken: true, refreshTokenMaxReuse: 0,
  authenticationFlows: [flow("test-browser", false), factors("test-browser", false), flow("test-native", true), factors("test-native", true),
    smsFlow("test-sms"), factors("test-sms", true)],
  clients: [
    { clientId: "ido-mobile", enabled: true, publicClient: true, protocol: "openid-connect", standardFlowEnabled: true, directAccessGrantsEnabled: false,
      redirectUris: [redirect], defaultClientScopes: ["basic", "profile", "email"], attributes: { "pkce.code.challenge.method": "S256", "ido.native.redirect-uri": redirect, "ido.native.flow": "test-native", "ido.native.sms-flow": "test-sms" } },
    { clientId: "ido-native-gateway", enabled: true, publicClient: false, protocol: "openid-connect", secret, standardFlowEnabled: false, directAccessGrantsEnabled: false,
      attributes: { "ido.native.gateway": "true", "ido.native.sms-gateway": "true", "ido.native.target-client": "ido-mobile" } },
    { clientId: "ido-password-gateway", enabled: true, publicClient: false, protocol: "openid-connect", secret, standardFlowEnabled: false, directAccessGrantsEnabled: false,
      attributes: { "ido.native.gateway": "true", "ido.native.target-client": "ido-mobile" } },
  ],
  users: [user("basic", "+8613800138000", { id: userId }), user("disabled", "+8613800138001", { enabled: false }),
    user("action", "+8613800138002", { requiredActions: ["UPDATE_PASSWORD"] }),
    user("unverified", "+8613800138003", { attributes: { phone_number: ["+8613800138003"], phone_number_verified: ["false"] } }),
    user("mfa", "+8613800138004", { credentials: [{ type: "password", value: password, temporary: false }, { type: "otp",
      secretData: JSON.stringify({ value: otpSecret }), credentialData: JSON.stringify({ subType: "totp", digits: 6, counter: 0, period: 30, algorithm: "HmacSHA1" }) }] }),
    user("duplicate-a", "+8613800138005"), user("duplicate-b", "+8613800138005"), user("lock", "+8613800138006"),
  ],
};
const importPath = path.join(importDir, `${realmName}-realm.json`);
await writeFile(importPath, JSON.stringify(realm));
const logPath = path.join(root, ".tmp/keycloak-native-test.log");
let logs = "", child, gatewayServer, exited = false;
function start() {
  execFileSync("docker", ["image", "inspect", IMAGE], { stdio: "ignore" });
  child = spawn("docker", ["run", "--rm", "--name", container, "--label", "io.ido.keycloak-native-test=1", "--pull=never",
    "-p", `127.0.0.1:${port}:8080`, "-v", `${jar}:/opt/keycloak/providers/ido-native-auth.jar:ro`,
    "-v", `${importPath}:/opt/keycloak/data/import/${realmName}-realm.json:ro`,
    IMAGE, "start-dev", "--db=dev-mem", `--hostname=${origin}`, "--import-realm", "--log-level=warn"],
  { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", chunk => { logs = (logs + chunk).slice(-200000); });
  child.stderr.on("data", chunk => { logs = (logs + chunk).slice(-200000); });
  child.on("error", () => { exited = true; });
  child.on("exit", () => { exited = true; });
}
async function post(endpoint, form, gateway = false, extraHeaders = {}) {
  const client = typeof gateway === "string" ? gateway : "ido-native-gateway";
  const response = await fetch(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...(gateway ? { Authorization: `Basic ${Buffer.from(`${client}:${secret}`).toString("base64")}` } : {}), ...extraHeaders },
    body: new URLSearchParams(form) });
  let body; try { body = await response.json(); } catch { body = {}; }
  return { status: response.status, body };
}
const cases = [];
async function signIn(phone = "+8613800138000", suppliedPassword = password, gateway = true, extraHeaders = {}) {
  const verifier = randomBytes(32).toString("base64url");
  const result = await post(`${issuer}/ido-native/challenge`, { client_id: "ido-native-gateway", target_client_id: "ido-mobile", response_type: "code",
    login_hint: phone, password: suppliedPassword, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" }, gateway, extraHeaders);
  return { ...result, verifier };
}
async function smsSignIn(phone, { gateway = true, client = "ido-native-gateway", extra = {} } = {}) {
  const verifier = randomBytes(32).toString("base64url");
  const result = await post(`${issuer}/ido-native/challenge`, { client_id: client, target_client_id: "ido-mobile", response_type: "code", proof: "sms",
    login_hint: phone, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", ...extra }, gateway === true ? client : gateway);
  return { ...result, verifier };
}
async function exchange(result, verifier = result.verifier) {
  return post(`${issuer}/protocol/openid-connect/token`, { client_id: "ido-mobile", grant_type: "authorization_code", code: result.body.authorization_code ?? "missing", redirect_uri: redirect, code_verifier: verifier });
}
function otp() {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const digest = createHmac("sha1", Buffer.from(otpSecret)).update(counter).digest(); const offset = digest.at(-1) & 15;
  return ((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).toString().padStart(6, "0");
}
try {
  start();
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (exited) throw Error("LOCAL_IDENTITY_START_FAILED");
    try { ready = (await fetch(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(1500) })).ok; } catch { /* Startup is still pending; bounded below. */ }
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(ready, "Local identity readiness deadline exceeded");
  const logicalIssuer = `https://identity.example.invalid/realms/${realmName}`;
  const gateway = createMobileNativeGateway({ issuer: logicalIssuer, gatewayClientId: "ido-native-gateway", gatewaySecret: secret,
    mobileClientId: "ido-mobile", quotaSecret: randomBytes(32), quota: { reserve: async () => true },
    networkIdentity: request => request.socket.remoteAddress ?? null,
    fetch: (url, options) => { assert.equal(url, `${logicalIssuer}/ido-native/challenge`); return fetch(`${issuer}/ido-native/challenge`, options).then(async actual =>
      new Response(actual.body, { status: actual.status, headers: actual.headers })); },
  });
  gatewayServer = createHttpServer((request, reply) => { void gateway(request, reply); });
  await new Promise(resolve => gatewayServer.listen(0, "127.0.0.1", resolve));
  const gatewayVerifier = randomBytes(32).toString("base64url");
  const gatewayResult = await post(`http://127.0.0.1:${gatewayServer.address().port}/realms/${realmName}/ido-native-public/challenge`, {
    client_id: "ido-mobile", response_type: "code", login_hint: "+8613800138000", password,
    code_challenge: createHash("sha256").update(gatewayVerifier).digest("base64url"), code_challenge_method: "S256",
  });
  assert.equal(gatewayResult.status, 200, `Gateway returned ${gatewayResult.status}/${gatewayResult.body.error}`);
  assert.equal((await exchange({ ...gatewayResult, verifier: gatewayVerifier })).status, 200);
  cases.push("app-public-gateway-real-identity-code-exchange");
  const signed = await signIn();
  assert.equal(signed.status, 200, `Native password returned ${signed.status}/${signed.body.error ?? "unknown"}`);
  const token = await exchange(signed);
  assert.equal(token.status, 200, `Code exchange returned ${token.status}/${token.body.error ?? "unknown"}`);
  const [header, payload, signature] = token.body.access_token.split(".");
  const jwks = await (await fetch(`${issuer}/protocol/openid-connect/certs`)).json();
  const kid = JSON.parse(Buffer.from(header, "base64url")).kid;
  assert.ok(verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), createPublicKey({ key: jwks.keys.find(key => key.kid === kid), format: "jwk" }), Buffer.from(signature, "base64url")));
  const claims = JSON.parse(Buffer.from(payload, "base64url")); assert.equal(claims.sub, userId); assert.equal(claims.iss, issuer); assert.equal(claims.azp, "ido-mobile");
  cases.push("real-password-code-pkce-signed-existing-sub");
  const refreshed = await post(`${issuer}/protocol/openid-connect/token`, { client_id: "ido-mobile", grant_type: "refresh_token", refresh_token: token.body.refresh_token });
  assert.equal(refreshed.status, 200);
  assert.equal((await post(`${issuer}/protocol/openid-connect/token`, { client_id: "ido-mobile", grant_type: "refresh_token", refresh_token: token.body.refresh_token })).status, 400);
  cases.push("refresh-rotation-reuse-rejected");
  assert.equal((await exchange(signed)).status, 400); cases.push("authorization-code-replay-rejected");
  const incorrectProof = await signIn(); assert.equal((await exchange(incorrectProof, randomBytes(32).toString("base64url"))).status, 400); cases.push("incorrect-pkce-rejected");
  for (const [phone, name] of [["+8613800138001", "disabled"], ["+8613800138003", "unverified-phone"], ["+8613800138005", "duplicate-phone"], ["+8613800138099", "unknown-phone"]]) {
    const rejected = await signIn(phone);
    assert.equal(rejected.status, 400, name); assert.equal(rejected.body.error, "invalid_grant", name);
    cases.push(`${name}-rejected`);
  }
  assert.equal((await signIn("+8613800138000", "incorrect-synthetic-password")).status, 400); cases.push("incorrect-password-rejected");
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.equal((await signIn("+8613800138006", "incorrect-synthetic-password")).status, 400);
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.equal((await signIn("+8613800138006")).status, 400);
  cases.push("brute-force-lock-blocks-correct-password");
  const action = await signIn("+8613800138002"); assert.equal(action.body.error, "redirect_to_web"); assert.equal(action.body.authorization_code, undefined); cases.push("required-action-no-code");
  assert.equal((await signIn("+8613800138000", password, false)).status, 401); cases.push("gateway-authentication-required");
  assert.equal((await signIn("+8613800138000", password, true, { Cookie: "synthetic=blocked" })).status, 400); cases.push("browser-cookie-refused");
  const mfa = await signIn("+8613800138004"); assert.equal(mfa.body.challenge, "totp"); assert.equal(mfa.body.authorization_code, undefined);
  const next = await post(`${issuer}/ido-native/challenge`, { client_id: "ido-native-gateway", target_client_id: "ido-mobile", auth_session: mfa.body.auth_session, otp: "invalid" }, true);
  assert.equal(next.status, 400);
  const wrongOtp = ((Number(otp()) + 100) % 1000000).toString().padStart(6, "0");
  const retry = await post(`${issuer}/ido-native/challenge`, { client_id: "ido-native-gateway", target_client_id: "ido-mobile", auth_session: mfa.body.auth_session, otp: wrongOtp }, true);
  assert.equal(retry.status, 403); assert.equal(retry.body.challenge, "totp");
  assert.notEqual(retry.body.auth_session, mfa.body.auth_session); assert.equal(retry.body.authorization_code, undefined);
  const completed = await post(`${issuer}/ido-native/challenge`, { client_id: "ido-native-gateway", target_client_id: "ido-mobile", auth_session: retry.body.auth_session, otp: otp() }, true);
  assert.equal(completed.status, 200, `MFA completion returned ${completed.status}/${completed.body.error}`);
  assert.equal((await exchange({ ...completed, verifier: mfa.verifier })).status, 200);
  assert.equal((await post(`${issuer}/ido-native/challenge`, { client_id: "ido-native-gateway", target_client_id: "ido-mobile", auth_session: mfa.body.auth_session, otp: otp() }, true)).status, 400);
  cases.push("totp-required-real-verification-and-handle-replay-rejected");
  const logoutToken = await exchange(await signIn()); assert.equal(logoutToken.status, 200);
  assert.equal((await post(`${issuer}/protocol/openid-connect/revoke`, { client_id: "ido-mobile", token: logoutToken.body.refresh_token, token_type_hint: "refresh_token" })).status, 200);
  assert.equal((await post(`${issuer}/protocol/openid-connect/token`, { client_id: "ido-mobile", grant_type: "refresh_token", refresh_token: logoutToken.body.refresh_token })).status, 400);
  cases.push("remote-refresh-revocation");
  // SMS first factor: only after the SMS gateway consumed a code for this phone (proof=sms); everything else is
  // the same flow as the browser one (MFA, disabled accounts, required actions, duplicate bindings).
  const smsSigned = await smsSignIn("+8613800138000");
  assert.equal(smsSigned.status, 200, `SMS sign-in returned ${smsSigned.status}/${smsSigned.body.error}`);
  const smsToken = await exchange(smsSigned); assert.equal(smsToken.status, 200);
  assert.equal(JSON.parse(Buffer.from(smsToken.body.access_token.split(".")[1], "base64url")).sub, userId);
  cases.push("sms-proof-signs-in-the-bound-existing-account");
  // An unverified phone attribute is not a binding: like an unknown phone, the gateway may register it after consent.
  for (const phone of ["+8613800138098", "+8613800138003"]) {
    const unknown = await smsSignIn(phone); assert.equal(unknown.status, 404); assert.equal(unknown.body.error, "unregistered_phone");
  }
  cases.push("sms-unregistered-or-unverified-phone-reported-to-gateway-only");
  for (const [phone, name] of [["+8613800138001", "disabled"], ["+8613800138005", "duplicate-phone"]]) {
    const rejected = await smsSignIn(phone); assert.equal(rejected.status, 400, name); assert.equal(rejected.body.authorization_code, undefined, name);
    cases.push(`sms-${name}-rejected`);
  }
  const smsAction = await smsSignIn("+8613800138002"); assert.equal(smsAction.body.error, "redirect_to_web"); cases.push("sms-required-action-no-code");
  const passwordGateway = await smsSignIn("+8613800138000", { client: "ido-password-gateway" });
  assert.equal(passwordGateway.status, 400); assert.equal(passwordGateway.body.error, "unauthorized_client"); cases.push("sms-proof-refused-for-password-only-gateway");
  assert.equal((await smsSignIn("+8613800138000", { gateway: false })).status, 401); cases.push("sms-gateway-authentication-required");
  assert.equal((await smsSignIn("+8613800138000", { extra: { password } })).status, 400); cases.push("sms-with-password-refused");
  assert.equal((await smsSignIn("+8613800138000", { extra: { proof: "email" } })).status, 400); cases.push("unknown-proof-refused");
  const smsMfa = await smsSignIn("+8613800138004"); assert.equal(smsMfa.body.challenge, "totp"); assert.equal(smsMfa.body.authorization_code, undefined);
  await new Promise(resolve => setTimeout(resolve, 31000));  // A fresh TOTP step; the earlier case used the current one.
  const smsMfaDone = await post(`${issuer}/ido-native/challenge`, { client_id: "ido-native-gateway", target_client_id: "ido-mobile", auth_session: smsMfa.body.auth_session, otp: otp() }, true);
  assert.equal(smsMfaDone.status, 200, `SMS MFA completion returned ${smsMfaDone.status}/${smsMfaDone.body.error}`);
  assert.equal((await exchange({ ...smsMfaDone, verifier: smsMfa.verifier })).status, 200);
  cases.push("sms-keeps-totp-for-accounts-with-mfa");
  await writeFile(path.join(root, ".tmp/keycloak-native-results.json"), JSON.stringify({ status: "passed", keycloak: "26.7.0", syntheticOnly: true, cases }, null, 2));
  console.log(`Local Keycloak native authentication: ${cases.length} integration cases passed (synthetic users only).`);
} finally {
  if (gatewayServer) { gatewayServer.closeAllConnections(); await new Promise(resolve => gatewayServer.close(resolve)); }
  if (child) {
    // Remove only this run's labelled container.
    try { execFileSync("docker", ["rm", "-f", container], { stdio: "ignore" }); } catch { /* Already gone (--rm). */ }
    if (child.exitCode === null) await new Promise(resolve => child.once("exit", resolve));
  }
  await rm(importDir, { recursive: true, force: true });
  // Synthetic credentials must not be retained even if a provider accidentally logged them.
  logs = logs.replaceAll(secret, "[redacted]").replaceAll(password, "[redacted]").replaceAll(otpSecret, "[redacted]");
  await writeFile(logPath, logs);
}
