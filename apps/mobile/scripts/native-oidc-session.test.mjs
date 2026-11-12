import assert from "node:assert/strict";
import { before, after, beforeEach, test } from "node:test";
import { boundary } from "./fixtures/oidc-native-boundary.mjs";
import { loadCandidateOidcAdapter } from "./fixtures/oidc-adapter-loader.mjs";
import { candidateIssuer, startOidcProtocolServer } from "./fixtures/oidc-protocol-server.mjs";

let provider, loaded, adapter, originalFetch;
before(async () => {
  provider = await startOidcProtocolServer(); originalFetch = globalThis.fetch; globalThis.fetch = provider.transport;
  loaded = await loadCandidateOidcAdapter(candidateIssuer); adapter = loaded.mobileOidcAdapter;
});
after(async () => { globalThis.fetch = originalFetch; boundary.browser = null; boundary.values.clear(); loaded?.dispose(); await provider?.stop(); });
beforeEach(async () => {
  boundary.available = true; boundary.failWrite = false; boundary.browser = () => { throw Error("Native login must never navigate a browser"); };
  await adapter.clearLocalSession(); Object.assign(provider.state, { subject: "buyer-a", phoneUsername: "+8613800138000", browser: "success", actionStatus: "success", revokeFailure: false, tokenFailure: null, refreshGate: null });
});
// Synthetic protocol fixture only: creates a PKCE-bound code at its authorization
// handler. Production uses the actual Keycloak challenge extension, tested separately.
async function authorize(challenge) {
  const url = new URL(`${candidateIssuer}/authorize`);
  url.search = new URLSearchParams({ client_id: "ido-mobile", redirect_uri: "fcztcx://oauth/callback", response_type: "code",
    code_challenge: challenge, code_challenge_method: "S256", state: "synthetic-native-request" }).toString();
  const response = await provider.transport(url); await response.body?.cancel();
  assert.equal(response.status, 302);
  return new URL(response.headers.get("location")).searchParams.get("code");
}
test("native PKCE login restores stored binding, refreshes once and logs out without browser", async () => {
  const summary = await adapter.signInWithNativeChallenge(authorize, new AbortController().signal);
  assert.match(summary.sessionBinding, /^native-oidc-session:/u);
  assert.deepEqual(await adapter.readSummary(), summary);
  const before = provider.state.refreshes; const access = await adapter.readAccessSession();
  const refreshed = await Promise.all([adapter.recoverAccessSession(access), adapter.recoverAccessSession(access)]);
  assert.equal(provider.state.refreshes, before + 1); assert.deepEqual(refreshed[0], refreshed[1]);
  assert.equal((await adapter.readSummary()).sessionBinding, summary.sessionBinding);
  const result = await adapter.signOut(); assert.equal(result.browserSessionEnded, null); assert.equal(result.refreshTokenRevoked, true);
  assert.equal((await adapter.readSummary()).present, false);
});
test("cancelled native account switch preserves existing session", async () => {
  const original = await adapter.signInWithNativeChallenge(authorize, new AbortController().signal);
  const controller = new AbortController();
  await assert.rejects(adapter.signInWithNativeChallenge(async challenge => { const code = await authorize(challenge); controller.abort(); return code; }, controller.signal), { code: "USER_CANCELLED" });
  assert.deepEqual(await adapter.readSummary(), original);
});
test("native logout revocation failure retains credentials for retry", async () => {
  const original = await adapter.signInWithNativeChallenge(authorize, new AbortController().signal);
  provider.state.revokeFailure = true; await assert.rejects(adapter.signOut(), { code: "LOGOUT_FAILED" });
  assert.deepEqual(await adapter.readSummary(), original);
});
test("storage failure never reports a successfully saved native session", async () => {
  boundary.failWrite = true;
  await assert.rejects(adapter.signInWithNativeChallenge(authorize, new AbortController().signal), { code: "CREDENTIAL_WRITE_FAILED" });
  boundary.failWrite = false; assert.equal((await adapter.readSummary()).present, false);
});
test("native challenge failure never exchanges a code", async () => {
  const exchanges = provider.state.exchanges;
  await assert.rejects(adapter.signInWithNativeChallenge(async () => { throw Error("Synthetic rejected challenge"); }, new AbortController().signal));
  assert.equal(provider.state.exchanges, exchanges); assert.equal((await adapter.readSummary()).present, false);
});
test("cancellation during token exchange revokes the returned refresh token without saving", async () => {
  const controller = new AbortController(), revoked = provider.state.revocations;
  globalThis.fetch = async (url, options) => {
    const result = await provider.transport(url, options);
    if (String(url).endsWith("/token")) controller.abort();
    return result;
  };
  try {
    await assert.rejects(adapter.signInWithNativeChallenge(authorize, controller.signal), { code: "USER_CANCELLED" });
    assert.equal((await adapter.readSummary()).present, false);
    assert.equal(provider.state.revocations, revoked + 1);
  } finally { globalThis.fetch = provider.transport; }
});

