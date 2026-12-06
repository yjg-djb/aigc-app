import {specialistFundingRound} from "./specialist-funding-check.ts";
import {seedPersonalVehicle,personalVehiclePreviewPort} from "./personal-vehicle-preview.ts";
import type {createAgentSafetyReviewService} from "../../server/orchestration/agent-safety-review-service.ts";
import {createAgentAppRuntime} from "../../server/candidates/agent-app-runtime.ts";
import type {AgentAppRuntimeOptions} from "../../server/candidates/agent-app-runtime.ts";
import {createWearableResources} from "../../server/candidates/wearable-resources.ts";
import {createVehicleProductResources} from "../../server/candidates/vehicle-product-resources.ts";
import {createAgentMediaService} from "../../server/orchestration/agent-app-media-service.ts";
import {createTryOnPersonMediaService} from "../../server/orchestration/try-on-person-media-service.ts";
import {createPostgresTryOnPersonMediaRepository} from "../../server/storage/postgres/try-on-person-media-repository.ts";
import {createTryOnMediaService} from "../../server/orchestration/try-on-media-service.ts";
import {createTryOnSourceGrantService} from "../../server/orchestration/try-on-source-grant-service.ts";
import {createPostgresTryOnSourceGrantRepository} from "../../server/storage/postgres/try-on-source-grant-repository.ts";
import {createTryOnCatalogImageReader} from "../../server/integrations/try-on-catalog-image.ts";
import {createPostgresPrivateResultRepository} from "../../server/storage/postgres/ai-private-result-repository.ts";
import {createHash,generateKeyPairSync,randomUUID,sign} from "node:crypto";
import {createServer} from "node:http";
import {readFileSync} from "node:fs";
import type {AddressInfo} from "node:net";
import {createJwtIdentityProvider} from "../../server/engines/identity-provider.ts";
import {expect} from "vitest";
import type {Database} from "../../server/core/database.ts";
import type {agentAppFixture} from "./agent-app-runtime.ts";
import {createDisplayVehicleReferenceService} from "../../server/orchestration/display-vehicle-reference-service.ts";
import {createDisplayVehicleRoutes} from "../../server/api/routes/display-vehicle-routes.ts";
import {sendError} from "../../server/api/http.mjs";
import {createDisplayVehicleCatalog,DEFAULT_VEHICLE_ID} from "../../server/orchestration/display-vehicle-catalog.ts";
import {createDisplayVehicleMaterialAdapter} from "../../server/orchestration/display-vehicle-material-adapter.ts";
import {savedWorkRetentionChecksum} from "../../server/storage/postgres/saved-work-retention-schema.ts";
import {createPostgresTryOnSourceRepository} from "../../server/storage/postgres/display-try-on-repository.ts";
import {createPostgresWearableSourceRepository} from "../../server/storage/postgres/wearable-source-repository.ts";
import {createMaterialRepository} from "../../server/storage/postgres/creative-material-repository.ts";
import {createPostgresAgentMediaRepository} from "../../server/storage/postgres/agent-app-media-repository.ts";
import {createPostgresVehicleProductAdmissionRepository} from "../../server/storage/postgres/vehicle-product-admission-repository.ts";

type Fixture=Awaited<ReturnType<typeof agentAppFixture>>;

function signedConsumers(){
  const keys=generateKeyPairSync("rsa",{modulusLength:2048}), issuer="https://vehicle.fixture.invalid";
  const identity=createJwtIdentityProvider({issuer,audience:"consumer",jwksUrl:issuer+"/keys",fetch:async()=>Response.json({keys:[{...keys.publicKey.export({format:"jwk"}),kid:"local",use:"sig",alg:"RS256"}]})});
  const segment=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString("base64url");
  const token=(sub:string)=>{const now=Math.floor(Date.now()/1000),input=segment({alg:"RS256",kid:"local"})+"."+segment({iss:issuer,aud:"consumer",sub,iat:now,exp:now+120});return input+"."+sign("RSA-SHA256",Buffer.from(input),keys.privateKey).toString("base64url");};
  return {identity,token};
}

