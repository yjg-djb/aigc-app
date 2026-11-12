import assert from "node:assert/strict";
import { before, after, beforeEach, test } from "node:test";
import { boundary } from "./fixtures/oidc-native-boundary.mjs";
import { loadCandidateOidcAdapter } from "./fixtures/oidc-adapter-loader.mjs";
import { candidateIssuer, startOidcProtocolServer } from "./fixtures/oidc-protocol-server.mjs";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";

let provider, loaded, adapter, originalFetch;
before(async () => {
  provider = await startOidcProtocolServer(); originalFetch = globalThis.fetch; globalThis.fetch = provider.transport;
  boundary.browser = provider.browser; loaded = await loadCandidateOidcAdapter(candidateIssuer); adapter = loaded.mobileOidcAdapter;
});
after(async () => { globalThis.fetch = originalFetch; boundary.browser = null; boundary.values.clear(); loaded?.dispose(); await provider?.stop(); });
beforeEach(async () => {
  boundary.available = true; boundary.failWrite = false; boundary.failReadKey = null; await adapter.clearLocalSession();
  boundary.browser = provider.browser;
  Object.assign(provider.state, { subject: "buyer-a", browser: "success", discoveryPatch: {}, actionStatus: "success", tokenFailure: null, revokeFailure: false, refreshGate: null });
});

test("SDK state mismatch refuses the callback before exchanging a code or saving credentials", async () => {
  const exchanges = provider.state.exchanges; provider.state.browser = "wrong-state";
  await assert.rejects(adapter.signIn(), { code: "AUTHORIZATION_FAILED" });
  assert.equal(provider.state.exchanges, exchanges); assert.equal((await adapter.readSummary()).present, false);
});
test("cancelled account switching preserves the existing account and session generation", async () => {
  const previous = await adapter.signIn(); provider.state.subject = "buyer-b"; provider.state.browser = "cancel";
  await assert.rejects(adapter.signIn(), { code: "USER_CANCELLED" });
  assert.deepEqual(await adapter.readSummary(), previous);
});
test("the protocol server rejects an altered PKCE challenge and creates no local session", async () => {
  boundary.browser = (url, redirect) => { const changed = new URL(url); changed.searchParams.set("code_challenge", "A".repeat(43)); return provider.browser(changed.href, redirect); };
  await assert.rejects(adapter.signIn(), { code: "TOKEN_EXCHANGE_FAILED" });
  assert.equal((await adapter.readSummary()).present, false);
});

for (const [name, patch] of [
  ["issuer mismatch", { issuer: "https://other.example.test" }],
  ["missing issuer", { issuer: null }],
  ["no code flow", { response_types_supported: ["token"] }],
  ["no PKCE S256", { code_challenge_methods_supported: ["plain"] }],
  ["cross-origin token endpoint", { token_endpoint: "https://other.example.test/token" }],
  ["HTTP token endpoint", { token_endpoint: "http://oidc.candidate.example.test/realms/ido/token" }],
  ["fragment-bearing endpoint", { token_endpoint: `${candidateIssuer}/token#secret` }],
]) test(`Discovery refuses ${name} before browser or credential mutation`, async () => {
  provider.state.discoveryPatch = patch; const count = provider.state.exchanges;
  await assert.rejects(adapter.signIn(), { code: "DISCOVERY_INVALID" });
  assert.equal(provider.state.exchanges, count); assert.equal(boundary.values.size, 0);
});

