import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

export const BASELINE_SHA256 = '4ca7b67c967a9dc5af86ca9b097cc5646678535a7ffa5b55e9ea57f897c9efb7';
export const BASELINE_RELATIVE = '.tmp/ai-quota-release-20261110-v1/runtime/release/34bcd68236c945dcaa6c181b1d505867/remote-edge.mjs';
export const OUTPUT_NAME = 'remote-edge-private-images-v1.mjs';
const anchor = String.raw`|try-on\/(?:sources\/(?:work|favorite|cart)\/[a-f0-9-]{36}\/content|person-photos\/[a-f0-9-]{36}\/content|(?:person-media|source-media)\/content)`;
const addition = String.raw`|(?:wearable|vehicle-product)\/(?:sources\/(?:work|favorite|cart)\/[a-f0-9-]{36}\/content|source-media\/content)`;
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/** The observed release bytes are the only permitted input. Never execute its server entry. */
export function deriveBundle(before) {
  assert(Buffer.isBuffer(before), 'BUNDLE_BYTES_REQUIRED');
  assert.equal(sha256(before), BASELINE_SHA256, 'BASELINE_SHA256_MISMATCH');
  const source = new TextDecoder('utf-8', { fatal: true }).decode(before);
  const start = source.indexOf('function B('), end = source.indexOf('function G(');
  assert(start >= 0 && end > start && source.indexOf('function B(',start+1) === -1, 'CLASSIFIER_NOT_UNIQUE');
  const classifier = source.slice(start,end), at = classifier.indexOf(anchor);
  assert(at >= 0 && classifier.indexOf(anchor,at+1) === -1, 'CLASSIFIER_ANCHOR_NOT_UNIQUE');
  const insertionByte = Buffer.byteLength(source.slice(0,start+at));
  const inserted = Buffer.from(addition);
  const after = Buffer.concat([before.subarray(0,insertionByte),inserted,before.subarray(insertionByte)]);
  return { after, change: {
    kind:'insert-one-regexp-alternative', function:'B', insertionByte, insertedBytes:inserted.length,
    insertedText:addition, prefixSha256:sha256(before.subarray(0,insertionByte)), suffixSha256:sha256(before.subarray(insertionByte)),
  } };
}

function purePolicy(bytes) {
  const source = new TextDecoder('utf-8', { fatal:true }).decode(bytes);
  const start = source.indexOf('function B('), end = source.indexOf('function W(');
  assert(start >= 0 && end > start, 'PURE_POLICY_NOT_FOUND');
  // This is the same pure-function boundary used by edge-probe.mjs. It excludes imports and startup.
  return vm.runInNewContext(`${source.slice(start,end)};({cache:G,limits:U})`,Object.create(null),{timeout:1000});
}

function view(policy, path, method, service) {
  const route={service,path};
  return JSON.parse(JSON.stringify({cache:policy.cache(route,method),...policy.limits(route,method)}));
}
const IMAGE={cache:'private, no-store',maxBytes:8388608,timeoutMs:30000};
const ORDINARY={cache:'no-store',maxBytes:1048576,timeoutMs:8000};

