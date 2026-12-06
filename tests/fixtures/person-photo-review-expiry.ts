import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import type {Database} from '../../server/core/database.ts';
import {createOssPrivateResultStorage} from '../../server/engines/oss-private-result-storage.ts';
import {createTryOnPersonMediaService} from '../../server/orchestration/try-on-person-media-service.ts';
import {createPostgresTryOnPersonMediaRepository} from '../../server/storage/postgres/try-on-person-media-repository.ts';
import {ossStorageFixture} from './oss-private-storage.ts';
import {safetyPng} from './agent-safety-review.ts';

export async function checkPhotoLeaseExpiry(admin:Database,web:Database,worker:Database,actor:string,rollback:()=>void){
  const object=ossStorageFixture(),storage=createOssPrivateResultStorage(object.config,object.fetcher);
  const options={consentVersion:'personal-try-on-v1',retentionMs:60_000,uploadTtlMs:60_000};
  const reviewer={scopeHash:'7'.repeat(64),policyVersion:'synthetic-photo-expiry',
    reviewPersonal:async()=>{throw Error('Expiry check cannot call an external reviewer');}};
  const service=createTryOnPersonMediaService(createPostgresTryOnPersonMediaRepository(web),storage,reviewer,options);
  const data={idempotencyKey:randomUUID(),sha256:createHash('sha256').update(safetyPng).digest('hex'),byteLength:safetyPng.length,contentType:'image/png',
    consent:{accepted:true,version:options.consentVersion,purpose:'personal_try_on'}};
  // The original intake created this synthetic upload 54 seconds earlier. Its stored deadlines and original guards remain intact.
  const old=createTryOnPersonMediaService(createPostgresTryOnPersonMediaRepository(admin),storage,reviewer,{...options,now:()=>Date.now()-54_000});
  const signal=new AbortController().signal;
  try{
    const photo=await old.begin(actor,data);
    await service.upload(actor,photo.id,safetyPng,signal);
    assert.equal((await service.complete(actor,photo.id,signal)).state,'reviewing');
    const lease=(await worker.query<{entry:{lease:string;source_json:string;phase:string}}>('select ido_personal_photo.claim() entry')).rows[0]!.entry;
    assert.equal(JSON.parse(lease.source_json).id,photo.id);
    assert.equal(lease.phase,'review');
    assert.equal((await worker.query('select ido_personal_photo.claim() entry')).rows[0]!.entry,null);
    assert.throws(rollback,/must be drained before rollback/);
    const remaining=(await admin.query<{ms:number}>('select ceil(extract(epoch from (expires_at-clock_timestamp()))*1000)::int ms from ai_personal_try_on_media where id=$1',[photo.id])).rows[0]!.ms;
    assert(remaining>0 && remaining<6500);await wait(remaining+100);
    await assert.rejects(worker.query("select ido_personal_photo.advance($1,$2,'decision')",[photo.id,lease.lease]),/LEASE_UNAVAILABLE/);
    assert.equal((await service.status(actor,photo.id)).state,'expired');
    await assert.rejects(service.readAuthorized(actor,photo.id,signal));await assert.rejects(service.complete(actor,photo.id,signal));
    assert.equal((await worker.query('select ido_personal_photo.claim() entry')).rows[0]!.entry,null);
    assert.equal((await admin.query('select 1 from ido_personal_photo.work where photo=$1',[photo.id])).rowCount,0);
    assert.equal((await admin.query("select 1 from ai_agent_safety_reviews where scope_hash=$1 and purpose='personal_photo'",[reviewer.scopeHash])).rowCount,0);
    // Exercise all five leases on another live original upload. The fixture advances only its lease clocks to simulate five dead worker processes.
    const live=createTryOnPersonMediaService(createPostgresTryOnPersonMediaRepository(admin),storage,reviewer,options);
    const stranded=await live.begin(actor,{...data,idempotencyKey:randomUUID()});
    await service.upload(actor,stranded.id,safetyPng,signal);await service.complete(actor,stranded.id,signal);
    for (let attempt=1;attempt<=5;attempt++) {
      const row=(await worker.query<{entry:{lease:string;source_json:string}}>('select ido_personal_photo.claim() entry')).rows[0]!.entry;
      assert.equal(JSON.parse(row.source_json).id,stranded.id);
      const step=await admin.query('update ido_personal_photo.work set lease_until=clock_timestamp() where photo=$1 and token=$2 and attempts=$3',[stranded.id,row.lease,attempt]);
      assert.equal(step.rowCount,1);
    }
    assert.equal((await worker.query('select ido_personal_photo.claim() entry')).rows[0]!.entry,null);
    assert.equal((await service.status(actor,stranded.id)).state,'review_unknown');
    assert.equal((await admin.query("select 1 from ai_agent_safety_reviews where scope_hash=$1 and purpose='personal_photo'",[reviewer.scopeHash])).rowCount,0);
    rollback();
    assert.equal((await admin.query('select (expires_at<=clock_timestamp()) expired from ai_personal_try_on_media where id=$1',[photo.id])).rows[0]!.expired,true);
  }finally{storage.close();}
}
