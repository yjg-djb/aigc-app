import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { candidate, candidateForBuild, candidateRuntimeAllowed, assertCandidateManifest } from '../config/alipay-main-candidate.cjs';
const eas=JSON.parse(await readFile(new URL('../eas.json',import.meta.url),'utf8'));
const env=eas.build['internal-release'].env;
Object.assign(process.env,env);
const {createConfig}=await import('../app.config.mjs');
const native={candidateId:candidate.id,bundleId:candidate.bundleId,paymentScheme:candidate.paymentScheme,expiresAt:candidate.expiresAt};
const now=Date.parse(candidate.acceptedAt)+1000;
test('approved internal source composes only iOS and separate login/payment callbacks',()=>{
 const config=createConfig(env);
 assert.deepEqual(config.platforms,['ios']); assert.deepEqual(config.scheme,['fcztcx','fcztcx-alipay-pay']);
 assert.equal(config.extra.alipayMainCandidate.id,candidate.id); assert.equal(config.updates.enabled,false);
 assert.ok(config.plugins.includes('./plugins/withAlipayMainCandidate.cjs'));
 assert.equal(candidateRuntimeAllowed(native,'ios',candidate.apiBaseUrl,now),true);
});
test('old approval stays expired and cannot authorize the renewed module',async()=>{
 const old=JSON.parse(await readFile(new URL('../config/history/alipay-ios-internal-20260912-v1/alipay-main-candidate.json',import.meta.url),'utf8'));
 assert.equal(old.expiresAt,'2026-09-19T00:00:00.000Z'); assert.throws(()=>assertCandidateManifest(old,now));
 assert.equal(candidateRuntimeAllowed({...native,candidateId:old.id},'ios',candidate.apiBaseUrl,now),false);
});
test('fixed window rejects pre-acceptance, deadline and renewal tampering',()=>{
 for(const time of [Date.parse(candidate.acceptedAt)-1,Date.parse(candidate.expiresAt),Date.parse(candidate.expiresAt)+1]){
  assert.throws(()=>candidateForBuild(env,time)); assert.equal(candidateRuntimeAllowed(native,'ios',candidate.apiBaseUrl,time),false);
 }
 assert.throws(()=>assertCandidateManifest({...candidate,expiresAt:'2027-01-01T00:00:00.000Z'},now));
});
test('Android, production, development profile, other merchant and missing native binding fail closed',()=>{
 for(const changed of [{EAS_BUILD_PLATFORM:'android'},{MOBILE_ENV:'production'},{EAS_BUILD_PROFILE:'development'},{IDO_ALIPAY_MAIN_CANDIDATE:'alipay-ios-internal-20260912-v1'}]) assert.throws(()=>candidateForBuild({...env,...changed},now));
 assert.equal(candidateRuntimeAllowed(native,'android',candidate.apiBaseUrl,now),false);
 assert.equal(candidateRuntimeAllowed(null,'ios',candidate.apiBaseUrl,now),false);
 assert.equal(candidateRuntimeAllowed(native,'ios','https://other.invalid',now),false);
 assert.throws(()=>assertCandidateManifest({...candidate,alipay:{...candidate.alipay,sellerId:'other'}},now));
 assert.equal(candidateForBuild({...env,IDO_ALIPAY_MAIN_CANDIDATE:undefined},now),null);
});
