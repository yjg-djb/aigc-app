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
  await adapter.clearLocalSession(); Object.assign(provider.state, { subject: "buyer-a", revokeFailure: false, tokenFailure: null, refreshGate: null });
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
