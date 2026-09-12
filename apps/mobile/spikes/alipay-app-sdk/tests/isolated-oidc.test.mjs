import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { boundary } from '../../../scripts/fixtures/oidc-native-boundary.mjs';
import { loadCandidateOidcAdapter } from '../../../scripts/fixtures/oidc-adapter-loader.mjs';
import { candidateIssuer, startOidcProtocolServer } from '../../../scripts/fixtures/oidc-protocol-server.mjs';
import { resolveMobileOidcConfiguration } from '../../../src/platform/auth/oidcContract.ts';
import { createRegistrationCredentialStore } from '../src/platform/registrationCredentialStore.ts';

const clientId = 'ido-alipay-spike', redirectUri = 'ido-alipay-spike://oauth/callback';
let provider, loaded, originalFetch, adapter, onNextWrite = null;
const values = new Map();
const storage = {
  async getItemAsync(key) { return values.get(key) ?? null; },
  async setItemAsync(key, value) { values.set(key, value); const hook = onNextWrite; onNextWrite = null; hook?.(); },
  async deleteItemAsync(key) { values.delete(key); },
};
before(async () => {
  provider = await startOidcProtocolServer({ clientId, redirectUri }); originalFetch = globalThis.fetch; globalThis.fetch = provider.transport;
  boundary.browser = provider.browser; loaded = await loadCandidateOidcAdapter(candidateIssuer);
  const configuration = { ...resolveMobileOidcConfiguration({ issuer: candidateIssuer }), clientId, redirectUri };
  adapter = loaded.createMobileOidcAdapter(configuration, { ...createRegistrationCredentialStore(storage, 'test-alipay-registration'), async isCredentialStoreAvailable() { return true; } });
  configuration.clientId = 'mutation-must-not-change-runtime'; configuration.redirectUri = 'fcztcx://oauth/callback';
});
after(async () => { globalThis.fetch = originalFetch; boundary.browser = null; boundary.values.clear(); values.clear(); loaded?.dispose(); await provider?.stop(); });
beforeEach(() => { provider.state.browser = 'success'; boundary.browser = provider.browser; onNextWrite = null; });

// Test-only authorization server: issues a one-use synthetic code bound to the
// real Expo-generated PKCE challenge. This is not the deployed phone-login flow.
async function authorizeNative(challenge, signal) {
  const url = new URL(`${candidateIssuer}/authorize`);
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code',
    code_challenge_method: 'S256', code_challenge: challenge, state: 'synthetic-native-authorization' }).toString();
  const response = await provider.transport(url, { signal });
  const location = response.headers.get('location'); await response.body?.cancel();
  assert.equal(response.status, 302); assert.ok(location);
  const code = new URL(location).searchParams.get('code'); assert.ok(code); return code;
}

test('installed Expo PKCE, refresh and logout use the isolated immutable registration without touching consumer credentials', async () => {
  boundary.values.set('consumer-marker', 'synthetic-consumer-record');
  const summary = await adapter.signIn(); assert.equal(summary.present, true); assert.equal(provider.state.pkceVerified, 1);
  assert.deepEqual([...boundary.values], [['consumer-marker', 'synthetic-consumer-record']]);
  assert.equal((await adapter.refresh()).sessionBinding, summary.sessionBinding); assert.equal(provider.state.refreshes, 1);
  const result = await adapter.signOut(); assert.equal(result.summary.present, false); assert.equal(provider.state.revocations, 1); assert.equal(provider.state.logouts, 1);
  assert.equal(values.size, 0); assert.equal(boundary.values.size, 1);
});
test('a rebuild for a different API or registration clears the old isolated credential record', async () => {
  await adapter.signIn(); assert.ok(values.size > 0);
  const other = createRegistrationCredentialStore(storage, 'different-api-or-registration');
  assert.equal((await other.readStoredMobileSessionSummary()).present, false); assert.equal(values.size, 0);
  assert.equal(boundary.values.size, 1);
});
test('cancelled isolated login preserves the original secure session', async () => {
  const summary = await adapter.signIn(); provider.state.browser = 'cancel';
  await assert.rejects(adapter.signIn(), { code: 'USER_CANCELLED' }); assert.deepEqual(await adapter.readSummary(), summary);
});

test('native challenge login retains PKCE, isolated storage, refresh and browser-free logout', async () => {
  boundary.browser = async () => { assert.fail('native challenge flow opened a browser'); };
  const consumerBefore = [...boundary.values], pkceBefore = provider.state.pkceVerified;
  const logoutBefore = provider.state.logouts, revokeBefore = provider.state.revocations;
  const summary = await adapter.signInWithNativeChallenge(authorizeNative, new AbortController().signal);
  assert.equal(summary.present, true); assert.match(summary.sessionBinding, /^native-oidc-session:/u);
  assert.equal(provider.state.pkceVerified, pkceBefore + 1);
  assert.equal((await adapter.refresh()).sessionBinding, summary.sessionBinding);
  const result = await adapter.signOut();
  assert.equal(result.browserSessionEnded, null); assert.equal(result.summary.present, false);
  assert.equal(provider.state.revocations, revokeBefore + 1); assert.equal(provider.state.logouts, logoutBefore);
  assert.equal(values.size, 0); assert.deepEqual([...boundary.values], consumerBefore);
});

test('aborting native authorization before exchange keeps the prior identity and never redeems the code', async () => {
  const previous = await adapter.signIn(), consumerBefore = [...boundary.values];
  const controller = new AbortController(), exchangesBefore = provider.state.exchanges;
  await assert.rejects(adapter.signInWithNativeChallenge(async (challenge, signal) => {
    const code = await authorizeNative(challenge, signal); controller.abort(); return code;
  }, controller.signal), { code: 'USER_CANCELLED' });
  assert.deepEqual(await adapter.readSummary(), previous); assert.equal(provider.state.exchanges, exchangesBefore);
  assert.deepEqual([...boundary.values], consumerBefore);
});

test('aborting after native credentials are saved restores only the injected prior session and revokes the new grant', async () => {
  const previous = await adapter.signIn(), consumerBefore = [...boundary.values];
  const controller = new AbortController(), revocationsBefore = provider.state.revocations;
  onNextWrite = () => controller.abort();
  await assert.rejects(adapter.signInWithNativeChallenge(authorizeNative, controller.signal), { code: 'USER_CANCELLED' });
  assert.deepEqual(await adapter.readSummary(), previous); assert.equal(provider.state.revocations, revocationsBefore + 1);
  assert.deepEqual([...boundary.values], consumerBefore);
});