function api() { return createMobileApiClient({ configuration: { status: "configured", baseUrl: candidateIssuer, timeoutMs: 5000 }, metadata: { platform: "ios", version: "oidc-contract" }, sessionProvider: adapter }); }
function ageStoredAccess(seconds) {
  const key = "ido.session.metadata.v1", metadata = JSON.parse(boundary.values.get(key));
  boundary.values.set(key, JSON.stringify({ ...metadata, issuedAt: metadata.issuedAt - seconds }));
}
test("idle resume renews before a non-replayable write and submits the command only once", async () => {
  const summary = await adapter.signIn(), before = provider.state.refreshes;
  ageStoredAccess(90); provider.expireAccess();
  const offset = provider.state.requests.length;
  assert.deepEqual(await api().request("/command", { method: "POST", body: { value: "synthetic" } }), { subject: "buyer-a" });
  assert.equal(provider.state.refreshes, before + 1);
  assert.equal(provider.state.requests.slice(offset).filter(r => r.path.endsWith("/command")).length, 1);
  assert.equal((await adapter.readSummary()).sessionBinding, summary.sessionBinding);
});
test("concurrent near-expiry reads share one renewal and expose only the access snapshot", async () => {
  const summary = await adapter.signIn(), before = provider.state.refreshes;
  ageStoredAccess(50);
  const sessions = await Promise.all(Array.from({ length: 5 }, () => adapter.readAccessSession()));
  assert.equal(provider.state.refreshes, before + 1);
  for (const session of sessions) {
    assert.deepEqual(session, sessions[0]);
    assert.deepEqual(Object.keys(session).sort(), ["accessToken", "sessionBinding"]);
    assert.equal(session.sessionBinding, summary.sessionBinding);
  }
});
test("proactive renewal retains credentials on temporary failure and recovers without another sign-in", async () => {
  await adapter.signIn(); ageStoredAccess(90);
  const saved = new Map(boundary.values), exchanges = provider.state.exchanges;
  provider.state.tokenFailure = "temporarily_unavailable";
  await assert.rejects(adapter.readAccessSession(), { code: "REFRESH_FAILED" });
  assert.deepEqual(boundary.values, saved);
  provider.state.tokenFailure = null;
  assert.deepEqual(await api().request("/account"), { subject: "buyer-a" });
  assert.equal(provider.state.exchanges, exchanges);
});
test("revoked idle session refuses the first write and clears the rejected credentials", async () => {
  await adapter.signIn(); ageStoredAccess(90); provider.state.tokenFailure = "invalid_grant";
  const offset = provider.state.requests.length;
  await assert.rejects(api().request("/command", { method: "POST", body: {} }));
  assert.equal(boundary.values.size, 0);
  assert.equal(provider.state.requests.slice(offset).filter(r => r.path.endsWith("/command")).length, 0);
});
test("concurrent real HTTP 401s refresh once and replay reads with the same session generation", async () => {
  const summary = await adapter.signIn(), old = await adapter.readAccessSession(), before = provider.state.refreshes;
  provider.expireAccess(); const results = await Promise.all([api().request("/account"), api().request("/account"), api().request("/account")]);
  assert.deepEqual(results, [{ subject: "buyer-a" }, { subject: "buyer-a" }, { subject: "buyer-a" }]);
  assert.equal(provider.state.refreshes, before + 1);
  const current = await adapter.readAccessSession(); assert.equal(current.sessionBinding, summary.sessionBinding); assert.ok(current.accessToken !== old.accessToken);
});
test("rotated refresh tokens are unusable while the current session remains valid", async () => {
  await adapter.signIn(); const old = [...boundary.values.entries()].find(([key]) => key.includes("refresh-token"))[1];
  await adapter.refresh();
  const response = await provider.transport(`${candidateIssuer}/token`, { method: "POST", body: new URLSearchParams({ client_id: "ido-mobile", grant_type: "refresh_token", refresh_token: old }) });
  assert.equal(response.status, 400); assert.equal((await response.json()).error, "invalid_grant"); assert.equal((await adapter.readSummary()).present, true);
});
test("invalid_grant clears the matching stored generation", async () => {
  await adapter.signIn(); provider.state.tokenFailure = "invalid_grant";
  await assert.rejects(adapter.refresh(), { code: "REFRESH_REJECTED", sessionInvalidated: true });
  assert.equal(boundary.values.size, 0);
});
test("transient refresh failure retains credentials for retry", async () => {
  const summary = await adapter.signIn(); provider.state.tokenFailure = "temporarily_unavailable";
  await assert.rejects(adapter.refresh(), { code: "REFRESH_FAILED", retryable: true, sessionInvalidated: false });
  assert.deepEqual(await adapter.readSummary(), summary);
});

