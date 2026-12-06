import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {createPostgresAccountRepository} from "../../server/storage/postgres/account-repository.ts";
import {createAccountService} from "../../server/orchestration/account-service.ts";
import {externalDeletionAvailable} from "../../server/candidates/account-deletion-process-binding.ts";

// Exercise exactly the operator SQL with generated, identifier-safe fixture values.
export async function webInstall(owner,dbName,webRole,filename) {
  for(const value of [dbName,webRole])assert.match(value,/^[a-z][a-z0-9_]+$/);
  const sql=readFileSync("ops/consumer-web-runtime-20261206/"+filename,"utf8").replaceAll("\r\n","\n")
    .replace(/^\\set ON_ERROR_STOP on\n/u,"").replaceAll("\\gset",";")
    .replaceAll(":'expected_db'","'"+dbName+"'").replaceAll(":'web_role'","'"+webRole+"'").replaceAll(':"web_role"','"'+webRole+'"');
  await owner.query(sql);
}

export async function verifyWebDeletionAdmission(owner,connectionString,issuer,release) {
  const db=createPostgresDatabase({connectionString});
  const repo=createPostgresAccountRepository(db);
  const account=createAccountService(repo,{deletionAvailable:()=>externalDeletionAvailable(db,{issuer,release})});
  const prevMode=process.env.WEB_CONSUMER_IDENTITY_SYNC,prevRelease=process.env.APP_RELEASE_SHA;
  process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";process.env.APP_RELEASE_SHA=release;
  const user=label=>{
    const id=randomUUID();return {accountId:id,subject:id,issuer,role:"consumer",accountDomain:"consumer",displayName:label,email:null,
      avatarUrl:null,assuranceLevel:"aal1",authenticationMethods:[],authenticatedAt:Math.floor(Date.now()/1000)};
  };
  const buyer=user("Admission owner"),peer=user("Adjacent account"),id=buyer.accountId;
  const errorIs=code=>err=>err.code===code;
  try{
    assert.equal((await account.getCenter(buyer)).capabilities.deletion_request_available,true);
    const prior=await account.getCenter(peer);
    const requestKey=randomUUID(),cancelKey=randomUUID();
    const request=()=>account.requestDeletion(buyer,{idempotency_key:requestKey});
    await assert.rejects(account.requestDeletion({...buyer,authenticatedAt:buyer.authenticatedAt-601},{idempotency_key:requestKey}),errorIs("ACCOUNT_RECENT_AUTH_REQUIRED"));
    // A failed audit write must roll back the account status, request and idempotency receipt together.
    await owner.query("alter table public.account_security_events add constraint fixture_reject_event check (user_id<>'"+id+"'::uuid or event_type<>'deletion.scheduled') not valid");
    try{await assert.rejects(request(),errorIs("23514"));}
    finally{await owner.query("alter table public.account_security_events drop constraint fixture_reject_event");}
    assert.equal((await owner.query("select 1 from public.account_deletion_requests where user_id=$1",[id])).rowCount,0);
    assert.equal((await owner.query("select 1 from public.account_action_idempotency where user_id=$1",[id])).rowCount,0);
    assert.equal((await account.getCenter(buyer)).profile.account_status,"active");

    const [first,replay]=await Promise.all([request(),request()]);
    assert.deepEqual(replay,first);assert.equal(first.status,"scheduled");assert.equal(first.version,1);
    assert.equal(Date.parse(first.scheduled_for)-Date.parse(first.requested_at),7*86400000);
    assert.equal((await account.getCenter(buyer)).profile.account_status,"deletion_scheduled");
    await assert.rejects(account.requestDeletion(buyer,{idempotency_key:randomUUID()}),errorIs("ACCOUNT_DELETION_NOT_REQUESTABLE"));
    await assert.rejects(account.cancelDeletion(peer,first.id,{expected_version:1,idempotency_key:randomUUID()}),errorIs("ACCOUNT_DELETION_NOT_CANCELLABLE"));
    const cancel=(v=first.version)=>account.cancelDeletion(buyer,first.id,{expected_version:v,idempotency_key:cancelKey});
    const [closed,closedReplay]=await Promise.all([cancel(),cancel()]);
    assert.deepEqual(closed,closedReplay);assert.equal(closed.id,first.id);assert.equal(closed.status,"cancelled");assert.equal(closed.version,2);
    await assert.rejects(cancel(2),errorIs("ACCOUNT_IDEMPOTENCY_CONFLICT"));assert.deepEqual(await request(),first);
    assert.equal((await account.getCenter(buyer)).profile.account_status,"active");
    assert.equal(prior.deletion,null);assert.equal((await account.getCenter(peer)).deletion,null);
    assert.deepEqual((await account.getCenter(buyer)).deletion,closed);
    assert.equal((await account.getCenter(peer)).profile.account_status,"active");
    const events=(await owner.query("select event_type,summary from public.account_security_events where user_id=$1 and event_type like 'deletion.%' order by id",[id])).rows;
    assert.deepEqual(events,[{event_type:"deletion.scheduled",summary:{request_id:first.id,scheduled_for:first.scheduled_for}},
      {event_type:"deletion.cancelled",summary:{request_id:first.id}}]);
    const receipts=(await owner.query("select action,request_fingerprint,response_payload from public.account_action_idempotency where user_id=$1 order by action desc",[id])).rows;
    const fingerprint=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
    assert.deepEqual(receipts,[{action:"deletion.request",request_fingerprint:fingerprint({cooling_off_days:7}),response_payload:first},
      {action:"deletion.cancel",request_fingerprint:fingerprint({request_id:first.id,expected_version:1}),response_payload:closed}]);
    assert.equal((await owner.query("select 1 from public.account_security_events where user_id=$1 and event_type like 'deletion.%'",[peer.accountId])).rowCount,0);
    assert.equal((await owner.query("select 1 from public.account_deletion_requests where user_id=$1",[peer.accountId])).rowCount,0);
    for(const sql of ["select * from public.account_action_idempotency limit 0","select * from public.account_security_events limit 0",
      "update public.profiles set account_status='deleted' where false","delete from public.account_deletion_requests where false",
      "insert into public.account_security_events(event_type,summary) select 'deletion.completed','{}'::jsonb where false",
      "insert into public.account_action_idempotency(action) select 'export.request' where false",
      "select ido_web_deletion.transition('deletion.request',gen_random_uuid(),null,null)"])
      await assert.rejects(db.query(sql),errorIs("42501"));
    await assert.rejects(db.run(async tx=>{
      await tx.query("select set_config('app.account_id',$1,true),set_config('app.identity_issuer',$2,true),set_config('app.identity_subject',$3,true)",[id,issuer,peer.subject]);
      return tx.query("select ido_web_deletion.request_account_deletion($1)",[randomUUID()]);
    }),error=>error.message==="ACCOUNT_IDENTITY_CONFLICT");
  }finally{
    if(prevMode===undefined)delete process.env.WEB_CONSUMER_IDENTITY_SYNC;else process.env.WEB_CONSUMER_IDENTITY_SYNC=prevMode;
    if(prevRelease===undefined)delete process.env.APP_RELEASE_SHA;else process.env.APP_RELEASE_SHA=prevRelease;
    await db.close();
  }
}
