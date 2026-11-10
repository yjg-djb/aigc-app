import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { BASELINE_RELATIVE, BASELINE_SHA256, deriveBundle, sha256, verifyPair } from './edge-private-image-patch.mjs';
import { verifyDelivery } from './verify-edge-private-images.mjs';

const root=fileURLToPath(new URL('../..',import.meta.url));
const baseline=readFileSync(resolve(root,BASELINE_RELATIVE));

test('derives a deterministic insertion and retains every surrounding byte',()=>{
  const {after,change}=deriveBundle(baseline);
  assert.equal(change.insertedBytes,112);
  assert.equal(after.length,baseline.length+112);
  assert.equal(sha256(baseline),BASELINE_SHA256);
  assert.equal(sha256(after),'91c557035f044f8006062e42512064371177f0cf1cf225081438c16f7376c9b0');
  assert.deepEqual(deriveBundle(baseline).after,after);
  assert.deepEqual(after.subarray(0,change.insertionByte),baseline.subarray(0,change.insertionByte));
  assert.deepEqual(after.subarray(change.insertionByte+112),baseline.subarray(change.insertionByte));
});

test('rejects a different baseline before deriving or evaluating code',()=>{
  const changed=Buffer.from(baseline); changed[0]^=1;
  assert.throws(()=>deriveBundle(changed),/BASELINE_SHA256_MISMATCH/);
  assert.throws(()=>deriveBundle(Buffer.concat([baseline,Buffer.from('\n') ])),/BASELINE_SHA256_MISMATCH/);
  assert.throws(()=>deriveBundle(Buffer.from('throw new Error("must not execute")')),/BASELINE_SHA256_MISMATCH/);
});

test('refuses a repeated patch and candidate changes outside the insertion',()=>{
  const {after}=deriveBundle(baseline);
  assert.throws(()=>deriveBundle(after),/BASELINE_SHA256_MISMATCH/);
  const changed=Buffer.from(after); changed[changed.length-1]^=1;
  assert.throws(()=>verifyPair(baseline,changed),/CANDIDATE_SCOPE_MISMATCH/);
  assert.throws(()=>verifyPair(baseline,Buffer.concat([after,Buffer.from('\n')])),/CANDIDATE_SCOPE_MISMATCH/);
});

test('checks legacy images, store photos, JSON, methods, services and rejected path shapes',()=>{
  const proof=verifyPair(baseline,deriveBundle(baseline).after);
  assert.equal(proof.caseCount,260);
  assert.equal(proof.changedCaseCount,8);
  assert.equal(proof.materialStreamingPreserved,true);
  assert.equal(proof.storePhotoPolicyPreserved,true);
  assert(proof.cases.filter(c=>c.category==='repaired-image').every(c=>c.service==='api'&&c.method==='GET'));
});

test('verifies the prepared output and hashes without starting services or writing files',()=>{
  const proof=verifyDelivery();
  assert.equal(proof.servicesChanged,false);
  assert.equal(proof.serverObserved,false);
  assert.equal(proof.changedCases,8);
  assert.equal(sha256(readFileSync(resolve(root,BASELINE_RELATIVE))),BASELINE_SHA256);
});
