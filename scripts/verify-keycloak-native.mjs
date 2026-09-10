import assert from "node:assert/strict";
import { createHash, createHmac, createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { createMobileNativeGateway } from "../server/auth/mobileNativeGateway.ts";
import { copyFile, mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Only a fresh local dev-mem identity server and generated synthetic users.
// Never reads real credentials, external URLs, DATABASE_URL or candidate config.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const kc = path.join(root, ".tmp/java-tools/keycloak/keycloak-26.7.0");
const javaRoot = path.join(root, ".tmp/java-tools/jdk");
const jdks = (await readdir(javaRoot)).filter(name => name.startsWith("jdk-21."));
assert.equal(jdks.length, 1, "A single reviewed JDK 21 is required in the isolated tools directory");
const java = path.join(javaRoot, jdks[0], "bin/java.exe");
const importDir = path.join(kc, "data/import");
await mkdir(importDir, { recursive: true });
assert.equal((await readdir(importDir)).length, 0, "Refusing to mix identity test imports with other data");
await copyFile(path.join(root, "server/identity/keycloak-native/target/ido-native-auth-0.1.0-SNAPSHOT.jar"), path.join(kc, "providers/ido-native-auth.jar"));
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
const execution = (authenticator, priority) => ({ authenticator, requirement: "REQUIRED", priority, authenticatorFlow: false, userSetupAllowed: false });
const flow = (alias, native) => ({ alias, providerId: "basic-flow", topLevel: true, builtIn: false, authenticationExecutions: [
  execution(native ? "ido-native-password" : "auth-username-password-form", 10),
  { flowAlias: `${alias}-2fa`, requirement: "CONDITIONAL", priority: 20, authenticatorFlow: true, userSetupAllowed: false },
] });
const factors = (alias, native) => ({ alias: `${alias}-2fa`, providerId: "basic-flow", topLevel: false, builtIn: false,
  authenticationExecutions: [execution("conditional-user-configured", 10), execution(native ? "ido-native-otp" : "auth-otp-form", 20)] });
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
  authenticationFlows: [flow("test-browser", false), factors("test-browser", false), flow("test-native", true), factors("test-native", true)],
  clients: [
    { clientId: "ido-mobile", enabled: true, publicClient: true, protocol: "openid-connect", standardFlowEnabled: true, directAccessGrantsEnabled: false,
      redirectUris: [redirect], defaultClientScopes: ["basic", "profile", "email"], attributes: { "pkce.code.challenge.method": "S256", "ido.native.redirect-uri": redirect, "ido.native.flow": "test-native" } },
    { clientId: "ido-native-gateway", enabled: true, publicClient: false, protocol: "openid-connect", secret, standardFlowEnabled: false, directAccessGrantsEnabled: false,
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
let logs = "", child, gatewayServer, exited = false, stopping = false;
const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => ["path", "systemroot", "windir", "temp", "tmp"].includes(key.toLowerCase())));
function start(reaugmented = false) {
  child = spawn(java, ["-Xms64m", "-Xmx768m", "--add-opens=java.base/java.lang=ALL-UNNAMED", "--add-opens=java.base/java.util=ALL-UNNAMED",
    "-Djava.util.logging.manager=org.jboss.logmanager.LogManager", `-Dkc.home.dir=${kc}`, `-Djboss.server.config.dir=${path.join(kc, "conf")}`,
    ...(reaugmented ? ["-Dkc.config.built=true"] : []), "-cp", path.join(kc, "lib/quarkus-run.jar"), "io.quarkus.bootstrap.runner.QuarkusEntryPoint",
    "start-dev", "--db=dev-mem", "--http-host=127.0.0.1", `--http-port=${port}`, `--hostname=${origin}`, "--import-realm", "--log-level=warn"],
  { cwd: kc, env: inherited, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", chunk => { logs = (logs + chunk).slice(-200000); });
  child.stderr.on("data", chunk => { logs = (logs + chunk).slice(-200000); });
  child.on("error", () => { exited = true; });
  child.on("exit", code => { if (code === 10 && !reaugmented && !stopping) start(true); else exited = true; });
}
async function post(endpoint, form, gateway = false, extraHeaders = {}) {
  const response = await fetch(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...(gateway ? { Authorization: `Basic ${Buffer.from(`ido-native-gateway:${secret}`).toString("base64")}` } : {}), ...extraHeaders },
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
  await writeFile(path.join(root, ".tmp/keycloak-native-results.json"), JSON.stringify({ status: "passed", keycloak: "26.7.0", syntheticOnly: true, cases }, null, 2));
  console.log(`Local Keycloak native authentication: ${cases.length} integration cases passed (synthetic users only).`);
} finally {
  stopping = true;
  if (gatewayServer) { gatewayServer.closeAllConnections(); await new Promise(resolve => gatewayServer.close(resolve)); }
  if (child && child.exitCode === null) { const stopped = new Promise(resolve => child.once("exit", resolve)); child.kill(); await stopped; }
  await unlink(importPath);
  // Synthetic credentials must not be retained even if a provider accidentally logged them.
  logs = logs.replaceAll(secret, "[redacted]").replaceAll(password, "[redacted]").replaceAll(otpSecret, "[redacted]");
  await writeFile(logPath, logs);
}