test("current-account SMS password reset uses only the server phone and never opens a browser", async () => {
  const original = await adapter.signInWithNativeChallenge(authorize, new AbortController().signal);
  const account = await adapter.readPasswordAccount(original.sessionBinding);
  assert.deepEqual(account, { phone: "+8613800138000", sessionBinding: original.sessionBinding });
  const result = await adapter.signInWithNativeChallenge(authorize, new AbortController().signal, account);
  assert.notEqual(result.sessionBinding, original.sessionBinding);
  assert.match(result.sessionBinding, /^native-oidc-session:/u);
  assert.equal((await adapter.signOut()).browserSessionEnded, null);
});

test("SMS password action rejects a stale binding or phone before calling the password endpoint", async () => {
  const original = await adapter.signInWithNativeChallenge(authorize, new AbortController().signal);
  const account = await adapter.readPasswordAccount(original.sessionBinding);
  let called = false;
  const noMutation = async challenge => { called = true; return authorize(challenge); };
  await assert.rejects(adapter.signInWithNativeChallenge(noMutation, new AbortController().signal,
    { ...account, sessionBinding: "stale-password-account-binding" }), { code: "SESSION_SUPERSEDED" });
  await assert.rejects(adapter.signInWithNativeChallenge(noMutation, new AbortController().signal,
    { ...account, phone: "+8613900139000" }), { code: "PASSWORD_ACCOUNT_MISMATCH" });
  assert.equal(called, false);
  assert.deepEqual(await adapter.readSummary(), original);
});

test("SMS password action refuses a changed identity from the code exchange and preserves current credentials", async () => {
  const original = await adapter.signInWithNativeChallenge(authorize, new AbortController().signal);
  const account = await adapter.readPasswordAccount(original.sessionBinding), saved = new Map(boundary.values), revoked = provider.state.revocations;
  await assert.rejects(adapter.signInWithNativeChallenge(async challenge => { provider.state.subject = "buyer-b"; return authorize(challenge); }, new AbortController().signal, account), { code: "PASSWORD_ACCOUNT_MISMATCH" });
  assert.deepEqual(boundary.values, saved);
  assert.equal(provider.state.revocations, revoked + 1);
});

test("native account retains browser cleanup ownership after cancelling AIA, refresh, and adapter restart", async () => {
  const original = await adapter.signInWithNativeChallenge(authorize, new AbortController().signal);
  boundary.browser = provider.browser; provider.state.actionStatus = "cancelled";
  await assert.rejects(adapter.changePassword(original.sessionBinding), { code: "USER_CANCELLED" });
  assert.deepEqual(await adapter.readSummary(), original);
  assert.equal(JSON.parse(boundary.values.get("ido.session.metadata.v1")).browserLogoutRequired, true);
  await adapter.refresh();
  assert.equal(JSON.parse(boundary.values.get("ido.session.metadata.v1")).browserLogoutRequired, true);
  const restarted = await loadCandidateOidcAdapter(candidateIssuer);
  try {
    const before = provider.state.logouts;
    let logoutUrl;
    boundary.browser = (url, redirect) => { logoutUrl = new URL(url); return provider.browser(url, redirect); };
    await restarted.mobileOidcAdapter.signOut();
    assert.equal(provider.state.logouts, before + 1);
    assert.equal(logoutUrl.searchParams.has("id_token_hint"), false);
  } finally { restarted.dispose(); }
});