export async function vehicleCatalogHttp(owner:Database,app:Database,fixture:Fixture,preflight:()=>Promise<void>){
  const material=randomUUID(),sha=createHash("sha256").update("local only").digest("hex");
  const {identity,token}=signedConsumers();
  await owner.query(`insert into creative_materials(id,owner_id,name,content_type,byte_length,md5,sha256,object_key,idempotency_key,fingerprint,public_url,state)
    values($1,$2,'Synthetic','image/png',99,repeat('a',32),$3,$4,$1,'test',$5,'ready')`,[material,fixture.userId,sha,"local/"+material,"https://synthetic.invalid/"+material]);
  const bytes=readFileSync("server/assets/display-reference/default-electric-fastback-v1.png");
  const catalog=createDisplayVehicleCatalog({origin:"https://synthetic.invalid",bytes,assertViewer:createPostgresAgentMediaRepository(app).assertViewer,
    personal:createDisplayVehicleMaterialAdapter(createMaterialRepository(app),{async preview(){throw Error("This route cannot sign or publish images");}})});
  const route=createDisplayVehicleRoutes({catalog,preflight,authenticate:req=>identity.authenticate(req.headers.authorization)});
  const server=createServer((req,res)=>{void route({req,res,url:new URL(req.url!,"http://localhost")}).then(done=>{if(!done){res.statusCode=404;res.end();}}).catch(e=>sendError(res,e));});
  try{
    await new Promise<void>(done=>server.listen(0,"127.0.0.1",done));
    const base="http://127.0.0.1:"+(server.address() as AddressInfo).port+"/api/ai/display-vehicles";
    const headers={authorization:"Bearer "+await token(fixture.userId)},foreign={authorization:"Bearer "+await token(fixture.foreign)};
    expect((await fetch(base)).status).toBe(401);
    const list=await fetch(base,{headers});expect(list.status).toBe(200);
    const items=(await list.json()).items;expect(items).toHaveLength(1);expect(items[0].id).toBe(DEFAULT_VEHICLE_ID);
    const image=await fetch(new URL(items[0].contentPath,base));expect(image.status).toBe(200);
    expect(createHash("sha256").update(Buffer.from(await image.arrayBuffer())).digest("hex")).toBe(items[0].sha256);
    const mine=await fetch(base+"/"+material,{headers});expect(mine.status).toBe(200);
    expect(await mine.json()).toEqual({id:material,revision:sha,sha256:sha});
    expect((await fetch(base+"/"+material,{headers:foreign})).status).toBe(404);
    await owner.query("update creative_materials set state='revoked' where id=$1",[material]);
    expect((await fetch(base+"/"+material,{headers})).status).toBe(404);
    await expect(app.query("select object_key from creative_materials limit 0")).rejects.toMatchObject({code:"42501"});
    expect((await app.query("select * from ido_agent_runtime.owned_material($1)",[material])).rows).toEqual([]);
  }finally{await new Promise<void>(done=>server.close(()=>done()));}
}

export const specialistQuote=Object.freeze({credits:1,provider:"direct-ark",model:"doubao-seedream-5-0-pro-260628",priceVersion:"ai-staging-20260913-v2",dispatchTtlSeconds:60});

