import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createAccountDeletionJournal } from '../../server/storage/account-deletion-journal.ts';
import { createAccountDeletionWorker } from '../../server/orchestration/account-deletion-worker.ts';
import { replayAccountDeletions } from '../../server/orchestration/account-deletion-recovery.ts';
import { loadAccountDeletionRecovery } from '../../server/candidates/account-deletion-recovery-runtime.ts';
import { deletionJournalCheckpoint, DELETION_EXECUTOR_VERSION, DELETION_RECOVERY_FORMAT } from '../../server/context/account-deletion-recovery.ts';

const issuer = 'https://auth.synthetic.invalid/realms/consumer';
const scope = 'c'.repeat(64), fact = { completedAt: '2026-11-12T01:02:03.000Z', counts: { worksWithdrawn: 1 } };
const identity = () => ({ requestId: randomUUID(), userId: randomUUID(), identityIssuer: issuer, identitySubject: randomUUID() });
const intent = () => ({ ...identity(), format: DELETION_RECOVERY_FORMAT, scope, executorVersion: DELETION_EXECUTOR_VERSION, preparedAt: '2026-11-12T00:00:00.000Z' });
function filesystem() {
  assert.equal(process.platform, 'linux', 'Run in the reviewed networkless Linux fixture; Windows directory fsync is not equivalent.');
  const directory = '/test-journals/' + randomUUID(); mkdirSync(directory, { mode: 0o700 });
  const key = randomBytes(32), store = createAccountDeletionJournal({ directory, key, scope });
  store.initializeCoverage();
  return { directory, key, store, close() { rmSync(directory, { recursive: true }); } };
}
async function worker(options) {
  const events = []; let done;
  const completed = new Promise(resolve => { done = resolve; });
  const run = createAccountDeletionWorker({ issuer, claim: async () => ({ kind: 'none' }), erase: async () => ({}),
    defer: async () => {}, removeIdentity: async () => 'absent', intervalMs: 10_000, ...options,
    report(event) { events.push(event); if (event.code === 'ACCOUNT_DELETION_FAILED' || event.code === 'ACCOUNT_DELETION_COMPLETED') done(); } });
  run.start();
  await Promise.race([completed, new Promise((_, reject) => setTimeout(() => reject(Error('WORKER_TIMEOUT')), 1500).unref())]);
  await run.stop(); return { events, snapshot: run.snapshot() };
}
test('durable encrypted identity + exact completion survive reopening and immutable retries', async () => {
  const f = filesystem(); try {
    const who = identity(), first = await f.store.prepare(who);
    assert.deepEqual(await f.store.prepare(who), first);
    const raw = readFileSync(`${f.directory}/${who.requestId}.intent`);
    assert.equal(raw.includes(Buffer.from(who.identitySubject)), false);
    await f.store.complete(first, fact); await f.store.complete(first, fact);
    const reopened = createAccountDeletionJournal({ directory: f.directory, key: f.key, scope });
    assert.deepEqual(await reopened.entries(), [{ intent: first, completion: fact }]);
    await assert.rejects(f.store.prepare({ ...who, userId: randomUUID() }), /IDENTITY_CONFLICT/);
    await assert.rejects(f.store.complete(first, { ...fact, counts: {} }), /COMPLETION_CONFLICT/);
  } finally { f.close(); }
});
test('tampering, wrong key, wrong scope and orphaned completion fail closed', async () => {
  const f = filesystem(); try {
    const first = await f.store.prepare(identity()); await f.store.complete(first, fact);
    await assert.rejects(createAccountDeletionJournal({ directory: f.directory, key: randomBytes(32), scope }).entries(), /READ_FAILED/);
    await assert.rejects(createAccountDeletionJournal({ directory: f.directory, key: f.key, scope: 'd'.repeat(64) }).entries(), /READ_FAILED/);
    const path = `${f.directory}/${first.requestId}.intent`, original = readFileSync(path);
    chmodSync(path, 0o600); const bad = Buffer.from(original); bad[bad.length - 1] ^= 1; writeFileSync(path, bad); chmodSync(path, 0o400);
    await assert.rejects(f.store.entries(), /READ_FAILED/);
    rmSync(path); await assert.rejects(f.store.entries(), /INTENT_MISSING/);
  } finally { f.close(); }
});
test('symlinked directories and shared records are rejected', async () => {
  const f = filesystem(); try {
    const link = f.directory + '-link'; symlinkSync(f.directory, link);
    try { assert.throws(() => createAccountDeletionJournal({ directory: link, key: f.key, scope }), /DIRECTORY_UNSAFE/); }
    finally { rmSync(link); }
    const first = await f.store.prepare(identity()); const path = `${f.directory}/${first.requestId}.intent`;
    chmodSync(path, 0o444); await assert.rejects(f.store.entries(), /READ_FAILED/);
  } finally { f.close(); }
});
test('complete record cannot be swapped between requests', async () => {
  const f = filesystem(); try {
    const a = await f.store.prepare(identity()), b = await f.store.prepare(identity()); await f.store.complete(a, fact);
    renameSync(`${f.directory}/${a.requestId}.completed`, `${f.directory}/${b.requestId}.completed`);
    await assert.rejects(f.store.entries(), /READ_FAILED/);
  } finally { f.close(); }
});
test('journal refusal happens before identity and business deletion', async () => {
  const who = identity(); let identityCalls = 0, erasures = 0;
  const run = await worker({ claim: async () => ({ kind: 'execute', ...who }),
    recovery: { journal: { pendingEntries: async () => [], prepare: async () => { throw Error('JOURNAL_DOWN'); } }, inspectCompletion: async () => null },
    removeIdentity: async () => { identityCalls++; return 'removed'; }, erase: async () => { erasures++; return {}; } });
  assert.equal(identityCalls, 0); assert.equal(erasures, 0); assert.equal(run.snapshot.lastResult, 'failed');
});
test('crash after DB commit leaves durable intent and next pass repairs original completion time', async () => {
  const f = filesystem(); try {
    const who = identity(); let committed = false;
    await worker({ claim: async () => ({ kind: 'execute', ...who }), maxPerPass: 1,
      erase: async () => { committed = true; return fact.counts; },
      recovery: { journal: { ...f.store, complete: async () => { throw Error('CRASH_AFTER_DB_COMMIT'); } }, inspectCompletion: async () => committed ? fact : null } });
    assert.equal((await f.store.entries())[0].completion, null);
    let claimed = false;
    const repaired = createAccountDeletionWorker({ issuer, claim: async () => { claimed = true; return { kind: 'none' }; },
      erase: async () => { throw Error('MUST_NOT_REPEAT'); }, defer: async () => {}, removeIdentity: async () => { throw Error('MUST_NOT_REPEAT'); },
      report: () => {}, recovery: { journal: f.store, inspectCompletion: async () => fact }, intervalMs: 10_000 });
    repaired.start(); for (let n = 0; n < 30 && !claimed; n++) await new Promise(resolve => setTimeout(resolve, 2));
    await repaired.stop(); assert.equal(claimed, true); assert.deepEqual((await f.store.entries())[0].completion, fact);
  } finally { f.close(); }
});
test('pending journal conflict stops new claims and identity changes', async () => {
  const prepared = intent(); let claimed = false;
  const run = await worker({ claim: async () => { claimed = true; return { kind: 'none' }; },
    recovery: { journal: { pendingEntries: async () => [{ intent: prepared, completion: null }] }, inspectCompletion: async () => { throw Error('DELETION_JOURNAL_DATABASE_CONFLICT'); } } });
  assert.equal(claimed, false); assert.equal(run.events[0].reason, 'DELETION_JOURNAL_DATABASE_CONFLICT');
});
function replayOptions(entries) {
  const calls = [];
  const coverage = { format: 'ido-deletion-coverage-v1', id: randomUUID(), scope, establishedAt: '2026-11-11T00:00:00.000Z' };
  const backup = { coverageId: coverage.id, scope, snapshotStartedAt: '2026-11-12T00:00:00.000Z', appSha256: 'a'.repeat(64), identitySha256: 'b'.repeat(64) };
  return { calls, options: { entries, scope, issuer, coverage, backup, checkpoint: deletionJournalCheckpoint(coverage, entries.filter(entry => entry.intent.scope === scope && entry.intent.identityIssuer === issuer)), assertIsolation: async () => { calls.push('guard'); },
    prepare: async () => 'execute', removeIdentity: async () => { calls.push('identity'); return 'removed'; },
    erase: async () => { calls.push('erase'); }, verify: async () => { calls.push('verify'); } } };
}
test('replay validates full batch before changing anything and rejects duplicate/foreign identity', async () => {
  const good = intent();
  for (const bad of [{ ...intent(), scope: 'a'.repeat(64) }, { ...intent(), identityIssuer: 'https://other.invalid' }, { ...intent(), requestId: good.requestId }]) {
    const r = replayOptions([{ intent: good, completion: fact }, { intent: bad, completion: null }]);
    await assert.rejects(replayAccountDeletions(r.options)); assert.deepEqual(r.calls, ['guard']);
  }
});
test('pending intents replay too; already-erased app accounts still require identity removal', async () => {
  const r = replayOptions([{ intent: intent(), completion: null }, { intent: intent(), completion: fact }]);
  let count = 0; r.options.prepare = async () => ++count === 1 ? 'execute' : 'completed';
  const result = await replayAccountDeletions(r.options);
  assert.equal(r.calls.filter(x => x === 'identity').length, 2); assert.equal(r.calls.filter(x => x === 'erase').length, 1);
  assert.deepEqual(result, { replayed: 2, admissionOpened: false, automaticDatabaseRollback: false });
});
test('isolation drift, business conflicts, unconfirmed identity and failed verification cannot open admission', async () => {
  for (const failure of ['assertIsolation', 'prepare', 'removeIdentity', 'verify']) {
    const r = replayOptions([{ intent: intent(), completion: fact }]); r.options[failure] = async () => { throw Error('STOP'); };
    await assert.rejects(replayAccountDeletions(r.options), /STOP/);
    if (failure === 'assertIsolation' || failure === 'prepare' || failure === 'removeIdentity') assert.equal(r.calls.includes('erase'), false);
  }
});

