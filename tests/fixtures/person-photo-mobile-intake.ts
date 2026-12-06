import assert from "node:assert/strict";
import {generateKeyPairSync,randomUUID,sign,createHash} from "node:crypto";
import {createServer} from "node:http";
import {once} from "node:events";
import type {AddressInfo} from "node:net";
import {createMobileApiClient} from "../../apps/mobile/src/platform/network/apiClient.ts";
import {createPersonalPhotoClient} from "../../apps/mobile/src/shared/ai/agentClient/personPhotos.ts";
import type {Database} from "../../server/core/database.ts";
import {loadAgentSafetyConfiguration} from "../../server/candidates/agent-safety-configuration.ts";
import {createAgentSafetyProvider} from "../../server/candidates/agent-safety-provider.ts";
import {createJwtIdentityProvider} from "../../server/engines/identity-provider.ts";
import {createOssPrivateResultStorage} from "../../server/engines/oss-private-result-storage.ts";
import {createAgentSafetyReviewService} from "../../server/orchestration/agent-safety-review-service.ts";
import {createPersonPhotoReviewPass} from "../../server/orchestration/person-photo-review-pass.ts";
import {createTryOnPersonMediaService} from "../../server/orchestration/try-on-person-media-service.ts";
import {createPostgresSafetyReviewJournal} from "../../server/storage/postgres/agent-safety-review-repository.ts";
import {createPostgresPersonPhotoRuntime} from "../../server/storage/postgres/person-photo-runtime.ts";
import {createPostgresTryOnPersonMediaRepository} from "../../server/storage/postgres/try-on-person-media-repository.ts";
import {createTryOnRoutes} from "../../server/api/routes/try-on-routes.ts";
import {sendError} from "../../server/api/http.mjs";
import {aliyunSafetyEnvironment,aliyunSafetyTransport} from "./aliyun-image-safety.ts";
import {ossStorageFixture} from "./oss-private-storage.ts";
import {safetyPng} from "./agent-safety-review.ts";
import {syntheticPersonPhotoImageValidator} from "./person-photo-image-validator.ts";

