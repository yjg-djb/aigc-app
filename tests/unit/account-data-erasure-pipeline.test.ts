import { describe,it,expect,vi } from "vitest";
import { createAccountDataErasurePipeline } from "../../server/orchestration/account-data-erasure-pipeline.ts";
import { AccountErasureError,type AccountErasureClaim } from "../../server/context/account-erasure.ts";
const signal=()=>new AbortController().signal;
const claim=(phase:AccountErasureClaim['nextStep']='private_data'):AccountErasureClaim=>({requestId:crypto.randomUUID(),userId:crypto.randomUUID(),token:crypto.randomUUID(),nextStep:phase,identity:{issuer:'https://identity.example.test/realms/ido-consumer',subject:crypto.randomUUID()}});
function fixture(){
 const calls:string[]=[];
 const stage=(name:string)=>({runBatch:vi.fn(async()=>{calls.push(name);return {complete:true,nextCheckAt:null as string|null};})});
 const capture=(name:string)=>({...stage(name),capture:vi.fn(async()=>{calls.push(name+'.capture');})});
 const d={coverage:{prepareObjectPlan:vi.fn(async()=>{calls.push('coverage.plan');return {complete:true};}),preflight:vi.fn(async()=>{calls.push('coverage.before');}),verifyPrivateAbsence:vi.fn(async()=>{calls.push('coverage.files');}),verifyDatabaseClosure:vi.fn(async()=>{calls.push('coverage.closed');})},
 security:stage('security'),trade:{...stage('trade'),prepare:vi.fn(async()=>{calls.push('trade.prepare');return {planReady:true};})},unusedPurchases:stage('unused'),photos:stage('photos'),artifacts:stage('artifacts'),auxiliary:capture('auxiliary'),content:capture('content'),history:stage('history'),personal:stage('personal'),database:{...stage('database'),preflight:vi.fn(async()=>{calls.push('database.preflight');})}};
 return {calls,d,pipeline:createAccountDataErasurePipeline(d)};
}
describe('internal erasure stage composition',()=>{
 it('captures ownership before file work and verifies private absence before completion',async()=>{
  const f=fixture(),c=claim();await f.pipeline.preflight(c,signal());expect(await f.pipeline.erasePrivateData(c,signal())).toEqual({outcome:'complete'});
  expect(f.calls).toEqual(['coverage.before','database.preflight','trade.prepare','auxiliary.capture','content.capture','coverage.plan','trade','unused','photos','artifacts','coverage.files']);
 });
 it('preserves ownership dependencies through child-first database purge and verifies closure last',async()=>{
  const f=fixture(),c=claim('database');await f.pipeline.preflight(c,signal());expect(await f.pipeline.eraseDatabase(c,signal())).toEqual({outcome:'complete'});
  expect(f.calls).toEqual(['coverage.before','database.preflight','coverage.files','history','auxiliary','personal','content','database','security','coverage.closed']);
 });
 it('verifies private absence before the identity phase rather than trusting an earlier queue result',async()=>{
  const f=fixture();await f.pipeline.preflight(claim('identity'),signal());expect(f.calls).toEqual(['coverage.before','database.preflight','coverage.files']);
 });
 it('does no capture or destructive stage after an eligibility or catalog failure',async()=>{
  const f=fixture();f.d.database.preflight.mockRejectedValue(new AccountErasureError('ACCOUNT_ERASURE_DATABASE_WRITERS_UNCONFIRMED'));
  await expect(f.pipeline.preflight(claim(),signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_DATABASE_WRITERS_UNCONFIRMED'});expect(f.calls).toEqual(['coverage.before']);
 });
 it('stops at a pending native copy proof without running any later eraser',async()=>{
  const f=fixture(),c=claim(),next=new Date(Date.now()+300000).toISOString();f.d.unusedPurchases.runBatch.mockResolvedValue({complete:false,nextCheckAt:next});
  await f.pipeline.preflight(c,signal());expect(await f.pipeline.erasePrivateData(c,signal())).toEqual({outcome:'pending',nextCheckAt:next});expect(f.d.photos.runBatch).not.toHaveBeenCalled();expect(f.d.coverage.verifyPrivateAbsence).not.toHaveBeenCalled();
 });
 it('does not claim completion when the final independent verification fails',async()=>{
  const f=fixture(),c=claim('database');f.d.coverage.verifyDatabaseClosure.mockRejectedValue(new AccountErasureError('ACCOUNT_ERASURE_ROWS_REAPPEARED'));
  await f.pipeline.preflight(c,signal());await expect(f.pipeline.eraseDatabase(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_ROWS_REAPPEARED'});
 });
 it('requires a fresh successful preflight for the exact claim object and consumes it once',async()=>{
  const f=fixture(),c=claim();await expect(f.pipeline.erasePrivateData(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_PIPELINE_PREFLIGHT_REQUIRED'});
  await f.pipeline.preflight(c,signal());await expect(f.pipeline.erasePrivateData({...c},signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_PIPELINE_PREFLIGHT_REQUIRED'});
  await f.pipeline.erasePrivateData(c,signal());await expect(f.pipeline.erasePrivateData(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_PIPELINE_PREFLIGHT_REQUIRED'});
 });
 it('does not reuse a previous preflight after a later preflight fails',async()=>{
  const f=fixture(),c=claim();await f.pipeline.preflight(c,signal());f.d.coverage.preflight.mockRejectedValue(new Error('synthetic unavailable'));
  await expect(f.pipeline.preflight(c,signal())).rejects.toThrow('synthetic unavailable');await expect(f.pipeline.erasePrivateData(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_PIPELINE_PREFLIGHT_REQUIRED'});
 });
 it('binds the preparation to the token and identity, including mutation of the same object',async()=>{
  const f=fixture(),c=claim();await f.pipeline.preflight(c,signal());Object.assign(c,{token:crypto.randomUUID()});
  await expect(f.pipeline.erasePrivateData(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_PIPELINE_PREFLIGHT_REQUIRED'});expect(f.d.trade.runBatch).not.toHaveBeenCalled();
 });
 it('stops a claim mutation during an awaited preflight before capturing another owner',async()=>{
  const f=fixture(),c=claim();f.d.coverage.preflight.mockImplementation(async()=>{Object.assign(c,{userId:crypto.randomUUID()});});
  await expect(f.pipeline.preflight(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_PIPELINE_CLAIM_CHANGED'});
  expect(f.d.database.preflight).not.toHaveBeenCalled();expect(f.d.auxiliary.capture).not.toHaveBeenCalled();expect(f.d.content.capture).not.toHaveBeenCalled();
 });
 it('rejects invalid deadlines and schedules unfinished database batches without a busy loop',async()=>{
  const f=fixture(),c=claim('database');f.d.history.runBatch.mockResolvedValue({complete:false,nextCheckAt:'invalid'});await f.pipeline.preflight(c,signal());
  await expect(f.pipeline.eraseDatabase(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_PIPELINE_NEXT_CHECK_INVALID'});
  f.d.history.runBatch.mockResolvedValue({complete:false,nextCheckAt:null});await f.pipeline.preflight(c,signal());const p=await f.pipeline.eraseDatabase(c,signal());expect(p.outcome).toBe('pending');if(p.outcome==='pending')expect(Date.parse(p.nextCheckAt)-Date.now()).toBeGreaterThan(8000);
  expect(f.d.auxiliary.runBatch).not.toHaveBeenCalled();
 });
 it('does not turn an abort during a stage into completion',async()=>{
  const f=fixture(),c=claim(),controller=new AbortController();f.d.artifacts.runBatch.mockImplementation(async()=>{controller.abort();return {complete:true,nextCheckAt:null};});
  await f.pipeline.preflight(c,controller.signal);await expect(f.pipeline.erasePrivateData(c,controller.signal)).rejects.toThrow();expect(f.d.coverage.verifyPrivateAbsence).not.toHaveBeenCalled();
 });
 it('prepares trade metadata only on the exact plan prerequisite and requires another eligibility pass',async()=>{
  const f=fixture(),c=claim();f.d.database.preflight.mockRejectedValueOnce(new AccountErasureError('ACCOUNT_ERASURE_DATABASE_TRADE_RETENTION_REQUIRED'));
  expect(await f.pipeline.preflight(c,signal())).toMatchObject({outcome:'pending'});
  expect(f.calls).toEqual(['coverage.before','trade.prepare']);expect(f.d.auxiliary.capture).not.toHaveBeenCalled();expect(f.d.trade.runBatch).not.toHaveBeenCalled();
  await expect(f.pipeline.erasePrivateData(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_PIPELINE_PREFLIGHT_REQUIRED'});
  await f.pipeline.preflight(c,signal());expect(f.d.database.preflight).toHaveBeenCalledTimes(2);await f.pipeline.erasePrivateData(c,signal());
 });
 it('yields a bounded unfinished order plan without capture or native IO',async()=>{
  const f=fixture(),c=claim();f.d.trade.prepare.mockResolvedValue({planReady:false});
  expect(await f.pipeline.preflight(c,signal())).toMatchObject({outcome:'pending'});expect(f.d.auxiliary.capture).not.toHaveBeenCalled();expect(f.d.trade.runBatch).not.toHaveBeenCalled();
 });
 it('never turns a trade prerequisite in the identity phase into metadata mutations',async()=>{
  const f=fixture();f.d.database.preflight.mockRejectedValue(new AccountErasureError('ACCOUNT_ERASURE_DATABASE_TRADE_RETENTION_REQUIRED'));
  await expect(f.pipeline.preflight(claim('identity'),signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_DATABASE_TRADE_RETENTION_REQUIRED'});expect(f.d.trade.prepare).not.toHaveBeenCalled();
 });

 it('never starts file deletion until every independent object-plan page is sealed',async()=>{
  const f=fixture(),c=claim();f.d.coverage.prepareObjectPlan.mockResolvedValue({complete:false});
  expect(await f.pipeline.preflight(c,signal())).toMatchObject({outcome:'pending'});expect(f.d.trade.runBatch).not.toHaveBeenCalled();
  await expect(f.pipeline.erasePrivateData(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_PIPELINE_PREFLIGHT_REQUIRED'});
 });

});