export async function compareSpecialistAdmissions(owner:Database,app:Database,worker:Database,fixture:Fixture,display:AgentAppRuntimeOptions["display"],creative:AgentAppRuntimeOptions["creative"],sourceId:string,workerPorts:Pick<AgentAppRuntimeOptions,"review"|"displayArtifacts">&{photoReview:ReturnType<typeof createAgentSafetyReviewService>},complete:(id:string,mode:string)=>Promise<void>){
  const store=randomUUID(),category=randomUUID(),projectId=fixture.projectId,policy={...fixture.policies.display,...specialistQuote,scopeHash:display.submissionScope!};
  const user=fixture.userId,modelId=randomUUID(),scene="自然光",categoryName="测试专区-"+category.slice(0,8);
  await owner.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Local',$3,'merchant','active',clock_timestamp()+interval '1 day')",[store,fixture.foreign,store]);
  await owner.query("insert into product_categories(id,name,slug) values($1::uuid,$2,$1::uuid::text)",[category,categoryName]);
  async function favorite(type:string,slot?:string,selectedStore=store){
    const id=randomUUID();await owner.query(`insert into products(id,store_id,category_id,name,category,status,base_price,cover_url,catalog_attributes)
      values($1,$2,$3,$4,$5,'active',12,'https://catalog.synthetic.invalid/item.png',$6::jsonb)`,[id,selectedStore,category,type,categoryName,JSON.stringify({product_type:type,try_on_slot:slot})]);
    await owner.query("insert into product_favorites(user_id,product_id) values($1,$2)",[user,id]);
    return {source:"favorite" as const,id};
  }
  const top=await favorite("shirt","top"),bottom=await favorite("trousers","bottom"),ring=await favorite("戒指"),film=await favorite("车身改色膜");
  await compareSelections(owner,app,fixture,top.id,ring.id,film.id,category);
  const source=await createPostgresPrivateResultRepository(owner).authorize(user,sourceId);
  await createPostgresAgentMediaRepository(owner).approveModel({id:modelId,title:"Local fixture model",approvalRef:"local-approval",source});
  const request=(input:unknown)=>({idempotencyKey:randomUUID(),expectedPriceVersion:policy.priceVersion,input});
  const applications=[
    {root:"/api/ai/agent-tasks",post:"display",body:request({mode:"try_on",projectId,modelId,scene,items:[{...top,slot:"top"},{...bottom,slot:"bottom"}]})},
    {root:"/api/ai/wearable",post:"tasks",body:request({mode:"wearable_v1",projectId,modelId,scene,view:"hand",overallGenerationId:null,items:[{...ring,slot:"hand"}]})},
    {root:"/api/ai/vehicle-product",post:"tasks",body:request({mode:"vehicle_product_v1",projectId,scene,item:film,vehicle:{id:DEFAULT_VEHICLE_ID,sha256:"52596ff0755cc947afc0c61d46c112404a45c86a670ac3b12c852e1bd17d8f4d",revision:"default-electric-fastback-v1"}})},
  ];
  const {identity,token}=signedConsumers(), original=fixture.runtimeOptions();
  const settings={origin:"https://synthetic.invalid",pathPrefix:"",ttlMs:180000}, storage=fixture.object.storage;
  const localCar=await seedPersonalVehicle(owner,user);
  function createRoleRuntime(db:Database,extra:Partial<AgentAppRuntimeOptions>={}){
    const models=createPostgresAgentMediaRepository(db),media=createAgentMediaService(models,storage,{...settings,timeoutMs:5000});
    const unavailable=()=>{throw Error("No upstream review or write is authorized by this local fixture");};
    const personal=createTryOnPersonMediaService(createPostgresTryOnPersonMediaRepository(db),
      {...storage,writeApproved:unavailable},{scopeHash:workerPorts.photoReview.scopeHash,policyVersion:workerPorts.photoReview.policyVersion,reviewPersonal:unavailable},
      {retentionMs:86400000,uploadTtlMs:900000,consentVersion:"personal-try-on-v1",readTtlMs:180000});
    const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=","base64");
    const catalogReader=createTryOnCatalogImageReader(["https://catalog.synthetic.invalid"],async url=>{
      if(String(url)!=="https://catalog.synthetic.invalid/item.png")throw Error("Unexpected external catalog call");
      return new Response(png,{headers:{"Content-Type":"image/png","Content-Length":String(png.length)}});
    });
    const carCatalog=createDisplayVehicleCatalog({origin:settings.origin,bytes:readFileSync("server/assets/display-reference/default-electric-fastback-v1.png"),
      assertViewer:models.assertViewer,personal:createDisplayVehicleMaterialAdapter(createMaterialRepository(db),personalVehiclePreviewPort(db,localCar))});
    const vehicles=createDisplayVehicleReferenceService(carCatalog.repository,carCatalog.issuer);
    const shared={database:db,storage,media,models,personal,vehicles,catalog:catalogReader,...settings};
    const sources=createPostgresTryOnSourceRepository(db,{vehicleProducts:true});
    const imageMedia=createTryOnMediaService({...shared,inspect:sources.inspect,issueSourceGrant:(...args)=>grants.issue(...args)});
    const grants=createTryOnSourceGrantService({repository:createPostgresTryOnSourceGrantRepository(db),inspect:sources.inspect,readSource:imageMedia.readSource,ttlMs:settings.ttlMs});
    return createAgentAppRuntime({...original,...extra,database:db,creative,creativeArtifacts:{...original.creativeArtifacts,scopeHash:creative.submissionScope!},tryOnV2Enabled:true,operationsEnabled:true,display,policies:{creative:{...original.policies.creative,scopeHash:creative.submissionScope!},display:policy},
      models:media.models,issuer:media.issuer,authenticate:req=>identity.authenticate(req.headers.authorization),
      tryOn:{sources,personal,media:imageMedia,sourceGrants:grants},wearable:createWearableResources(shared),vehicleProduct:createVehicleProductResources(shared)});
  }
  const runtime=createRoleRuntime(app),scheduled=createRoleRuntime(worker,workerPorts);
  const server=createServer((req,res)=>{void(async()=>{try{
    for(const route of runtime.routes)if(await route({req,res,url:new URL(req.url!,"http://localhost")}))return;
    res.statusCode=404;res.end();
  }catch(err){sendError(res,err);}})();});
  const previous=process.env.WEB_CONSUMER_IDENTITY_SYNC;
  process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";
  try{
    await new Promise<void>(done=>server.listen(0,"127.0.0.1",done));
    const base="http://127.0.0.1:"+(server.address() as AddressInfo).port;
    async function http(path:string,body?:unknown,who=user){
      const res=await fetch(base+path,{method:body===undefined?"GET":"POST",headers:{"content-type":"application/json",authorization:"Bearer "+token(who)},...(body===undefined?{}:{body:JSON.stringify(body)})});
      const data=await res.json();return {status:res.status,data};
    }
    const assertDeliveredFunding=await specialistFundingRound(owner,user,1);
    const generated=applications.map(a=>({...a,body:{...a.body,idempotencyKey:randomUUID()}}));
    const generatedKeys=generated.map(a=>a.body.idempotencyKey);
    await owner.query("update ai_agent_app_tasks set next_check_at=clock_timestamp()+interval '1 hour' where next_check_at is not null");
    for(const entry of generated){
      const submitted=await http(entry.root+"/"+entry.post,entry.body);expect(submitted.status,JSON.stringify(submitted)).toBe(202);
    }
    await assertDeliveredFunding(generatedKeys,"reserved");
    async function runScheduler(){
      try{await scheduled.scheduler.runOnce();}catch(cause){
        const why=(e:unknown):string=>e instanceof AggregateError?e.errors.map(why).join(" | "):e instanceof Error?[e.message,(e as {where?:string}).where,e.stack?.split("\n").find(s=>s.includes("/server/"))].filter(Boolean).join(" @ "):String(e);
        throw Error(why(cause),{cause});
      }
    }
    for(let i=0;i<3;i++)await runScheduler();
    const originalJobs=await owner.query<{generation_id:string;task_id:string;request_body:string;state:string;kind:string;operation:string}>(
      "select s.generation_id,s.task_id,s.request_body,s.state,j.input#>>'{display_agent,mode}' kind,up.operation from ai_display_agent_submissions s join ai_generation_jobs j on j.id=s.generation_id join agent_runtime_tasks up on up.id=s.task_id where s.generation_id=any($1::uuid[])",[generatedKeys]);
    expect(originalJobs.rows).toHaveLength(3);
    for(const row of originalJobs.rows){
      expect(row.state).toBe("bound");expect(row.operation).toBe("presentation.create");
      await complete(row.task_id,row.kind);
    }
    await owner.query("update ai_agent_app_tasks set next_check_at=clock_timestamp()-interval '1 second' where generation_id=any($1::uuid[])",[generatedKeys]);
    for(let i=0;i<3;i++)await runScheduler();
    const delivered=await owner.query("select j.user_id,j.status,r.status charge,r.credits,p.generation_id from ai_generation_jobs j join ai_credit_reservations r on r.generation_id=j.id join ai_private_results p on p.generation_id=j.id where j.id=any($1::uuid[])",[generatedKeys]);
    expect(delivered.rows).toHaveLength(3);
    for(const row of delivered.rows)expect(row).toMatchObject({user_id:user,status:"completed",charge:"charged",credits:1});
    await assertDeliveredFunding(generatedKeys,"consumed");
    const assertExpiredFunding=await specialistFundingRound(owner,user,2);
    const terms={priceVersion:policy.priceVersion,credits:policy.credits,dispatchTtlSeconds:policy.dispatchTtlSeconds,undeliveredPolicy:policy.undeliveredPolicy};
    const tests=applications.map(a=>a.body.idempotencyKey);
    for(const appCase of applications){
      const {root,post,body}=appCase,key=body.idempotencyKey;
      const saved={version:1,accountId:user,agent:"display",terms,body};
      const save=await http(root+"/drafts",saved);expect(save.status,JSON.stringify(save)).toBe(200);
      const listed=await http(root+"/drafts");expect(JSON.stringify(listed.data)).toContain(key);
      const invisible=await http(root+"/drafts",undefined,fixture.foreign);expect(JSON.stringify(invisible.data)).not.toContain(key);
      const url=root+"/drafts/"+key+"/submit";
      const denied=await http(url,{},fixture.foreign);expect(denied.status).toBe(404);
      const results=await Promise.all([http(url,{}),http(url,{})]);expect(results.map(x=>x.status),JSON.stringify(results)).toEqual([202,202]);
      expect(results.map(x=>x.data.replayed).sort()).toEqual([false,true]);
      const replay=await http(root+"/"+post,body);expect(replay.status,JSON.stringify(replay)).toBe(202);expect(replay.data.replayed).toBe(true);
      const changed=await http(root+"/"+post,{...body,input:{...body.input as object,scene:"changed"}});expect(changed.status).toBe(409);
      if(root!=="/api/ai/agent-tasks"){
        expect((await http(root+"/tasks/"+key+"/source")).status).toBe(200);
        expect((await http(root+"/tasks/"+key+"/source",undefined,fixture.foreign)).status).toBe(404);
      }
    }
    await assertExpiredFunding(tests,"reserved");
    const receipts=await owner.query("select r.status,r.credits::int credits,j.user_id from ai_credit_reservations r join ai_generation_jobs j on j.id=r.generation_id where j.id=any($1::uuid[])",[tests]);
    expect(receipts.rows).toEqual(tests.map(()=>({status:"reserved",credits:policy.credits,user_id:user})));
    const sample=applications[2]!;
    await owner.query("update ai_operations.settings set enabled=false");
    try{const refused=await http(sample.root+"/tasks",{...sample.body,idempotencyKey:randomUUID()});expect(refused.status,JSON.stringify(refused)).toBe(503);}
    finally{await owner.query("update ai_operations.settings set enabled=true");}
    const expired=await http(sample.root+"/tasks",{...sample.body,expectedPriceVersion:"retired",idempotencyKey:randomUUID()});expect(expired.status).toBe(409);
    const foreign=await http(sample.root+"/tasks",{...sample.body,idempotencyKey:randomUUID()},fixture.foreign);expect(foreign.status).toBe(404);
    await expect(app.query("update ai_credit_accounts set available_credits=0 where false")).rejects.toMatchObject({code:"42501"});
    await expect(app.query("select ido_agent_runtime.reserve_generation_funding($1,$2,1,'display')",[user,randomUUID()])).rejects.toMatchObject({code:"42501"});
    const expiredStore=randomUUID();
    await owner.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Expired synthetic seller',$3,'merchant','active',clock_timestamp()-interval '1 minute')",[expiredStore,user,expiredStore]);
    const expiredFilm=await favorite("车身改色膜",undefined,expiredStore);
    const expiredSource=await http(sample.root+"/tasks",{...sample.body,input:{...sample.body.input as object,item:expiredFilm},idempotencyKey:randomUUID()});
    expect(expiredSource.status).toBe(404);
    const remaining=(await owner.query<{ms:number}>("select ceil(greatest(extract(epoch from max(dispatch_expires_at)-clock_timestamp()),0)*1000)::integer ms from ai_agent_app_tasks where generation_id=any($1::uuid[])",[tests])).rows[0]!.ms;
    await new Promise(resolve=>setTimeout(resolve,remaining+100));
    await worker.query("select ido_agent_jobs.expire_dispatches('display',$1)",[policy.scopeHash]);
    const released=await owner.query("select r.status,t.reason from ai_credit_reservations r join ai_agent_app_terminations t using(generation_id) where r.generation_id=any($1::uuid[])",[tests]);
    expect(released.rows).toEqual(tests.map(()=>({status:"released",reason:"dispatch_expired"})));
    await assertExpiredFunding(tests,"released");
    const signalled=new AbortController().signal, png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=","base64");
    const oldPhotoService=createTryOnPersonMediaService(createPostgresTryOnPersonMediaRepository(owner),storage,workerPorts.photoReview,
      {retentionMs:86400000,uploadTtlMs:900000,consentVersion:"personal-try-on-v1",readTtlMs:180000});
    const origRequest={idempotencyKey:randomUUID(),sha256:createHash("sha256").update(png).digest("hex"),byteLength:png.length,contentType:"image/png",consent:{accepted:true,version:"personal-try-on-v1",purpose:"personal_try_on"}};
    const ownedBase="/api/ai/try-on/person-photos";
    const begin=await http(ownedBase,origRequest),repeated=await http(ownedBase,origRequest);
    expect(begin.status,JSON.stringify(begin)).toBe(200);expect(begin.data.state).toBe("uploading");expect(repeated.data.id).toBe(begin.data.id);
    const begun=ownedBase+"/"+begin.data.id;
    expect((await http(begun,undefined,fixture.foreign)).status).toBe(404);
    const up=await fetch(base+begun+"/upload",{method:"POST",body:png,headers:{authorization:"Bearer "+token(user),"content-type":"image/png"}});
    expect(up.status).toBe(200);
    const [first,second]=await Promise.all([http(begun+"/complete",{}),http(begun+"/complete",{})]);
    expect([first.data.state,second.data.state]).toEqual(["reviewing","reviewing"]);
    await expect(app.query("select * from ido_personal_photo.claim()")).rejects.toMatchObject({code:"42501"});
    await expect(app.query("update ai_agent_safety_reviews set decision='allow' where false")).rejects.toMatchObject({code:"42501"});
    expect((await http(begun+"/revoke",{},fixture.foreign)).status).toBe(404);
    expect((await http(begun+"/revoke",{})).data.state).toBe("revoked");
    expect((await worker.query("select ido_personal_photo.claim() entry")).rows[0]?.entry).toBeNull();
    const photo=await oldPhotoService.begin(user,{idempotencyKey:randomUUID(),sha256:createHash("sha256").update(png).digest("hex"),byteLength:png.length,
      contentType:"image/png",consent:{accepted:true,version:"personal-try-on-v1",purpose:"personal_try_on"}});
    await oldPhotoService.upload(user,photo.id,png,signalled);
    await oldPhotoService.complete(user,photo.id,signalled);
    const readExisting=createPostgresTryOnPersonMediaRepository(app);expect((await readExisting.get(user,photo.id)).state).toBe("available");
    await expect(readExisting.get(fixture.foreign,photo.id)).rejects.toMatchObject({code:"AI_PERSON_PHOTO_UNAVAILABLE"});
    async function serveOriginal(path:string,input:object){
      const body=request(input),receipt=await http(path,body);expect(receipt.status,JSON.stringify(receipt)).toBe(202);
      await runScheduler();
      const result=await owner.query<{task_id:string;mode:string;request_body:string}>(
        "select s.task_id,j.input#>>'{display_agent,mode}' mode,s.request_body from ai_display_agent_submissions s join ai_generation_jobs j on j.id=s.generation_id where s.state='bound' and j.id=$1",[body.idempotencyKey]);
      expect(result.rows).toHaveLength(1);
      await complete(result.rows[0]!.task_id,result.rows[0]!.mode);
      await owner.query("update ai_agent_app_tasks set next_check_at=clock_timestamp()-interval '1 second' where generation_id=$1",[body.idempotencyKey]);
      await runScheduler();
      const outcome=await owner.query("select j.status,c.status charge,p.sha256 from ai_generation_jobs j join ai_credit_reservations c on c.generation_id=j.id join ai_private_results p on p.generation_id=j.id where j.id=$1 and p.user_id=$2",[body.idempotencyKey,user]);
      expect(outcome.rows[0]).toMatchObject({status:"completed",charge:"charged"});
      return {id:body.idempotencyKey,wire:JSON.parse(result.rows[0]!.request_body)};
    }
    const bundle=await favorite("滑雪夹克与长裤两件套","outerwear_bottom");
    const worn=await serveOriginal("/api/ai/agent-tasks/display",{mode:"try_on",projectId,modelId:photo.id,scene,items:[{...bundle,slot:"outerwear_bottom"}]});
    expect(worn.wire.try_on.contract_version).toBe("try_on_v2");
    expect(new URL(worn.wire.try_on.person.asset.url).pathname).toBe("/api/ai/try-on/person-media/content");
    const ticket=new URL(worn.wire.try_on.person.asset.url);
    const livePhoto=await fetch(base+ticket.pathname+ticket.search);expect(livePhoto.status).toBe(200);
    expect(Buffer.from(await livePhoto.arrayBuffer()).equals(png)).toBe(true);
    expect((await http(ownedBase+"/"+photo.id+"/revoke",{})).data.state).toBe("revoked");
    expect((await fetch(base+ticket.pathname+ticket.search)).status).toBe(404);
    const earrings=await favorite("耳环"),jewelry={mode:"wearable_v1",projectId,modelId,scene,items:[{...ring,slot:"hand"},{...earrings,slot:"ear"}]};
    const overall=await serveOriginal("/api/ai/wearable/tasks",{...jewelry,view:"overall",overallGenerationId:null});
    const detail=await serveOriginal("/api/ai/wearable/tasks",{...jewelry,view:"hand",overallGenerationId:overall.id});
    expect(detail.wire.wearable.overall_anchor.content_sha256).toBeTruthy();
    const parentDigest=await owner.query("select sha256 from ai_private_results where generation_id=$1 and user_id=$2",[overall.id,user]);
    expect(detail.wire.wearable.overall_anchor.content_sha256).toBe(parentDigest.rows[0]?.sha256);
    const wrong=await http("/api/ai/wearable/tasks",request({...jewelry,view:"hand",overallGenerationId:worn.id}));
    expect(wrong.status).toBe(409);
    const personalCar=await serveOriginal("/api/ai/vehicle-product/tasks",{mode:"vehicle_product_v1",projectId,scene,item:film,
      vehicle:{id:localCar.id,revision:localCar.revision,sha256:localCar.sha256}});
    expect(personalCar.wire.vehicle_transfer.content_sha256).toBe(localCar.sha256);

  }finally{if(previous===undefined)delete process.env.WEB_CONSUMER_IDENTITY_SYNC;else process.env.WEB_CONSUMER_IDENTITY_SYNC=previous;await new Promise<void>(done=>server.close(()=>done()));}
}