type Pass=(signal:AbortSignal)=>Promise<boolean>;
export async function checkPersonPhotoMobileIntake(admin:Database,web:Database,worker:Database,me:string,other:string,makeScheduler:(pass:Pass)=>()=>Promise<unknown>){
  const wire=aliyunSafetyTransport(),oss=ossStorageFixture(),storage=createOssPrivateResultStorage(oss.config,oss.fetcher);
  const config=loadAgentSafetyConfiguration({...aliyunSafetyEnvironment(),AGENT_APP_REVIEW_APPROVAL_REF:randomUUID()});
  const provider=createAgentSafetyProvider(config,wire.fetcher),probeId=randomUUID();
  const probe=createHash("sha256").update(JSON.stringify({scopeHash:provider.scopeHash,probeId})).digest("hex");
  const oldStorage=(await admin.query<{storage:string}>("select storage from ido_agent_output.config where singleton")).rows[0]!.storage;
  const oldBinding=(await admin.query<{scope:string;policy_sha256:string;acceptance_data_id:string}>(
    "select scope,policy_sha256,acceptance_data_id from ai_operations.bindings where capability='review'")).rows[0];
  const oldEnabled=(await admin.query<{enabled:boolean}>("select enabled from ai_operations.settings")).rows[0]!.enabled;
  const unused=async():Promise<never>=>{throw Error("Unexpected operation in this profile");};
  const consent="personal-try-on-v1",options={retentionMs:86400000,uploadTtlMs:900000,consentVersion:consent,imageValidator:syntheticPersonPhotoImageValidator};
  const webSide=createTryOnPersonMediaService(createPostgresTryOnPersonMediaRepository(web),storage,{...provider,reviewPersonal:unused},options);
  const keys=generateKeyPairSync("rsa",{modulusLength:2048}),issuer="https://photo.fixture.invalid/realms/r",aud="photos";
  const idp=createJwtIdentityProvider({issuer,audience:aud,fetch:async()=>Response.json({keys:[{...keys.publicKey.export({format:"jwk"}),kid:"k",use:"sig",alg:"RS256"}]})});
  const pack=(x:unknown)=>Buffer.from(JSON.stringify(x)).toString("base64url");
  const jwt=(id:string)=>{const n=Math.floor(Date.now()/1000),s=pack({kid:"k",alg:"RS256"})+"."+pack({sub:id,iss:issuer,aud,exp:n+180,iat:n});return s+"."+sign("RSA-SHA256",Buffer.from(s),keys.privateKey).toString("base64url");};
  const route=createTryOnRoutes({authenticate:req=>idp.authenticate(req.headers.authorization),service:{sources:{list:unused,inspect:unused},media:{readSource:unused},sourceGrants:{readGrant:unused},personal:webSide}});
  const host=createServer(async(req,res)=>{try{if(!await route({req,res,url:new URL(req.url!,"http://127.0.0.1")}))res.writeHead(404).end();}catch(e){sendError(res,e);}});
  host.listen(0,"127.0.0.1");await once(host,"listening");
  const origin="http://127.0.0.1:"+(host.address() as AddressInfo).port;
  const phone=(id:string)=>{
    const access={accessToken:jwt(id),sessionBinding:"fixture:"+id};
    const bounded:typeof fetch=async(address,init)=>{assert.equal(new URL(String(address)).origin,origin);return fetch(address,init);};
    const api=createMobileApiClient({configuration:{status:"configured",baseUrl:origin,timeoutMs:5000},metadata:{platform:"android",version:"internal"},
      sessionProvider:{readAccessSession:async()=>access,recoverAccessSession:async()=>null},fetchImplementation:bounded,privateImageFetchImplementation:bounded,createRequestId:randomUUID});
    return createPersonalPhotoClient(api,()=>{});
  };
  const owner=phone(me),stranger=phone(other),png=safetyPng,hash=createHash("sha256").update(png).digest("hex");
  try{
    await admin.query("update ido_agent_output.config set storage=$1 where singleton",[storage.storageIdentity]);
    await admin.query("update ai_operations.settings set enabled=true");
    await admin.query("insert into ai_agent_safety_budgets(scope_hash,max_calls) values($1,$2)",[provider.scopeHash,config.maxCalls]);
    await admin.query(`insert into ai_operations.bindings(capability,scope,policy_sha256,acceptance_data_id) values('review',$1,$1,$2)
      on conflict(capability) do update set scope=excluded.scope,policy_sha256=excluded.policy_sha256,acceptance_data_id=excluded.acceptance_data_id`,[provider.scopeHash,probe]);
    const approved={maxCalls:config.maxCalls,acceptanceId:probe};
    await createAgentSafetyReviewService(createPostgresSafetyReviewJournal(admin,true),provider,approved).probe(probeId,png,"image/png",new AbortController().signal);
    const review=createAgentSafetyReviewService(createPostgresSafetyReviewJournal(worker,true),provider,approved);
    const pass=createPersonPhotoReviewPass(createPostgresPersonPhotoRuntime(worker),storage,review,consent,syntheticPersonPhotoImageValidator),tick=makeScheduler(pass);
    const status=(id:string)=>owner.status(id).then(r=>r.state);
    const denied=async(p:Promise<unknown>)=>{await assert.rejects(p);};
    async function enqueue(){
      const input={idempotencyKey:randomUUID(),sha256:hash,byteLength:png.length,contentType:"image/png" as const,consent:{accepted:true as const,version:"personal-try-on-v1" as const,purpose:"personal_try_on" as const}};
      const a=await owner.begin(input);assert.equal(a.state,"uploading");assert.deepEqual(await owner.begin(input),a);
      await denied(stranger.status(a.id));await denied(stranger.upload(a.id,png,"image/png"));
      await denied(owner.upload(a.id,new Uint8Array(png.length),"image/png"));
      assert.equal((await owner.upload(a.id,png,"image/png")).state,"uploading");
      const n=wire.moderations.mock.calls.length;
      const both=await Promise.all([owner.complete(a.id),owner.complete(a.id)]);assert.deepEqual(both.map(x=>x.state),["reviewing","reviewing"]);
      assert.equal(wire.moderations.mock.calls.length,n);await denied(owner.image(a.id));return a.id;
    }
    const one=await enqueue();let calls=wire.moderations.mock.calls.length;
    await tick();assert.equal(await status(one),"available");assert.equal(wire.moderations.mock.calls.length,calls+1);
    assert.equal((await owner.image(one)).dataUri,"data:image/png;base64,"+png.toString("base64"));await denied(stranger.image(one));
    await tick();assert.equal(wire.moderations.mock.calls.length,calls+1);
    for(const risk of ["medium","high"]){
      wire.controls.risk=risk;wire.controls.label="risky";const id=await enqueue();calls=wire.moderations.mock.calls.length;
      await tick();assert.equal(await status(id),"rejected");await denied(owner.image(id));assert.equal(wire.moderations.mock.calls.length,calls+1);
    }
    wire.controls.risk="none";wire.controls.label="nonLabel";const uncertain=await enqueue();wire.controls.loseReview=true;
    calls=wire.moderations.mock.calls.length;await tick();assert.equal(await status(uncertain),"review_unknown");await tick();assert.equal(wire.moderations.mock.calls.length,calls+1);
    wire.controls.loseReview=false;
    const revoked=await enqueue();assert.equal((await owner.revoke(revoked)).state,"revoked");calls=wire.moderations.mock.calls.length;await tick();assert.equal(wire.moderations.mock.calls.length,calls);
    const missingAck=await enqueue(),nPuts=()=>oss.calls.filter(c=>c.method==="PUT"&&c.key.includes(missingAck)&&!c.key.includes("quarantine")).length;
    calls=wire.moderations.mock.calls.length;oss.controls.losePutResponse=true;await assert.rejects(tick());oss.controls.losePutResponse=false;
    assert.equal(await status(missingAck),"publishing");assert.equal(nPuts(),1);
    await admin.query("update ido_personal_photo.work set next_attempt=clock_timestamp()-interval '1 second' where photo=$1",[missingAck]);await tick();
    assert.equal(await status(missingAck),"available");assert.equal(wire.moderations.mock.calls.length,calls+1);assert.equal(nPuts(),1);
    const ledger=await admin.query<{state:string;decision:string|null;charged:boolean}>(`select r.state,r.decision,exists(
      select from ai_operations.calls c where c.capability='review' and c.scope=r.scope_hash and c.intent=r.data_id and c.fingerprint=r.input_sha256) charged
      from ai_agent_safety_reviews r where r.scope_hash=$1 and r.purpose='personal_photo'`,[provider.scopeHash]);
    assert.equal(ledger.rows.length,5);assert(ledger.rows.every(row=>row.charged));
    assert.deepEqual(ledger.rows.filter(row=>row.state==="completed").map(row=>row.decision).sort(),["allow","allow","block","review"]);
    assert.equal(ledger.rows.filter(row=>row.state==="uncertain"&&row.decision===null).length,1);
    await denied(stranger.revoke(one));assert.equal((await owner.revoke(one)).state,"revoked");await denied(owner.image(one));
    await assert.rejects(web.query("select * from ai_agent_safety_reviews limit 0"),{code:"42501"});
    await assert.rejects(web.query("select ido_personal_photo.claim()"),{code:"42501"});
    await assert.rejects(worker.query("update ai_personal_try_on_media set state='available' where false"),{code:"42501"});
  }finally{
    if(oldBinding)await admin.query(`update ai_operations.bindings set scope=$1,policy_sha256=$2,acceptance_data_id=$3
      where capability='review' and scope=$4 and acceptance_data_id=$5`,[oldBinding.scope,oldBinding.policy_sha256,oldBinding.acceptance_data_id,provider.scopeHash,probe]);
    await admin.query("update ido_agent_output.config set storage=$1 where singleton",[oldStorage]);await admin.query("update ai_operations.settings set enabled=$1",[oldEnabled]);
    host.closeAllConnections();await new Promise<void>(done=>host.close(()=>done()));storage.close();
  }
}

