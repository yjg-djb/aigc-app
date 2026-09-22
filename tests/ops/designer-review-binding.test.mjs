import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { spawnSync } from 'node:child_process';
import { deriveLauncher, deriveReviewedLauncher } from '../../ops/designer-orders/prepare-launcher.mjs';
import { designerReview, designerAcceptanceId, validateDesignerReviewTransition, rebindDesignerLauncher, deriveDesignerReviewProbe } from '../../ops/designer-orders/review-binding.mjs';

const read = name => readFileSync(new URL('../../ops/designer-orders/' + name, import.meta.url)).toString().replaceAll('\r\n', '\n');
const source = read('startup-0123.mjs'), binding = read('bind-resources.mjs');
const before = () => ({ scopeHash: designerReview.scopeHash, acceptanceId: designerAcceptanceId,
  maxCalls: 18, otherCount: 13, unresolved: 2, used: 13, newState: null, newAllowed: false, newFresh: false,
  historySha256: 'a'.repeat(64), budgetsSha256: 'b'.repeat(64) });
const after = () => ({ ...before(), used: 14, newState: 'completed', newAllowed: true, newFresh: true });

test('new candidate executes the new probe binding while original derivation stays unchanged', () => {
  const original = deriveLauncher(source, binding), current = deriveReviewedLauncher(source, binding);
  assert.equal(current['designer-bind-resources.mjs'], original['designer-bind-resources.mjs']);
  assert.equal(current['api-start.mjs'].replaceAll(designerReview.probeId, designerReview.previousProbeId), original['api-start.mjs']);
  const start = current['api-start.mjs'].indexOf('export function serverReviewBinding');
  const end = current['api-start.mjs'].indexOf('export function parseApiFrame');
  const execute = current['api-start.mjs'].slice(start, end).replace('export function', 'function') + '\nserverReviewBinding("LTAIlocalfixture123")';
  const actual = runInNewContext(execute, { createHash, fail: () => Error('INVALID') });
  assert.equal(actual.probeId, designerReview.probeId);
  assert.equal(actual.acceptanceId, createHash('sha256').update(JSON.stringify({ scopeHash: actual.scopeHash, probeId: designerReview.probeId })).digest('hex'));
});
test('old parent, duplicate probe and already rebound launcher are rejected', () => {
  assert.throws(() => deriveReviewedLauncher(source + '\n', binding));
  assert.throws(() => rebindDesignerLauncher(source));
  const current = deriveReviewedLauncher(source, binding)['api-start.mjs'];
  assert.throws(() => rebindDesignerLauncher(current));
  assert.throws(() => rebindDesignerLauncher(deriveLauncher(source, binding)['api-start.mjs'] + `const probeId = "${designerReview.previousProbeId}";`));
});
test('one review preserves all 13 prior records and both unresolved records', () => {
  assert.equal(validateDesignerReviewTransition(before(), after()), true);
});
test('paid probe source and candidate share the fixed identity without executing requests', () => {
  const parent = readFileSync(new URL('../../ops/mobile-candidate/renew-session-review.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const probe = deriveDesignerReviewProbe(parent);
  assert.equal(probe, read('renew-review.mjs'));
  assert.ok(probe.includes(`const probeId = '${designerReview.probeId}';`));
  assert.ok(probe.includes(`acceptanceId !== '${designerAcceptanceId}'`));
  assert.ok(!probe.includes(designerReview.previousProbeId));
  assert.ok(probe.includes('if (++moderationPosts > 1)'));
  assert.ok(probe.includes(designerReview.imageSha256));
  assert.ok(probe.includes('retryAllowed: false'));
  assert.throws(() => deriveDesignerReviewProbe(parent.replace('> 1)', '> 2)')));
  assert.throws(() => deriveDesignerReviewProbe(probe));
  const checked = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: probe, encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stderr);
});
test('old baseline, consumed attempt, uncertain outcome and altered history cannot pass', () => {
  for (const patch of [{ used: 12 }, { otherCount: 12 }, { newState: 'completed' }, { newState: 'uncertain' }, { newAllowed: true }]) {
    assert.throws(() => validateDesignerReviewTransition({ ...before(), ...patch }, after()));
  }
  for (const patch of [{ used: 15 }, { unresolved: 0 }, { maxCalls: 19 }, { newFresh: false }, { newAllowed: false },
    { newState: 'uncertain' }, { historySha256: 'c'.repeat(64) }, { budgetsSha256: 'd'.repeat(64) }, { acceptanceId: 'e'.repeat(64) }]) {
    assert.throws(() => validateDesignerReviewTransition(before(), { ...after(), ...patch }));
  }
});
