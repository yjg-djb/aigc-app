import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BASELINE_RELATIVE, BASELINE_SHA256, OUTPUT_NAME, sha256, verifyPair } from './edge-private-image-patch.mjs';

/** Read-only verification of a local prepared candidate; never imports/evaluates its entry point. */
export function verifyDelivery() {
  const root=fileURLToPath(new URL('../..',import.meta.url)), dir=resolve(root,'deliverables/creation-audit-20261110');
  const before=readFileSync(resolve(root,BASELINE_RELATIVE)),after=readFileSync(resolve(dir,OUTPUT_NAME));
  const checked=verifyPair(before,after);
  const manifest=JSON.parse(readFileSync(resolve(dir,'edge-private-images-v1-manifest.json'),'utf-8'));
  const record=readFileSync(resolve(dir,'edge-private-images-v1-verification.json'));
  assert.equal(manifest.status,'prepared-not-deployed');
  assert.deepEqual(manifest.baseline,{path:BASELINE_RELATIVE,sha256:BASELINE_SHA256,bytes:before.length});
  assert.deepEqual(manifest.candidate,{filename:OUTPUT_NAME,sha256:sha256(after),bytes:after.length});
  assert.equal(manifest.patch.filename,'ops/creation-audit-20261110/edge-private-image-patch.mjs');
  assert.equal(manifest.patch.sha256,sha256(readFileSync(resolve(root,manifest.patch.filename))));
  assert.equal(manifest.verification.filename,'edge-private-images-v1-verification.json');
  assert.equal(manifest.verification.sha256,sha256(record));
  assert.deepEqual(JSON.parse(record.toString('utf-8')),checked);
  assert.equal(manifest.verification.cases,checked.caseCount);
  assert.equal(manifest.verification.changedCases,8);
  assert.deepEqual(manifest.scope,checked.change);
  assert.equal(manifest.servicesChanged,false);
  for (const key of ['imagesBuilt','mobileBuilds','paidCalls']) assert.equal(manifest[key],0);
  return {status:'prepared-edge-delivery-verified',baselineSha256:sha256(before),candidateSha256:sha256(after),
    candidateBytes:after.length,caseCount:checked.caseCount,changedCases:checked.changedCaseCount,
    insertedBytes:checked.change.insertedBytes,servicesChanged:false,serverObserved:false};
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  if (process.argv.length!==2) throw Error('NO_ARGUMENTS_EXPECTED');
  console.log(JSON.stringify(verifyDelivery(),null,2));
}
