import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { controlJournal } from './journal-control.mjs';
import { loadAccountDeletionRecovery } from '/app/server/candidates/account-deletion-recovery-runtime.ts';

const env = JSON.parse(readFileSync(0, 'utf8'));
const directory = env.ACCOUNT_DELETION_JOURNAL_DIRECTORY, keyPath = env.ACCOUNT_DELETION_JOURNAL_KEY_PATH;
assert.equal(directory, '/var/lib/ido-account-deletion/journal');
assert.equal(keyPath, '/run/ido-account-deletion/key');
const noDatabase = new Proxy({}, { get() { throw Error('Unexpected database access'); } });
const syntheticKey = randomBytes(32).toString('base64');
function reset() {
  rmSync(directory, { force: true, recursive: true }); rmSync(keyPath, { force: true });
  mkdirSync(directory, { mode: 0o700 }); writeFileSync(keyPath, syntheticKey, { mode: 0o400 });
}
await test('derived required config rejects absent key without creating it', async () => {
  mkdirSync(directory, { mode: 0o700 });
  await assert.rejects(controlJournal('--check', env));
  await assert.rejects(controlJournal('--initialize-baseline', env));
  assert.equal(existsSync(keyPath), false); assert.deepEqual(readdirSync(directory), []);
});
await test('required loader rejects missing partial configuration and helper rejects weakened required flag', async () => {
  reset();
  assert.throws(() => loadAccountDeletionRecovery({ ACCOUNT_DELETION_RECOVERY_REQUIRED: 'true' }, noDatabase));
  for (const name of Object.keys(env).filter(name => name.startsWith('ACCOUNT_DELETION_'))) {
    const missing = { ...env }; delete missing[name];
    await assert.rejects(controlJournal('--check', missing), /BINDING_MISMATCH/);
  }
  await assert.rejects(controlJournal('--check', { ...env, ACCOUNT_DELETION_RECOVERY_REQUIRED: 'false' }), /BINDING_MISMATCH/);
});
await test('normal real runtime loader refuses missing baseline and cannot initialize', async () => {
  reset();
  assert.throws(() => loadAccountDeletionRecovery(env, noDatabase), /BASELINE_REQUIRED/);
  await assert.rejects(controlJournal('--check', env), /BASELINE_REQUIRED/);
  await assert.rejects(controlJournal(undefined, env), /EXPLICIT_MODE_REQUIRED/);
  assert.deepEqual(readdirSync(directory), []);
});
await test('explicit initialization then actual loader authenticate same baseline without a database', async () => {
  reset();
  const initialized = await controlJournal('--initialize-baseline', env);
  assert.equal(initialized.initialized, true);
  assert.equal(initialized.writerQuiescenceVerified, false);
  assert.equal(initialized.baselineBackupVerified, false);
  assert.equal(initialized.deploymentReady, false);
  assert.equal(JSON.stringify(initialized).includes(syntheticKey), false);
  assert.equal(JSON.stringify(initialized).includes(Buffer.from(syntheticKey, 'base64').toString('hex')), false);
  const verified = await controlJournal('--check', env);
  assert.deepEqual(verified.coverage, initialized.coverage);
  assert.deepEqual(loadAccountDeletionRecovery(env, noDatabase).journal.coverage(), initialized.coverage);
  const again = await controlJournal('--initialize-baseline', env);
  assert.equal(again.initialized, false); assert.deepEqual(again.coverage, initialized.coverage);
  console.log('actual-derived-runtime-journal-verified');
});
await test('wrong scope refuses both checking and initialization without replacing baseline', async () => {
  const before = readFileSync(directory + '/baseline.coverage');
  for (const mode of ['--check', '--initialize-baseline'])
    await assert.rejects(controlJournal(mode, { ...env, ACCOUNT_DELETION_JOURNAL_SCOPE: '0'.repeat(64) }), /BINDING_MISMATCH/);
  assert.deepEqual(readFileSync(directory + '/baseline.coverage'), before);
});
await test('nonempty journal cannot receive a new coverage floor', async () => {
  reset(); writeFileSync(directory + '/orphan.intent', 'synthetic', { mode: 0o400 });
  await assert.rejects(controlJournal('--initialize-baseline', env), /BASELINE_REQUIRES_EMPTY_JOURNAL/);
  assert.equal(existsSync(directory + '/baseline.coverage'), false);
});
await test('bad key permissions and malformed key are rejected without initialization', async () => {
  reset(); chmodSync(keyPath, 0o600);
  await assert.rejects(controlJournal('--initialize-baseline', env), /KEY_INVALID/);
  writeFileSync(keyPath, syntheticKey + '\n'); chmodSync(keyPath, 0o400);
  await assert.rejects(controlJournal('--initialize-baseline', env), /KEY_INVALID/);
  assert.deepEqual(readdirSync(directory), []);
});
await test('rotated key cannot silently reset the existing authenticated baseline', async () => {
  reset(); await controlJournal('--initialize-baseline', env);
  const before = readFileSync(directory + '/baseline.coverage');
  chmodSync(keyPath, 0o600); writeFileSync(keyPath, randomBytes(32).toString('base64')); chmodSync(keyPath, 0o400);
  await assert.rejects(controlJournal('--initialize-baseline', env), /JOURNAL_READ_FAILED/);
  assert.deepEqual(readFileSync(directory + '/baseline.coverage'), before);
});