test("another identity operation cannot interleave while a bound SMS password exchange is pending", async () => {
  const original = await adapter.signInWithNativeChallenge(authorize, new AbortController().signal);
  const account = await adapter.readPasswordAccount(original.sessionBinding);
  let release, started;
  const ready = new Promise(resolve => { started = resolve; });
  const pending = adapter.signInWithNativeChallenge(async challenge => { await new Promise(resolve => { release = resolve; started(); }); return authorize(challenge); }, new AbortController().signal, account);
  await ready;
  await assert.rejects(adapter.signOut(), { code: "SESSION_OPERATION_IN_PROGRESS" });
  release(); await pending;
  assert.equal((await adapter.readSummary()).present, true);
});


test("bound password storage failure revokes the new grant", async () => {
  const original = await adapter.signInWithNativeChallenge(authorize, new AbortController().signal);
  const account = await adapter.readPasswordAccount(original.sessionBinding), revoked = provider.state.revocations;
  boundary.failWrite = true;
  try { await assert.rejects(adapter.signInWithNativeChallenge(authorize, new AbortController().signal, account), { code: "PASSWORD_RESULT_UNCONFIRMED" }); }
  finally { boundary.failWrite = false; }
  assert.equal(provider.state.revocations, revoked + 1);
  // The secure-store owner removes an interrupted record rather than returning mixed credentials.
  assert.equal((await adapter.readSummary()).present, false);
});

test("bound password token exchange cancellation revokes its grant and reports uncertain password state", async () => {
  const original = await adapter.signInWithNativeChallenge(authorize, new AbortController().signal);
  const account = await adapter.readPasswordAccount(original.sessionBinding), revoked = provider.state.revocations, controller = new AbortController();
  globalThis.fetch = async (url, options) => { const result = await provider.transport(url, options); if (String(url).endsWith("/token")) controller.abort(); return result; };
  try { await assert.rejects(adapter.signInWithNativeChallenge(authorize, controller.signal, account), { code: "PASSWORD_RESULT_UNCONFIRMED" }); }
  finally { globalThis.fetch = provider.transport; }
  assert.equal(provider.state.revocations, revoked + 1);
  assert.deepEqual(await adapter.readSummary(), original);
});

test("bound password identity mismatch does not conceal failed grant revocation", async () => {
  const original = await adapter.signInWithNativeChallenge(authorize, new AbortController().signal);
  const account = await adapter.readPasswordAccount(original.sessionBinding);
  provider.state.revokeFailure = true;
  await assert.rejects(adapter.signInWithNativeChallenge(async challenge => { provider.state.subject = "buyer-b"; return authorize(challenge); }, new AbortController().signal, account), { code: "PASSWORD_SESSION_CLEANUP_FAILED" });
  assert.deepEqual(await adapter.readSummary(), original);
});


test("bound password CAS conflict revokes the grant without overwriting a replacement binding", async () => {
  const original = await adapter.signInWithNativeChallenge(authorize, new AbortController().signal);
  const account = await adapter.readPasswordAccount(original.sessionBinding), revoked = provider.state.revocations;
  const replacement = "native-oidc-session:replacement-during-reset";
  await assert.rejects(adapter.signInWithNativeChallenge(async challenge => {
    const code = await authorize(challenge);
    const key = "ido.session.metadata.v1", metadata = JSON.parse(boundary.values.get(key));
    boundary.values.set(key, JSON.stringify({ ...metadata, sessionBinding: replacement }));
    return code;
  }, new AbortController().signal, account), { code: "PASSWORD_RESULT_UNCONFIRMED" });
  assert.equal(provider.state.revocations, revoked + 1);
  assert.equal((await adapter.readSummary()).sessionBinding, replacement);
});
