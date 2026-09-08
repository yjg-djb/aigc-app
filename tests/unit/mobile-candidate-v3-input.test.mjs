import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startCandidateV3, candidateV3CleanupAfterFailure, candidateV3RecoverCreates } from '../../scripts/mobile-candidate-v3-runtime.mjs';

test('v3 rejects invalid extensions before Docker or resource creation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ido-a4-input-'));
  const path = join(directory, 'image.json');
  await writeFile(path, JSON.stringify({ status: 'built-contract-tested', sourceCommit: 'a'.repeat(40), imageId: 'sha256:' + 'b'.repeat(64),
    archiveSha256: 'c'.repeat(64), manifestSha256: 'd'.repeat(64), buildInputSha256: 'e'.repeat(64), schema: '0093_ai_generation_job_state_authority' }));
  const base = { imageReport: path, docker: 'must-never-run-docker-in-input-test' };
  try {
    for (const apiEnvironment of [{ DATABASE_URL: 'postgresql://foreign' }, { CANDIDATE_ADMIN_PASSWORD: 'a'.repeat(64) },
      { CANDIDATE_ENTRY: 'private-operations' }, { CANDIDATE_DATABASE_NAME: 'foreign' }, { CANDIDATE_SCOPE: 'contains whitespace' }]) {
      await assert.rejects(startCandidateV3({ ...base, apiEnvironment }), { message: 'A4_API_EXTENSION_INVALID' });
    }
    await assert.rejects(startCandidateV3({ ...base, apiEntry: '/arbitrary/module.mjs' }), { message: 'A4_ENTRY_INVALID' });
    await assert.rejects(startCandidateV3({ ...base, apiEntry: 'private-operations', seedFixture: { path: 'not-read', sha256: 'f'.repeat(64) } }), { message: 'A4_SEED_FIXTURE_PIN_INVALID' });
    await writeFile(path, '{}');
    await assert.rejects(startCandidateV3(base), { message: 'A4_IMAGE_CONTRACT_INVALID' });
  } finally {
    await unlink(path); await rmdir(directory);
  }
});

for (const code of ['ENOSPC', 'EACCES']) test(`post-create ${code} cannot skip cleanup`, async () => {
  const diskFailure = Object.assign(Error(code), { code });
  const writeFile = async () => { throw diskFailure; };
  let created = false, removed = false, writes = 0;
  const save = async () => { writes++; await writeFile(); };
  await assert.rejects(async () => {
    try { created = true; await save(); }
    catch (cause) { await candidateV3CleanupAfterFailure(cause, save, async () => { assert.equal(created, true); removed = true; }); }
  }, error => error === diskFailure);
  assert.equal(writes, 2); assert.equal(removed, true);
});

test('cleanup failure takes precedence over evidence persistence failure', async () => {
  const cause = Error('ORIGINAL_START_FAILURE');
  await assert.rejects(candidateV3CleanupAfterFailure(cause, async () => { throw Error('EACCES'); }, async () => { throw Error('OWNERSHIP_REJECTED'); }),
    error => error.message === 'A4_START_FAILED_CLEANUP_REQUIRES_OWNERSHIP_REVIEW' && error.cause === cause && error.evidencePersistenceFailed === true);
});

test('lost create reply is recovered only through exact-name discovery and ownership admission', async () => {
  const creates = [{ kind: 'container', role: 'api', name: 'ido-a4-exact-api', resolved: false }];
  const owned = { id: 'a'.repeat(64), name: creates[0].name, owner: 'expected' };
  let adopted = false;
  assert.deepEqual(await candidateV3RecoverCreates(creates, async (kind, name) => {
    assert.equal(kind, 'container'); assert.equal(name, owned.name); return owned;
  }, async (kind, role, item) => { assert.equal(role, 'api'); assert.equal(item.owner, 'expected'); adopted = true; }), []);
  assert.equal(adopted, true); assert.equal(creates[0].recovered, true);
  const pending = [{ ...creates[0], resolved: false }];
  assert.deepEqual(await candidateV3RecoverCreates(pending, async () => { throw Error('INSPECT_UNAVAILABLE'); }, async () => assert.fail()), [owned.name]);
  assert.equal(pending[0].resolved, false);
  await assert.rejects(candidateV3RecoverCreates(pending, async () => ({ owner: 'foreign' }), async (kind, role, item) => {
    if (item.owner !== 'expected') throw Error('FOREIGN_RESOURCE');
  }), { message: 'FOREIGN_RESOURCE' });
});
