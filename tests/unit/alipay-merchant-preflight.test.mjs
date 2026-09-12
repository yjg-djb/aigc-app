import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAlipayMerchantMaterial } from '../../server/candidates/alipay-merchant-preflight.ts';

const app = generateKeyPairSync('rsa', { modulusLength: 2048 });
const platform = generateKeyPairSync('rsa', { modulusLength: 2048 });
const config = { appId: '2021000000000001', sellerId: '2088000000000001', keyMode: 'public_key',
  notifyUrl: 'https://payments.example.test/app-api/api/payments/provider-events/alipay' };
const materials = { appPrivateKey: app.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  alipayPublicKey: platform.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  registeredAppPublicKey: app.publicKey.export({ type: 'spki', format: 'pem' }).toString() };
const check = (input = {}, keys = {}) => checkAlipayMerchantMaterial({ ...config, ...input }, { ...materials, ...keys });
const item = (result, name) => result.checks.find(check => check.name === name);
const cli = fileURLToPath(new URL('../../scripts/verify-alipay-merchant-material.mjs', import.meta.url));

test('matching RSA2 keys pass existing runtime validators but do not assert registration, reachability or authorization', () => {
  const result = check();
  assert.equal(result.status, 'passed');
  assert.equal(item(result, 'runtime-option-compatibility').status, 'passed');
  for (const field of ['remoteRegistrationVerified', 'merchantBindingVerified', 'platformKeyOriginVerified', 'callbackReachableVerified', 'paymentAuthorized', 'productionEligible']) {
    assert.equal(result[field], false);
  }
  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /BEGIN|MII/);
  assert.equal(result.publicKeyFingerprints.derivedAppSpkiSha256, result.publicKeyFingerprints.suppliedAppSpkiSha256);
  assert.notEqual(result.publicKeyFingerprints.derivedAppSpkiSha256, result.publicKeyFingerprints.alipaySpkiSha256);
});

test('PEM PKCS1 and bare Base64 PKCS8/SPKI are accepted without storing normalized secrets', () => {
  for (const format of ['pem', 'der']) {
    const encode = value => Buffer.isBuffer(value) ? value.toString('base64') : value;
    const result = check({}, { appPrivateKey: encode(app.privateKey.export({ type: format === 'pem' ? 'pkcs1' : 'pkcs8', format })),
      alipayPublicKey: encode(platform.publicKey.export({ type: format === 'pem' ? 'pkcs1' : 'spki', format })),
      registeredAppPublicKey: '\uFEFF' + encode(app.publicKey.export({ type: 'spki', format })) + '\r\n' });
    assert.equal(result.status, 'passed');
  }
});

test('wrong uploaded app public key and swapped platform public key block readiness', () => {
  assert.equal(item(check({}, { registeredAppPublicKey: materials.alipayPublicKey }), 'registered-app-key-match').status, 'blocked');
  assert.equal(item(check({}, { alipayPublicKey: materials.registeredAppPublicKey }), 'key-role-separation').status, 'blocked');
  assert.equal(check({}, { registeredAppPublicKey: null }).status, 'blocked');
});

test('private PEM/DER in a public slot is rejected, even if OpenSSL can derive its public component', () => {
  for (const value of [materials.appPrivateKey, app.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    app.privateKey.export({ type: 'pkcs1', format: 'der' }).toString('base64'),
    materials.appPrivateKey.replaceAll('PRIVATE KEY', 'PUBLIC KEY'),
    Buffer.concat([app.publicKey.export({ type: 'spki', format: 'der' }), Buffer.from('extra-secret')]).toString('base64')]) {
    assert.equal(item(check({}, { registeredAppPublicKey: value }), 'registered-app-public-key').code, 'KEY_MATERIAL_INVALID');
  }
});

test('unsupported key sizes, EC, encrypted PEM, malformed Base64 and concatenated keys fail closed', () => {
  const small = generateKeyPairSync('rsa', { modulusLength: 1024 });
  const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  for (const value of [small.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    ec.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    app.privateKey.export({ format: 'pem', type: 'pkcs8', cipher: 'aes-256-cbc', passphrase: 'fixture-only' }).toString(),
    'not-a-key!', materials.appPrivateKey.repeat(2), 'a'.repeat(16385)]) {
    assert.equal(item(check({}, { appPrivateKey: value }), 'app-private-key').code, 'KEY_MATERIAL_INVALID');
  }
});