test('journal never silently accepts missing baseline or adopts old unbound records', async () => {
  const directory = '/test-journals/' + randomUUID(); mkdirSync(directory, { mode: 0o700 });
  try {
    const store = createAccountDeletionJournal({ directory, key: randomBytes(32), scope });
    await assert.rejects(store.prepare(identity()), /BASELINE_REQUIRED/);
    await assert.rejects(store.pendingEntries(), /BASELINE_REQUIRED/);
    writeFileSync(directory + '/orphan', 'x', { mode: 0o400 });
    assert.throws(() => store.initializeCoverage(), /REQUIRES_EMPTY_JOURNAL/);
    rmSync(directory + '/orphan'); const original = store.initializeCoverage();
    assert.deepEqual(store.initializeCoverage(), original);
    assert.deepEqual(await store.pendingEntries(), []);
  } finally { rmSync(directory, { recursive: true }); }
});
test('even an empty journal refuses old, unbound, foreign or malformed-metadata backups', async () => {
  for (const change of [b => ({ ...b, snapshotStartedAt: '2026-11-10T00:00:00.000Z' }), b => ({ ...b, coverageId: randomUUID() }),
    b => ({ ...b, scope: 'd'.repeat(64) }), b => ({ ...b, appSha256: '' }), () => null]) {
    const r = replayOptions([]); r.options.backup = change(r.options.backup);
    await assert.rejects(replayAccountDeletions(r.options), /OUTSIDE_COVERAGE/); assert.deepEqual(r.calls, ['guard']);
  }
});
test('pending cache repairs external additions and excludes confirmed completions', async () => {
  const f = filesystem(); try {
    assert.deepEqual(await f.store.pendingEntries(), []);
    const other = createAccountDeletionJournal({ directory: f.directory, key: f.key, scope });
    const prepared = await other.prepare(identity());
    assert.equal((await f.store.pendingEntries()).length, 1);
    await other.complete(prepared, fact);
    assert.deepEqual(await f.store.pendingEntries(), []);
  } finally { f.close(); }
});
test('foreign issuer is refused before writing an irreversible journal decision', async () => {
  let prepared = false;
  const run = await worker({ claim: async () => ({ kind: 'execute', ...identity(), identityIssuer: 'https://other.invalid' }),
    recovery: { journal: { pendingEntries: async () => [], prepare: async () => { prepared = true; } } } });
  assert.equal(prepared, false); assert.equal(run.events[0].reason, 'ACCOUNT_DELETION_IDENTITY_ISSUER_MISMATCH');
});

