import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAlipayServerConfiguration } from '../../server/candidates/alipay-server-configuration.ts';

const app = generateKeyPairSync('rsa', { modulusLength: 2048 });
const platform = generateKeyPairSync('rsa', { modulusLength: 2048 });
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'ido-alipay-config-'));
  const files = ['app.txt', 'platform.pem', 'app-public.txt', 'config.json'].map(name => join(directory, name));
  writeFileSync(files[0], app.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'));
  writeFileSync(files[1], platform.publicKey.export({ type: 'spki', format: 'pem' }));
  writeFileSync(files[2], app.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'));
  const config = { appId: '2021000000000001', sellerId: '2088000000000001', keyMode: 'public_key',
    notifyUrl: 'https://candidate.example.test/api/payments/provider-events/alipay', signerSocketPath: '/run/ido-payment-socket/signer.sock', alipayPublicKeyPath: files[1], registeredAppPublicKeyPath: files[2] };
  const write = input => writeFileSync(files[3], JSON.stringify(input)); write(config);
  return { files, config, write, environment: { ALIPAY_SERVER_CONFIG_PATH: files[3] },
    close() { for (const file of files) unlinkSync(file); rmdirSync(directory); } };
}
test('absent configuration is disabled; an explicit empty or nonexistent path cannot silently disable', () => {
  assert.equal(loadAlipayServerConfiguration({}), null);
  for (const path of ['', '/nonexistent-alipay-config']) assert.throws(() => loadAlipayServerConfiguration({ ALIPAY_SERVER_CONFIG_PATH: path }), { code: 'ALIPAY_SERVER_CONFIGURATION_INVALID' });
});
test('API loads only public configuration and never private-key material', () => {
  const f = fixture(); try {
    const loaded = loadAlipayServerConfiguration(f.environment), options = loaded.options();
    assert.equal(options.appPrivateKeyPem, undefined); assert.equal(typeof options.signingProvider.sign, 'function');
    assert.equal(options.appId, f.config.appId); assert.equal(options.sellerId, f.config.sellerId);
    assert.equal(loaded.preflight.status, 'public-configuration-validated'); assert.equal(loaded.preflight.privateKeyLoadedByApi, false); assert.equal(loaded.preflight.merchantBindingVerified, false);
    assert.doesNotMatch(JSON.stringify(loaded), /BEGIN|MII|app\.txt|config\.json/);
    options.appId = '2021000000000002'; assert.equal(loaded.options().appId, f.config.appId);
  } finally { f.close(); }
});
test('missing callback, mismatched public key, inline keys and authority flags reject without source disclosure', () => {
  const f = fixture(); try {
    for (const value of [{ ...f.config, notifyUrl: null }, { ...f.config, registeredAppPublicKeyPath: f.files[1] },
      { ...f.config, appPrivateKey: 'SYNTHETIC_SECRET' }, { ...f.config, merchantBindingVerified: true }, { ...f.config, keyMode: 'certificate' }]) {
      f.write(value);
      assert.throws(() => loadAlipayServerConfiguration(f.environment), error => {
        assert.equal(error.code, 'ALIPAY_SERVER_CONFIGURATION_INVALID'); assert.equal(error.cause, undefined);
        assert.doesNotMatch(error.stack, /SYNTHETIC_SECRET|app\.txt|platform\.pem/); return true;
      });
    }
  } finally { f.close(); }
});
test('Alipay activation rejects a concurrently configured legacy Stripe refund worker', () => {
  const f = fixture(); try {
    for (const field of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']) assert.throws(() => loadAlipayServerConfiguration({ ...f.environment, [field]: 'SYNTHETIC_SECRET' }), { code: 'ALIPAY_SERVER_CONFIGURATION_INVALID' });
  } finally { f.close(); }
});
