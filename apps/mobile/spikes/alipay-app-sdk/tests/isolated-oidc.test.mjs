import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { boundary } from '../../../scripts/fixtures/oidc-native-boundary.mjs';
import { loadCandidateOidcAdapter } from '../../../scripts/fixtures/oidc-adapter-loader.mjs';
import { candidateIssuer, startOidcProtocolServer } from '../../../scripts/fixtures/oidc-protocol-server.mjs';
import { resolveMobileOidcConfiguration } from '../../../src/platform/auth/oidcContract.ts';
import { createRegistrationCredentialStore } from '../src/platform/registrationCredentialStore.ts';

const clientId = 'ido-alipay-spike', redirectUri = 'ido-alipay-spike://oauth/callback';
let provider, loaded, originalFetch, adapter;
const values = new Map();
const storage = { async getItemAsync(key) { return values.get(key) ?? null; }, async setItemAsync(key, value) { values.set(key, value); }, async deleteItemAsync(key) { values.delete(key); } };
before(async () => {
  provider = await startOidcProtocolServer({ clientId, redirectUri }); originalFetch = globalThis.fetch; globalThis.fetch = provider.transport;
  boundary.browser = provider.browser; loaded = await loadCandidateOidcAdapter(candidateIssuer);
  const configuration = { ...resolveMobileOidcConfiguration({ issuer: candidateIssuer }), clientId, redirectUri };
  adapter = loaded.createMobileOidcAdapter(configuration, { ...createRegistrationCredentialStore(storage, 'test-alipay-registration'), async isCredentialStoreAvailable() { return true; } });
  configuration.clientId = 'mutation-must-not-change-runtime'; configuration.redirectUri = 'fcztcx://oauth/callback';
});
after(async () => { globalThis.fetch = originalFetch; boundary.browser = null; boundary.values.clear(); values.clear(); loaded?.dispose(); await provider?.stop(); });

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
