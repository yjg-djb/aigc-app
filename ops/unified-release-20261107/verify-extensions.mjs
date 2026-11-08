import assert from 'node:assert/strict';
import {readFileSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

export async function verifyExtensions(root,source) {
  const load=name=>import(pathToFileURL(join(root,name)).href);
  for (const [name,pin] of Object.entries(source.extraFiles)) {
    assert.match(name,/^(shared|scripts)\/[a-zA-Z0-9/_.-]+$/); assert(!name.includes('..'));
    assert(lstatSync(join(root,name)).isFile()&&!lstatSync(join(root,name)).isSymbolicLink());
    const b=readFileSync(join(root,name)); assert.equal(b.length,pin.bytes);
    assert.equal(createHash('sha256').update(b).digest('hex'),pin.sha256);
  }
  const ledger=await load('server/candidates/designer-order-ledger.ts');
  assert.equal(ledger.DISPLAY_RELEASE_SCHEMA,'0148_display_payload_erasure_candidate');
  const before=ledger.designerOrderLedger(ledger.DESIGNER_ORDER_SCHEMA),after=ledger.designerOrderLedger(ledger.DISPLAY_RELEASE_SCHEMA);
  assert.deepEqual(after.slice(0,before.length),before);assert.equal(after.length-before.length,9);
  assert.throws(()=>ledger.designerOrderLedger('0148-unverified'));
  const erasure=await load('server/storage/postgres/account-display-erasure.ts');
  assert.equal(await erasure.assertDisplayErasureCoverage({async query(){return {rows:[{items:false,grants:false,vehicle:false}]};}}),false);
  let queries=0;
  await assert.rejects(()=>erasure.assertDisplayErasureCoverage({async query(){return {rows:queries++===0?[{items:true,grants:true,vehicle:true}]:[]};}}),/ACCOUNT_DELETION_DISPLAY_COVERAGE_REQUIRED/);
  assert.equal(typeof(await load('server/candidates/wearable-resources.ts')).createWearableResources,'function');
  assert.equal(typeof(await load('server/candidates/vehicle-product-resources.ts')).createVehicleProductResources,'function');
  assert.equal(typeof(await load('server/api/routes/message-center-routes.ts')).createMessageCenterRoutes,'function');
  const policy=await load('shared/ai-experience-policy.ts');
  const valid={creation:{daily:3},display:{daily:10},reset:{hour:0,timezone:'Asia/Shanghai'},protection:{concurrent:1,requestsPerMinute:6,cooldownSeconds:15},purchase:{enabled:false,minimumPaidFen:100,creation:1,display:3,monthlyOrderCap:5,expiresDays:30}};
  assert.deepEqual(policy.validateExperiencePolicy(valid),[]);
  assert(policy.validateExperiencePolicy({...valid,creation:{daily:-1}}).length>0);
  for(const file of ['ai-experience-policy-schema','ai-experience-runtime-schema']) await load('server/storage/postgres/'+file+'.ts');
  const runtime=await load('server/storage/postgres/ai-experience-runtime-schema.ts');
  assert.match(runtime.experienceRuntimeChecksum(),/^[a-f0-9]{64}$/);
  const boot=readFileSync(join(root,'server/bootstrap.mjs'),'utf8');
  assert(boot.includes('createMessageCenterRoutes')&&boot.includes('createExperiencePolicy'));
  return {displayErasureCompatibility:true,displayReleaseSchema:ledger.DISPLAY_RELEASE_SCHEMA,displayHostAssembly:true,messageCenter:true,experiencePolicy:true,experienceRuntime:true};
}