for (const method of ["readSummary", "readAccessSession"]) {
  test(`${method} keeps a temporarily unreadable session retryable without deleting credentials`, async () => {
    const summary = await adapter.signIn();
    const saved = new Map(boundary.values);
    boundary.failReadKey = "ido.session.refresh-token.v1";
    try {
      await assert.rejects(adapter[method](), {
        code: "SESSION_READ_FAILED", kind: "server", retryable: true, sessionInvalidated: false,
      });
      assert.deepEqual(boundary.values, saved);
    } finally { boundary.failReadKey = null; }
    assert.deepEqual(await adapter.readSummary(), summary);
    assert.deepEqual(await api().request("/account"), { subject: "buyer-a" });
  });
}

test("invalid stored session is cleared and requires authentication", async () => {
  await adapter.signIn();
  boundary.values.set("ido.session.metadata.v1", "invalid-json");
  await assert.rejects(adapter.readSummary(), {
    code: "SESSION_READ_FAILED", kind: "authentication", retryable: false, sessionInvalidated: true,
  });
  assert.equal(boundary.values.size, 0);
});
test("successful browser logout revokes the current refresh token before clearing all local records", async () => {
  await adapter.signIn(); const before = provider.state.revocations;
  assert.deepEqual(await adapter.signOut(), { summary: { present: false, expiresAt: null, sessionBinding: null }, browserSessionEnded: true, refreshTokenRevoked: true });
  assert.equal(provider.state.revocations, before + 1); assert.equal(boundary.values.size, 0);
});
test("cancelled logout retains the current session without revoking it", async () => {
  const summary = await adapter.signIn(), before = provider.state.revocations; provider.state.browser = "cancel";
  await assert.rejects(adapter.signOut(), { code: "USER_CANCELLED" });
  assert.deepEqual(await adapter.readSummary(), summary); assert.equal(provider.state.revocations, before);
});
test("HTTP 503 revocation cannot be mistaken for successful logout", async () => {
  const summary = await adapter.signIn(); provider.state.revokeFailure = true;
  await assert.rejects(adapter.signOut(), { code: "LOGOUT_FAILED" });
  assert.deepEqual(await adapter.readSummary(), summary);
});
test("switching accounts invalidates the prior binding and sends subsequent API reads as B", async () => {
  await adapter.signIn(); const a = await adapter.readAccessSession(); provider.state.subject = "buyer-b";
  const b = await adapter.signIn(); assert.ok(b.sessionBinding !== a.sessionBinding);
  await assert.rejects(adapter.recoverAccessSession(a), { code: "SESSION_SUPERSEDED" });
  assert.deepEqual(await api().request("/account"), { subject: "buyer-b" });
});
test("a pending refresh settles before account switching and cannot overwrite B", async () => {
  await adapter.signIn(); const a = await adapter.readAccessSession();
  let release; provider.state.refreshGate = new Promise(resolve => { release = resolve; });
  const before = provider.state.refreshes;
  const recovered = adapter.recoverAccessSession(a); const rejected = assert.rejects(recovered, { code: "SESSION_SUPERSEDED" });
  const deadline = Date.now() + 2000;
  while (provider.state.refreshes === before) { assert.ok(Date.now() < deadline); await new Promise(resolve => setTimeout(resolve, 5)); }
  provider.state.subject = "buyer-b"; const switched = adapter.signIn();
  await assert.rejects(adapter.readAccessSession(), { code: "SESSION_OPERATION_IN_PROGRESS" });
  release(); await rejected; const b = await switched;
  assert.ok(b.sessionBinding !== a.sessionBinding); assert.deepEqual(await api().request("/account"), { subject: "buyer-b" });
});
test("native credential write failure leaves no partial session", async () => {
  boundary.failWrite = true; await assert.rejects(adapter.signIn(), { code: "CREDENTIAL_WRITE_FAILED" });
  assert.equal(boundary.values.size, 0);
});
test("unavailable native credential storage prevents opening the browser", async () => {
  boundary.available = false; let opened = false; boundary.browser = () => { opened = true; throw Error("Unexpected browser"); };
  await assert.rejects(adapter.signIn(), { code: "CREDENTIAL_STORAGE_UNAVAILABLE" }); assert.equal(opened, false);
});

