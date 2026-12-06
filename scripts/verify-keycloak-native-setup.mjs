import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createMobileNativeGateway } from "../server/auth/mobileNativeGateway.ts";
import { createMobileSmsChallengeService } from "../server/auth/mobileSmsChallenge.ts";
import { createKeycloakNativeAccounts } from "../server/integrations/keycloak-native-accounts.ts";

// The release path on synthetic data: a PostgreSQL-backed Keycloak 26.7.0 (the live version) first runs without the
// plugin, like the live consumer realm today, then restarts with the plugin and the two setup files and must
// reconcile the realm once, serve the App's SMS and password sign-in, and change nothing on a further restart.
// Uses only images already present (never pulls) and removes its labelled containers and network in `finally`.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KEYCLOAK = "quay.io/keycloak/keycloak:26.7.0", POSTGRES = "postgres:16";
const jar = path.resolve(process.env.IDO_NATIVE_JAR ?? path.join(root, "server/identity/keycloak-native/target/ido-native-auth-0.1.0-SNAPSHOT.jar"));
assert.ok(existsSync(jar), "Build the provider first (see server/identity/keycloak-native/README.md)");
const run = randomBytes(5).toString("hex"), label = `io.ido.keycloak-native-setup-test=${run}`, network = `ido-native-setup-${run}`;
const realmName = `ido-candidate-${randomBytes(16).toString("hex")}`, dbPassword = randomBytes(18).toString("hex"), adminPassword = randomBytes(18).toString("hex");
const secrets = { gatewaySecret: randomBytes(32).toString("base64url"), accountsSecret: randomBytes(32).toString("base64url") };
const setup = { realm: realmName, mobileClient: "ido-mobile", redirectUri: "fcztcx://oauth/callback", gatewayClient: "ido-native-gateway",
  accountsClient: "ido-native-accounts", passwordPolicy: "length(8) and maxLength(64) and regexPattern(^(?=.*[A-Za-z])(?=.*[0-9]).*$)", enabled: true };
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
if (process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT ||
    !/^(?:npipe:\/\/\/\/\.\/pipe\/|unix:\/\/\/)/u.test(docker("context","inspect","--format","{{.Endpoints.docker.Host}}"))) {
  throw Error("LOCAL_DOCKER_REQUIRED");
}
const port = await new Promise(resolve => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const origin = `http://127.0.0.1:${port}`, issuer = `${origin}/realms/${realmName}`, logical = "https://identity.example.invalid";
await mkdir(path.join(root, ".tmp"), { recursive: true });
const work = await mkdtemp(path.join(root, ".tmp/keycloak-native-setup-"));
const files = { realm: path.join(work, `${realmName}-realm.json`), setup: path.join(work, "setup.json"), secrets: path.join(work, "secrets.json") };
const cases = [];
let logs = "";

async function post(url, form, headers = {}) {
  const response = await fetch(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15000), headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(form) });
  let body; try { body = await response.json(); } catch { body = {}; }
  return { status: response.status, body };
}
async function startKeycloak(withPlugin) {
  const name = `ido-native-setup-kc-${run}`;
  const args = ["run", "-d", "--name", name, "--label", label, "--network", network, "--pull=never", "-p", `127.0.0.1:${port}:8080`,
    "-e", `KC_DB_PASSWORD=${dbPassword}`, "-e", "KC_BOOTSTRAP_ADMIN_USERNAME=setup-test-admin", "-e", `KC_BOOTSTRAP_ADMIN_PASSWORD=${adminPassword}`,
    "-v", `${files.realm}:/opt/keycloak/data/import/${realmName}-realm.json:ro`];
  if (withPlugin) args.push("-v", `${jar}:/opt/keycloak/providers/ido-native-auth.jar:ro`, "-v", `${files.setup}:/opt/keycloak/conf/ido-native/setup.json:ro`,
    "-v", `${files.secrets}:/opt/keycloak/conf/ido-native/secrets.json:ro`, "-e", "IDO_NATIVE_SETUP=/opt/keycloak/conf/ido-native/setup.json",
    "-e", "IDO_NATIVE_SECRETS=/opt/keycloak/conf/ido-native/secrets.json");
  // The live start command (service-start.sh): non-optimized start, so a mounted provider is built in on start.
  args.push(KEYCLOAK, "start", "--import-realm", "--db=postgres", `--db-url=jdbc:postgresql://ido-native-setup-db-${run}:5432/keycloak`, "--db-username=keycloak",
    "--http-enabled=true", `--hostname=${origin}`, "--log-level=info");
  docker(...args);
  for (let attempt = 0; attempt < 120; attempt++) {
    try { if ((await fetch(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(1500) })).ok) return name; } catch { /* still starting */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw Error("KEYCLOAK_START_TIMEOUT");
}
function stopKeycloak(name) { logs += docker("logs", name) + "\n"; docker("rm", "-f", name); }
async function admin() {
  const token = await post(`${origin}/realms/master/protocol/openid-connect/token`, { grant_type: "password", client_id: "admin-cli", username: "setup-test-admin", password: adminPassword });
  assert.equal(token.status, 200);
  const get = async item => (await fetch(`${origin}/admin/realms/${realmName}${item}`, { headers: { Authorization: `Bearer ${token.body.access_token}` } })).json();
  return { get, async state() {
    const realm = await get(""), clients = await get("/clients"), flows = await get("/authentication/flows"), profile = await get("/users/profile");
    const byId = id => clients.find(c => c.clientId === id);
    return { enabled: realm.attributes?.["ido.native.enabled"], passwordPolicy: realm.passwordPolicy, gateway: byId("ido-native-gateway"), accounts: byId("ido-native-accounts"),
      mobile: byId("ido-mobile"), clientCount: clients.length, flowIds: flows.filter(f => f.alias.startsWith("ido native")).map(f => `${f.alias}:${f.id}`).sort(),
      unmanaged: profile.unmanagedAttributePolicy, required: profile.attributes.filter(a => a.required).map(a => a.name),
      secret: async client => (await get(`/clients/${byId(client).id}/client-secret`)).value };
  } };
}

try {
  docker("image", "inspect", KEYCLOAK); docker("image", "inspect", POSTGRES);
  // Plain HTTP on loopback is accepted only for a realm marked as the local test (never set in a deployment).
  await writeFile(files.realm, JSON.stringify({ realm: realmName, enabled: true, sslRequired: "none", registrationAllowed: false, loginWithEmailAllowed: false,
    attributes: { "ido.native.local-test": "true" },
    clients: [{ clientId: "ido-mobile", enabled: true, publicClient: true, protocol: "openid-connect", standardFlowEnabled: true, directAccessGrantsEnabled: false,
      redirectUris: ["fcztcx://oauth/callback"], attributes: { "pkce.code.challenge.method": "S256" } }],
    users: [{ id: randomUUID(), username: "+8613800138000", enabled: true, attributes: { phone_number: ["+8613800138000"], phone_number_verified: ["true"] },
      credentials: [{ type: "password", value: "oldpass2026", temporary: false }] },
      ...(process.argv.includes("--with-isolated-api") ? [{ id: "fbb02013-5902-4851-a5aa-e71c51543981",
        username: "+8613800138063", enabled: true, credentials: [{ type: "password", value: "oldpass2026", temporary: false }] }] : [])] }));
  await writeFile(files.setup, JSON.stringify(setup)); await writeFile(files.secrets, JSON.stringify(secrets));
  // The Keycloak image runs as uid 1000; the live files are root-owned 0400 for uid 1000, here world-readable test files.
  for (const file of Object.values(files)) await chmod(file, 0o644);
  docker("network", "create", "--label", label, network);
  docker("run", "-d", "--name", `ido-native-setup-db-${run}`, "--label", label, "--network", network, "--pull=never", "-e", "POSTGRES_USER=keycloak",
    "-e", `POSTGRES_PASSWORD=${dbPassword}`, "-e", "POSTGRES_DB=keycloak", POSTGRES);

  // 1. Like live today: the realm without any native configuration.
  let kc = await startKeycloak(false);
  let state = await (await admin()).state();
  assert.equal(state.enabled, undefined); assert.equal(state.gateway, undefined); assert.ok(state.required.includes("email"));
  stopKeycloak(kc); cases.push("baseline-realm-without-native-configuration");

  // 2. The release: plugin + setup + secrets; the realm is reconciled in one start.
  kc = await startKeycloak(true);
  const first = await (await admin()).state();
  assert.equal(first.enabled, "true"); assert.equal(first.passwordPolicy, setup.passwordPolicy); assert.equal(first.unmanaged, "ADMIN_EDIT");
  assert.deepEqual(first.required.filter(name => ["email", "firstName", "lastName"].includes(name)), []);
  assert.equal(first.gateway.publicClient, false); assert.equal(first.gateway.attributes["ido.native.sms-gateway"], "true");
  assert.equal(first.gateway.standardFlowEnabled, false); assert.equal(first.gateway.directAccessGrantsEnabled, false);
  assert.equal(await first.secret("ido-native-gateway"), secrets.gatewaySecret); assert.equal(await first.secret("ido-native-accounts"), secrets.accountsSecret);
  assert.equal(first.accounts.serviceAccountsEnabled, true);
  assert.deepEqual([first.mobile.attributes["ido.native.flow"], first.mobile.attributes["ido.native.sms-flow"], first.mobile.attributes["ido.native.redirect-uri"]],
    ["ido native password", "ido native sms", "fcztcx://oauth/callback"]);
  assert.equal(first.mobile.directAccessGrantsEnabled, false);
  cases.push("plugin-start-reconciles-profile-policy-clients-flows-and-enables-last");
  // The release switch reads the reconciled realm back from the login-service database (native.py REALM_STATE).
  if (process.env.IDO_REALM_STATE_SQL) {
    const sql = (await import("node:fs")).readFileSync(process.env.IDO_REALM_STATE_SQL, "utf8").replaceAll("ido-candidate-34bcd68236c945dcaa6c181b1d505867", realmName);
    const out = execFileSync("docker", ["exec", "-i", `ido-native-setup-db-${run}`, "psql", "-X", "-U", "keycloak", "-d", "keycloak", "-qAt", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8" });
    await writeFile(path.join(root, ".tmp/keycloak-realm-state.json"), out.trim().split(String.fromCharCode(10)).at(-1));
    cases.push("switch-readback-sql-runs-on-the-reconciled-realm");
  }

  // The App path on the reconciled realm: SMS registration with consent, then the password set by reset.
  const sms = [], codes = new Map();
  const local = (url, init) => fetch(String(url).replace(logical, origin), init).then(actual => new Response(actual.body, { status: actual.status, headers: actual.headers }));
  const gateway = createMobileNativeGateway({ issuer: `${logical}/realms/${realmName}`, gatewayClientId: "ido-native-gateway", gatewaySecret: secrets.gatewaySecret,
    mobileClientId: "ido-mobile", quotaSecret: randomBytes(32), quota: { reserve: async () => true }, networkIdentity: () => "203.0.113.9", fetch: local, publicBase: "/api/mobile-auth",
    sms: { policyVersion: "2026-10", challenges: createMobileSmsChallengeService({ pepper: randomBytes(32), delivery: { sendVerificationCode: async input => { sms.push(input); } },
      store: { reserve: async () => true, put: async row => { codes.set(row.id, { ...row, expiresAt: Date.now() + row.ttlMs }); }, remove: async id => { codes.delete(id); },
        consume: async ({ id, digest, binding, now }) => { const row = codes.get(id); codes.delete(id); return row && row.digest === digest && row.binding === binding && row.expiresAt > now ? { phone: row.phone } : null; } } }),
      // As in the runtime: the account client reaches the identity service directly (the public edge never routes /admin).
      registrar: createKeycloakNativeAccounts({ baseUrl: "http://identity", realm: realmName, clientId: "ido-native-accounts", clientSecret: secrets.accountsSecret,
        transport: (url, init) => fetch(String(url).replace("http://identity", origin), init).then(actual => new Response(actual.body, { status: actual.status, headers: actual.headers })) }) } });
  const server = createHttpServer((request, reply) => { void gateway(request, reply); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const app = route => `http://127.0.0.1:${server.address().port}/api/mobile-auth/${route}`;
    const exchange = (code, verifier) => post(`${issuer}/protocol/openid-connect/token`, { client_id: "ido-mobile", grant_type: "authorization_code", code, redirect_uri: "fcztcx://oauth/callback", code_verifier: verifier });
    const pkce = () => { const verifier = randomBytes(32).toString("base64url"); return { verifier, form: { client_id: "ido-mobile", response_type: "code", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" } }; };
    const code = async (phone, purpose, binding) => { const sent = await post(app("sms"), { client_id: "ido-mobile", login_hint: phone, purpose, sms_binding: binding }); assert.equal(sent.status, 200); return { sms_challenge: sent.body.sms_challenge, sms_code: sms.at(-1).code, sms_binding: binding }; };
    const binding = randomBytes(32).toString("base64url");
    let attempt = pkce();
    const registered = await post(app("challenge"), { ...attempt.form, login_hint: "+8613800138077", consent: "2026-10", ...(await code("+8613800138077", "login", binding)) });
    assert.equal(registered.status, 200, `${registered.status}/${registered.body.error}`); assert.equal(registered.body.registered, true);
    assert.equal((await exchange(registered.body.authorization_code, attempt.verifier)).status, 200);
    attempt = pkce();
    const reset = await post(app("password-reset"), { ...attempt.form, login_hint: "+8613800138077", new_password: "newpass2026", ...(await code("+8613800138077", "reset", binding)) });
    assert.equal(reset.status, 200, `${reset.status}/${reset.body.error}`);
    attempt = pkce();
    const password = await post(app("challenge"), { ...attempt.form, login_hint: "+8613800138077", password: "newpass2026" });
    assert.equal(password.status, 200); assert.equal((await exchange(password.body.authorization_code, attempt.verifier)).status, 200);
    attempt = pkce();
    assert.equal((await post(app("challenge"), { ...attempt.form, login_hint: "+8613800138000", password: "oldpass2026" })).status, 200);
    cases.push("app-sms-registration-reset-and-password-sign-in-on-the-reconciled-realm");
    // A 2026-09 phone-as-username account (no verified phone attribute, as on the live realm): the SMS proof binds it to
    // its verified owner, the same account signs in (no second account), and its own password then works in the App.
    const master = (await post(`${origin}/realms/master/protocol/openid-connect/token`, { grant_type: "password", client_id: "admin-cli", username: "setup-test-admin", password: adminPassword })).body.access_token;
    const legacyPhone = "+8613800138099", adminHeaders = { Authorization: `Bearer ${master}`, "content-type": "application/json" };
    const createdLegacy = await fetch(`${origin}/admin/realms/${realmName}/users`, { method: "POST", headers: adminHeaders,
      body: JSON.stringify({ username: legacyPhone, enabled: true, credentials: [{ type: "password", value: "legacy2026", temporary: false }] }) });
    assert.equal(createdLegacy.status, 201);
    const legacyUser = async () => (await (await fetch(`${origin}/admin/realms/${realmName}/users?${new URLSearchParams({ username: legacyPhone, exact: "true" })}`, { headers: adminHeaders })).json());
    const [before] = await legacyUser();
    attempt = pkce();
    assert.notEqual((await post(app("challenge"), { ...attempt.form, login_hint: legacyPhone, password: "legacy2026" })).status, 200);  // Unbound: refused before.
    attempt = pkce();
    const legacy = await post(app("challenge"), { ...attempt.form, login_hint: legacyPhone, consent: "2026-10", ...(await code(legacyPhone, "login", binding)) });
    assert.equal(legacy.status, 200, `${legacy.status}/${legacy.body.error}`);
    const legacyTokens = await exchange(legacy.body.authorization_code, attempt.verifier);
    assert.equal(legacyTokens.status, 200);
    assert.equal(JSON.parse(Buffer.from(legacyTokens.body.access_token.split(".")[1], "base64url")).sub, before.id);
    const after = await legacyUser();
    assert.equal(after.length, 1);
    assert.deepEqual([after[0].attributes?.phone_number, after[0].attributes?.phone_number_verified], [[legacyPhone], ["true"]]);
    attempt = pkce();
    const legacyPassword = await post(app("challenge"), { ...attempt.form, login_hint: legacyPhone, password: "legacy2026" });
    assert.equal(legacyPassword.status, 200, `${legacyPassword.status}/${legacyPassword.body.error}`);
    assert.equal((await exchange(legacyPassword.body.authorization_code, attempt.verifier)).status, 200);
    cases.push("legacy-phone-username-account-bound-by-sms-then-password-sign-in");
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  if (process.argv.includes("--with-isolated-api")) {
    const { verifySeparatedLogin } = await import("./verify-separated-native-auth.mjs");
    await verifySeparatedLogin({ root, network, keycloakContainer: kc, realmName, secrets, label, run });
    cases.push("web-and-private-identity-services-with-real-keycloak-and-postgres");
  }
  stopKeycloak(kc);

  // 3. A further start with the same files changes nothing.
  kc = await startKeycloak(true);
  const second = await (await admin()).state();
  assert.deepEqual(second.flowIds, first.flowIds); assert.equal(second.clientCount, first.clientCount);
  assert.equal(second.gateway.id, first.gateway.id); assert.equal(second.accounts.id, first.accounts.id); assert.equal(second.enabled, "true");
  stopKeycloak(kc); cases.push("second-start-is-idempotent");
  assert.ok(logs.includes("IDO native sign-in realm setup applied")); assert.ok(!logs.includes("realm setup not applied"));
  console.log(`Keycloak native realm setup: ${cases.length} cases passed (synthetic data only).`);
} finally {
  for (const id of docker("ps", "-aq", "--filter", `label=${label}`).split(/\s+/u).filter(Boolean)) { try { logs += docker("logs", id) + String.fromCharCode(10); } catch { /* gone */ } docker("rm", "-f", id); }
  try { docker("network", "rm", network); } catch { /* not created */ }
  await rm(work, { recursive: true, force: true });
  for (const value of [dbPassword, adminPassword, secrets.gatewaySecret, secrets.accountsSecret]) logs = logs.replaceAll(value, "[redacted]");
  await writeFile(path.join(root, ".tmp/keycloak-native-setup-test.log"), logs);
}