test('latest independently held checkpoint refuses a truncated or stale journal including empty candidates', async () => {
  const r = replayOptions([{ intent: intent(), completion: fact }]);
  r.options.entries = [];
  await assert.rejects(replayAccountDeletions(r.options), /CHECKPOINT_MISMATCH/); assert.deepEqual(r.calls, ['guard']);
  const s = replayOptions([{ intent: intent(), completion: fact }]);
  s.options.entries = [{ ...s.options.entries[0], completion: null }];
  await assert.rejects(replayAccountDeletions(s.options), /CHECKPOINT_MISMATCH/); assert.deepEqual(s.calls, ['guard']);
});
test('runtime requires complete safe credentials and an initialized baseline without logging key material', () => {
  const f = filesystem(), keyPath = f.directory + '-key', fakeDb = {};
  const env = { ACCOUNT_DELETION_RECOVERY_REQUIRED: 'true', ACCOUNT_DELETION_JOURNAL_DIRECTORY: f.directory,
    ACCOUNT_DELETION_JOURNAL_KEY_PATH: keyPath, ACCOUNT_DELETION_JOURNAL_SCOPE: scope };
  try {
    assert.equal(loadAccountDeletionRecovery({}, fakeDb), undefined);
    assert.throws(() => loadAccountDeletionRecovery({ ACCOUNT_DELETION_RECOVERY_REQUIRED: 'true' }, fakeDb), /CONFIGURATION_INVALID/);
    assert.throws(() => loadAccountDeletionRecovery({ ACCOUNT_DELETION_RECOVERY_REQUIRED: 'yes' }, fakeDb), /CONFIGURATION_INVALID/);
    writeFileSync(keyPath, f.key.toString('base64'), { mode: 0o400 });
    assert.deepEqual(loadAccountDeletionRecovery(env, fakeDb).journal.coverage(), f.store.coverage());
    chmodSync(keyPath, 0o444); assert.throws(() => loadAccountDeletionRecovery(env, fakeDb), /KEY_INVALID/);
    chmodSync(keyPath, 0o400); rmSync(f.directory + '/baseline.coverage');
    assert.throws(() => loadAccountDeletionRecovery(env, fakeDb), /BASELINE_REQUIRED/);
  } finally { rmSync(keyPath, { force: true }); f.close(); }
});

