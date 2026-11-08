import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { deriveReviewedRuntime, destination } from '../../ops/designer-orders/prepare-reviewed-runtime.mjs';
import { designerReview, designerAcceptanceId } from '../../ops/designer-orders/review-binding.mjs';

// Requires the previously verified public v5 fixture; never download or skip it.
const root = new URL('../../.tmp/business-release/designer-runtime-20260922-v5/', import.meta.url);
// 2026-11-08: a copy (86 files) exists in the Codex worktree .codex/worktrees/ce29/app-ui-opt/.tmp/business-release/.
if (!existsSync(new URL('ai-deployment-manifest.json', root))) throw new Error('DESIGNER_V5_FIXTURE_REQUIRED: copy the verified designer-runtime-20260922-v5 into .tmp/business-release/');
const read = name => readFileSync(new URL(name, root));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
test('actual fixed v5 deterministically derives an internally consistent new proof delivery', () => {
  const files = deriveReviewedRuntime(read), again = deriveReviewedRuntime(read);
  assert.deepEqual(files, again);
  assert.equal(Object.keys(files).length, 85);
  const manifest = JSON.parse(files['ai-deployment-manifest.json']);
  const old = JSON.parse(read('ai-deployment-manifest.json'));
  assert.deepEqual(manifest.images, old.images);
  assert.equal(manifest.schema, old.schema);
  assert.equal(manifest.destination, destination);
  assert.equal(manifest.reviewRenewal.acceptanceId, designerAcceptanceId);
  assert.equal(manifest.reviewRenewal.proofObtained, false);
  for (const [name, pin] of Object.entries(manifest.files)) {
    assert.deepEqual(pin, { bytes: files[name].length, sha256: sha(files[name]) });
  }
  const template = JSON.parse(files['runtime/linux-runtime-template.json']);
  for (const launcher of template.launchers) {
    assert.deepEqual({ bytes: launcher.bytes, sha256: launcher.sha256 },
      { bytes: files['release/' + manifest.executionId + '/' + launcher.name].length,
        sha256: sha(files['release/' + manifest.executionId + '/' + launcher.name]) });
  }
  assert.ok(files['operations/api-start.mjs'].toString().includes(designerReview.probeId));
  assert.ok(files['runtime/linux-runtime.py'].toString().includes(manifest.newTemplateSha256));
  assert.ok(files['runtime/linux-release.py'].toString().includes('designer-orders-0138-review-20260922-v1'));
});
test('modified parent manifest or any launcher is refused before producing a candidate', () => {
  for (const changed of ['ai-deployment-manifest.json', 'operations/api-start.mjs']) {
    assert.throws(() => deriveReviewedRuntime(name => name === changed ? Buffer.concat([read(name), Buffer.from('\n')]) : read(name)));
  }
});