async function compareSelections(owner:Database,ordinary:Database,fixture:Fixture,shirt:string,ring:string,film:string,category:string){
  const {userId,foreign}=fixture;
  const legacy=createPostgresTryOnSourceRepository(owner,{vehicleProducts:true});
  const now=createPostgresTryOnSourceRepository(ordinary,{vehicleProducts:true});
  const available=await now.inspect(userId,"favorite",shirt);
  expect(available.slot).toBe("top");expect(available).toEqual(await legacy.inspect(userId,"favorite",shirt));
  expect(await now.list(userId,"favorite")).toEqual(await legacy.list(userId,"favorite"));
  const saved=await legacy.list(userId,"work");
  expect(saved.items.length).toBeGreaterThan(0);
  await ordinary.run(async tx=>{
    await tx.query("select set_config('app.account_id',$1,true)",[userId]);
    const members=await tx.query("select id from ido_agent_runtime.source_members('work',$1)",[userId]);
    expect(members.rows.map(x=>x.id),"confirmed membership").toContain(saved.items[0]!.id);
    const record=await tx.query("select ido_agent_runtime.saved_display_source($1,$2) source",[saved.items[0]!.id,savedWorkRetentionChecksum]);
    expect(record.rows[0]?.source,"confirmed source").toMatchObject({storage_identity:fixture.object.storage.storageIdentity});
  });
  expect(await now.list(userId,"work")).toEqual(saved);
  expect(await now.displayProfile!(userId,"favorite",shirt)).toEqual(await legacy.displayProfile!(userId,"favorite",shirt));
  const before=createPostgresWearableSourceRepository(owner,{vehicleProducts:true}),after=createPostgresWearableSourceRepository(ordinary,{vehicleProducts:true});
  expect(await after.inspect(userId,"favorite",ring)).toEqual(await before.inspect(userId,"favorite",ring));
  expect(await after.list(userId,"favorite")).toEqual(await before.list(userId,"favorite"));
  const films=createPostgresVehicleProductAdmissionRepository(ordinary),oldFilms=createPostgresVehicleProductAdmissionRepository(owner);
  expect(await films.resolve(userId,{source:"favorite",id:film})).toEqual(await oldFilms.resolve(userId,{source:"favorite",id:film}));
  const cart=randomUUID();await owner.query("insert into cart_items(id,user_id,product_id,quantity,customization) values($1,$2,$3,1,'{}')",[cart,userId,shirt]);
  expect(await now.inspect(userId,"cart",cart)).toEqual(await legacy.inspect(userId,"cart",cart));
  await expect(now.inspect(foreign,"cart",cart)).rejects.toMatchObject({code:"AI_TRY_ON_SOURCE_UNAVAILABLE"});
  await expect(after.inspect(foreign,"favorite",ring)).rejects.toMatchObject({code:"AI_TRY_ON_SOURCE_UNAVAILABLE"});
  await expect(films.resolve(foreign,{source:"favorite",id:film})).rejects.toMatchObject({code:"AI_TRY_ON_SOURCE_UNAVAILABLE"});
  await owner.query("update product_categories set allows_products=false where id=$1",[category]);
  try{
    await expect(now.inspect(userId,"favorite",shirt)).rejects.toMatchObject({code:"AI_TRY_ON_SOURCE_UNAVAILABLE"});
    await expect(films.resolve(userId,{source:"favorite",id:film})).rejects.toMatchObject({code:"AI_TRY_ON_SOURCE_UNAVAILABLE"});
  }finally{await owner.query("update product_categories set allows_products=true where id=$1",[category]);}
  await expect(ordinary.query("select payload from policy_governance_resources limit 0")).rejects.toMatchObject({code:"42501"});
}