test("installed Expo PKCE and code exchange create a valid stored session", async () => {
  const before = provider.state.pkceVerified, summary = await adapter.signIn();
  assert.equal(summary.present, true); assert.ok(summary.sessionBinding.length >= 16);
  assert.equal(provider.state.pkceVerified, before + 1);
  assert.equal((await adapter.readAccessSession()).sessionBinding, summary.sessionBinding);
});

test("password action uses fresh PKCE verification, retains the account, and rotates to browser logout ownership", async () => {
  const previous = await adapter.signIn();
  let action;
  boundary.browser = (url, redirect) => { action = new URL(url); return provider.browser(url, redirect); };
  const result = await adapter.changePassword(previous.sessionBinding);
  assert.equal(action.searchParams.get("kc_action"), "UPDATE_PASSWORD");
  assert.equal(action.searchParams.get("max_age"), "0");
  assert.equal(action.searchParams.get("code_challenge_method"), "S256");
  assert.ok(action.searchParams.get("id_token_hint"));
  assert.notEqual(result.sessionBinding, previous.sessionBinding);
  assert.match(result.sessionBinding, /^oidc-session:/u);
  assert.deepEqual(await api().request("/account"), { subject: "buyer-a" });
  const logouts = provider.state.logouts;
  await adapter.signOut();
  assert.equal(provider.state.logouts, logouts + 1);
});

for (const [browser, actionStatus, code] of [["cancel", "success", "USER_CANCELLED"], ["success", "cancelled", "USER_CANCELLED"], ["success", null, "PASSWORD_CHANGE_FAILED"], ["wrong-state", "success", "PASSWORD_CHANGE_FAILED"]]) {
  test(`password action ${browser}/${actionStatus} never reports success or replaces credentials`, async () => {
    const previous = await adapter.signIn(), saved = new Map(boundary.values), exchanges = provider.state.exchanges;
    Object.assign(provider.state, { browser, actionStatus });
    await assert.rejects(adapter.changePassword(previous.sessionBinding), { code });
    assert.deepEqual(boundary.values, saved);
    assert.equal(provider.state.exchanges, exchanges);
  });
}

test("password action refuses another account and revokes the unadopted grant", async () => {
  const previous = await adapter.signIn(), saved = new Map(boundary.values), revocations = provider.state.revocations;
  provider.state.subject = "buyer-b";
  await assert.rejects(adapter.changePassword(previous.sessionBinding), { code: "PASSWORD_ACCOUNT_MISMATCH" });
  assert.deepEqual(boundary.values, saved);
  assert.equal(provider.state.revocations, revocations + 1);
  assert.deepEqual(await api().request("/account"), { subject: "buyer-a" });
});

test("password action rejects stale account binding before browser, and renews an idle current account", async () => {
  const previous = await adapter.signIn(), exchanges = provider.state.exchanges;
  await assert.rejects(adapter.changePassword("different-account-binding"), { code: "SESSION_SUPERSEDED" });
  assert.equal(provider.state.exchanges, exchanges);
  ageStoredAccess(90); provider.expireAccess();
  const refreshes = provider.state.refreshes;
  await adapter.changePassword(previous.sessionBinding);
  assert.equal(provider.state.refreshes, refreshes + 1);
  assert.deepEqual(await api().request("/account"), { subject: "buyer-a" });
});

test("password action refuses a foreign UserInfo URL before sending credentials", async () => {
  const previous = await adapter.signIn(), count = provider.state.requests.length;
  provider.state.discoveryPatch = { userinfo_endpoint: "https://foreign.example.test/userinfo" };
  await assert.rejects(adapter.changePassword(previous.sessionBinding), { code: "DISCOVERY_INVALID" });
  assert.equal(provider.state.requests.slice(count).filter(r => r.path.endsWith("/userinfo") || r.path.endsWith("/authorize")).length, 0);
});