export function verifyPair(before,after) {
  const derived=deriveBundle(before);
  assert(Buffer.isBuffer(after) && derived.after.equals(after),'CANDIDATE_SCOPE_MISMATCH');
  const oldPolicy=purePolicy(before), newPolicy=purePolicy(after);
  const id='11111111-1111-4111-8111-111111111111';
  const oldImages=[
    `/api/ai/private-results/${id}/content`, `/api/ai/display-results/${id}/assets/${id}/content`,
    `/api/ai/system-models/${id}/content`, `/api/ai/system-models/${id}/card`,
    '/api/ai/agent-media/content?access_token=synthetic', '/api/ai/designer-reference/content?token=synthetic',
    ...['work','favorite','cart'].map(kind=>`/api/ai/try-on/sources/${kind}/${id}/content`),
    `/api/ai/try-on/person-photos/${id}/content`, '/api/ai/try-on/person-media/content?access_token=synthetic',
    '/api/ai/try-on/source-media/content?access_token=synthetic',
    ...['jpg','png','webp'].map(ext=>`/api/store-product-photos/${id}/${'a'.repeat(64)}.${ext}`),
  ];
  const newImages=['wearable','vehicle-product'].flatMap(family=>[
    ...['work','favorite','cart'].map(kind=>`/api/ai/${family}/sources/${kind}/${id}/content`),
    `/api/ai/${family}/source-media/content?access_token=synthetic`,
  ]);
  const ordinary=[
    '/api/catalog/products','/api/ai/wearable/tasks','/api/ai/vehicle-product/policy','/api/health',
    ...['wearable','vehicle-product'].flatMap(family=>[
      `/api/ai/${family}/sources`, `/api/ai/${family}/sources/work/${id}`,
      `/api/ai/${family}/sources/unknown/${id}/content`, `/api/ai/${family}/sources/work/invalid/content`,
      `/api/ai/${family}/sources/work/${id}/content/extra`, `/api/ai/${family}/source-media/content/extra`,
      `/api/ai/${family}/person-photos/${id}/content`, `/api/ai/${family}/person-media/content`,
      `/api/ai/${family}/sources/work/${id}/contents`, `/api/ai/${family}/source-media`,
      `/api/ai/${family}/sources/work/${id}/%63ontent`,
    ]),
    '/api/ai/wearable-unknown/source-media/content', `/api/store-product-photos/${id}/${'a'.repeat(64)}.exe`,
    // Material handling is a separate pre-existing byte-stream path; preserve its classifier result too.
    `/api/ai/materials/${id}/content`, `/api/ai/materials/${id}/upload`,
  ];
  const cases=[];
  function check(path, method, service, oldExpected,newExpected,category) {
    const previous=view(oldPolicy,path,method,service),candidate=view(newPolicy,path,method,service);
    assert.deepEqual(previous,oldExpected,`BASELINE_POLICY_MISMATCH ${service} ${method} ${path}`);
    assert.deepEqual(candidate,newExpected,`CANDIDATE_POLICY_MISMATCH ${service} ${method} ${path}`);
    cases.push({category,path,method:method??null,service,previous,candidate});
  }
  for (const path of oldImages) check(path,'GET','api',IMAGE,IMAGE,'preserved-image');
  for (const path of newImages) check(path,'GET','api',ORDINARY,IMAGE,'repaired-image');
  for (const path of ordinary) check(path,'GET','api',ORDINARY,ORDINARY,'preserved-ordinary');
  for (const path of [...oldImages,...newImages]) {
    for (const method of ['POST','PUT','PATCH','DELETE','HEAD','OPTIONS',undefined])
      check(path,method,'api',ORDINARY,ORDINARY,'preserved-non-get');
    for (const service of ['agent','identity']) check(path,'GET',service,ORDINARY,ORDINARY,'preserved-other-service');
  }
  const previous=before.toString('utf-8');
  assert(previous.includes('function materialResponseHeaders(') && previous.includes('async function streamMaterialResponse('), 'MATERIAL_PATCH_NOT_PRESENT');
  const {insertionByte,insertedBytes}=derived.change;
  assert(before.subarray(0,insertionByte).equals(after.subarray(0,insertionByte)), 'PREFIX_CHANGED');
  assert(before.subarray(insertionByte).equals(after.subarray(insertionByte+insertedBytes)), 'SUFFIX_CHANGED');
  return {status:'private-image-edge-patch-locally-verified',baselineSha256:sha256(before),candidateSha256:sha256(after),
    baselineBytes:before.length,candidateBytes:after.length,change:derived.change,
    preservedOutsideInsertion:true,materialStreamingPreserved:true,storePhotoPolicyPreserved:true,
    caseCount:cases.length,changedCaseCount:cases.filter(c=>JSON.stringify(c.previous)!==JSON.stringify(c.candidate)).length,
    cases,networkRequests:0,servicesChanged:false,imagesBuilt:0,mobileBuilds:0,paidCalls:0,
    limitation:'Local derivation only. No fresh server file/hash observation and no deployment performed.'};
}

function exclusiveWrite(path,bytes) {
  if (existsSync(path)) {assert(readFileSync(path).equals(Buffer.from(bytes)),`OUTPUT_ALREADY_EXISTS_DIFFERENT ${path}`);return;}
  writeFileSync(path,bytes,{flag:'wx'});
}

export function prepare() {
  const root=fileURLToPath(new URL('../..',import.meta.url));
  const baseline=resolve(root,BASELINE_RELATIVE), output=resolve(root,'deliverables/creation-audit-20261110',OUTPUT_NAME);
  assert.notEqual(baseline,output,'BASELINE_CANNOT_BE_OUTPUT');
  const before=readFileSync(baseline),{after}=deriveBundle(before), proof=verifyPair(before,after);
  const target=fileURLToPath(new URL('../../deliverables/creation-audit-20261110/',import.meta.url));
  mkdirSync(target,{recursive:true});
  exclusiveWrite(output,after);
  exclusiveWrite(resolve(target,'edge-private-images-v1-verification.json'),JSON.stringify(proof,null,2)+'\n');
  const manifest={status:'prepared-not-deployed',baseline:{path:BASELINE_RELATIVE,sha256:BASELINE_SHA256,bytes:before.length},
    candidate:{filename:OUTPUT_NAME,sha256:sha256(after),bytes:after.length},
    patch:{filename:'ops/creation-audit-20261110/edge-private-image-patch.mjs',sha256:sha256(readFileSync(fileURLToPath(import.meta.url)))},
    verification:{filename:'edge-private-images-v1-verification.json',sha256:sha256(readFileSync(resolve(target,'edge-private-images-v1-verification.json'))),
      cases:proof.caseCount,changedCases:proof.changedCaseCount},
    scope:proof.change,servicesChanged:false,imagesBuilt:0,mobileBuilds:0,paidCalls:0,
    prerequisite:'Before release, the operator must read and confirm the actual running edge bundle SHA-256; a different hash must be investigated, never overwritten.'};
  exclusiveWrite(resolve(target,'edge-private-images-v1-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  assert.equal(sha256(readFileSync(baseline)),BASELINE_SHA256,'BASELINE_CHANGED');
  return manifest;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  if (process.argv.length!==2) throw Error('NO_ARGUMENTS_EXPECTED');
  console.log(JSON.stringify(prepare(),null,2));
}