test('incomplete or wrong merchant and callback values cannot pass readiness', () => {
  for (const input of [{ appId: null }, { sellerId: 'wrong-secret-marker' }, { keyMode: 'certificate' },
    { notifyUrl: null }, { notifyUrl: 'http://merchant.example.test/api/payments/provider-events/alipay' },
    { notifyUrl: 'https://merchant.example.test/wrong-route' },
    { notifyUrl: config.notifyUrl + '?secret=never-echo' }, { notifyUrl: 'https://secret@merchant.example.test/api/payments/provider-events/alipay' }]) {
    const result = check(input);
    assert.equal(result.status, 'blocked');
    assert.doesNotMatch(JSON.stringify(result), /wrong-secret-marker|never-echo|secret@/);
  }
});

function runFixture(callback) {
  const directory = mkdtempSync(join(tmpdir(), 'ido-alipay-material-'));
  const paths = { appPrivateKeyPath: join(directory, 'app-private.pem'), alipayPublicKeyPath: join(directory, 'alipay-public.pem'),
    registeredAppPublicKeyPath: join(directory, 'registered-app-public.pem') };
  const inputFile = join(directory, 'input.json');
  for (const [name, value] of Object.entries(materials)) writeFileSync(paths[`${name}Path`], value, { mode: 0o600 });
  const input = { ...config, ...paths };
  const run = (value = input) => {
    writeFileSync(inputFile, typeof value === 'string' ? value : JSON.stringify(value));
    return spawnSync(process.execPath, [cli, inputFile], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  };
  try { callback({ directory, paths, input, inputFile, run }); }
  finally {
    for (const file of [...Object.values(paths), inputFile]) unlinkSync(file);
    rmdirSync(directory);
  }
}

test('real CLI reports fingerprints only and leaves input bytes unchanged', () => runFixture(({ paths, run }) => {
  const before = readFileSync(paths.appPrivateKeyPath);
  const result = run();
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, 'passed');
  assert.equal(result.stderr, '');
  assert.doesNotMatch(result.stdout, /BEGIN|MII|app-private\.pem|registered-app-public\.pem/);
  assert.deepEqual(readFileSync(paths.appPrivateKeyPath), before);
}));

test('CLI missing, oversized and invalid UTF8 key files return redacted blocking diagnostics', () => runFixture(({ paths, input, run, directory }) => {
  let result = run({ ...input, appPrivateKeyPath: join(directory, 'missing-private-secret-marker') });
  assert.equal(result.status, 2);
  assert.doesNotMatch(result.stdout + result.stderr, /missing-private-secret-marker/);
  for (const bytes of [Buffer.alloc(16385, 'x'), Buffer.from([0xff, 0xfe, 0xff])]) {
    writeFileSync(paths.appPrivateKeyPath, bytes);
    result = run();
    assert.equal(result.status, 2);
    assert.equal(JSON.parse(result.stdout).keyReads[0].code, 'LOCAL_KEY_FILE_UNREADABLE_OR_UNSAFE');
  }
}));

test('CLI rejects inline secrets, extra authority flags and malformed JSON without parser leakage', () => runFixture(({ input, run }) => {
  for (const value of [{ ...input, appPrivateKey: 'DO_NOT_LOG_SECRET' }, { ...input, paymentAuthorized: true },
    '{"broken":"DO_NOT_LOG_SECRET"', 'x'.repeat(65537)]) {
    const result = run(value);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(JSON.parse(result.stderr).code, 'ALIPAY_MERCHANT_MATERIAL_INPUT_REJECTED');
    assert.doesNotMatch(result.stderr, /DO_NOT_LOG_SECRET|input\.json/);
  }
}));

test('CLI rejects key files inside a repository, including an enclosing checkout with a .git file', () => runFixture(({ input, run, directory }) => {
  assert.equal(run({ ...input, appPrivateKeyPath: cli }).status, 2);
  const git = join(directory, '.git');
  writeFileSync(git, 'gitdir: /synthetic/worktree');
  try { assert.equal(run().status, 2); } finally { unlinkSync(git); }
  mkdirSync(git);
  try { assert.equal(run().status, 2); } finally { rmdirSync(git); }
}));