for (const stage of ['intent', 'completed']) test(`authenticated ${stage} publish crash is repaired without accepting external hardlinks`, async () => {
  const f = filesystem(); try {
    const first = await f.store.prepare(identity()); if (stage === 'completed') await f.store.complete(first, fact);
    const target = `${f.directory}/${first.requestId}.${stage}`, pending = `${f.directory}/.pending-${randomUUID()}`;
    linkSync(target, pending); assert.equal(lstatSync(target).nlink, 2);
    const reopened = createAccountDeletionJournal({ directory: f.directory, key: f.key, scope });
    assert.equal((await reopened.entries()).length, 1); assert.equal(lstatSync(target).nlink, 1);
    assert.equal(readdirSync(f.directory).includes(pending.split('/').at(-1)), false);
    const external = f.directory + '-external'; linkSync(target, external);
    try { await assert.rejects(reopened.entries(), /READ_FAILED/); assert.equal(lstatSync(target).nlink, 2); }
    finally { rmSync(external); }
    linkSync(target, pending); chmodSync(target, 0o600);
    const bad = readFileSync(target); bad[bad.length - 1] ^= 1; writeFileSync(target, bad); chmodSync(target, 0o400);
    await assert.rejects(reopened.entries(), /READ_FAILED/); assert.equal(lstatSync(pending).nlink, 2, 'Do not clean an unauthenticated candidate');
  } finally { f.close(); }
});
