import {randomUUID} from "node:crypto";
import {createServer} from "node:http";
import type {AddressInfo} from "node:net";
import {expect} from "vitest";
import type {Database} from "../../server/core/database.ts";
import {initializeRequestContext,sendError} from "../../server/api/http.mjs";
import {createPostgresDesignerRepository} from "../../server/storage/postgres/designer-session-repository.ts";
import {verifyAgentProcessLogin} from "../../server/candidates/agent-scheduler-binding.ts";
import {decodeTask} from "../../apps/mobile/src/shared/ai/agentClient/decoder.ts";
import {createAgentAppRuntime} from "../../server/candidates/agent-app-runtime.ts";
import {createAgentAppResourceFactory} from "../../server/candidates/agent-app-resources.ts";
import {loadAgentAppHostConfiguration} from "../../server/candidates/agent-app-configuration.ts";
import {loadAgentAppResourceConfiguration} from "../../server/candidates/agent-app-resource-configuration.ts";
import {designerFingerprint} from "../../server/context/designer-session.ts";
import {agentAppResourceFixture} from "./agent-app-resources.ts";
import {agentAppHostEnvironment} from "./agent-app-host.ts";
import {createPostgresDesignerReferenceRepository} from "../../server/storage/postgres/designer-reference-repository.ts";
import {createDesignerReferenceService} from "../../server/orchestration/designer-reference-service.ts";
import {createMaterialRepository} from "../../server/storage/postgres/creative-material-repository.ts";
import {createCreativeMaterialService} from "../../server/orchestration/creative-material-service.ts";
import {designerGuide} from "./designer-guide.ts";

export async function checkDesignerWebHttp(owner:Database,web:Database,ownerUrl:string,webUrl:string,user:string,issuer:string,stage:"free"|"paid",worker:Database,workerRole:string,fundingSchema:"0149"|"experience-inactive"|"experience"){
  const bound=await owner.query<{scope:string}>("select scope from ai_operations.bindings where capability='dialogue'");
  const fixture=agentAppResourceFixture(webUrl,issuer),allowance={id:bound.rows[0]?.scope??randomUUID(),maximumCalls:10,dailyUserLimit:10,expiresAt:new Date(Date.now()+600000).toISOString()};
  const model="local-dialogue",provider="synthetic",calls={external:0};
  const stop=async():Promise<never>=>{calls.external++;throw Error("Unexpected external request");};
  const preflight=async()=>{};
  const session=randomUUID(),turn=randomUUID(),authorization="Bearer "+fixture.token(user);
  const ledger=async()=>(await owner.query(`select
    (select count(*)::int from ai_designer_sessions where id=$1) sessions,
    (select count(*)::int from ai_designer_turns where id=$2) turns,
    (select count(*)::int from ai_operations.calls where intent=$2::uuid::text) reservations,
    (select count(*)::int from ai_generation_jobs where id=$2) images`,[session,turn])).rows[0];
  const empty={sessions:0,turns:0,reservations:0,images:0};
  const previous=process.env.WEB_CONSUMER_IDENTITY_SYNC;
  const jwtBody={idempotencyKey:session,template:{id:"jacket",title:"夹克",productType:"服装"},attributes:{}};
  const turnBody={idempotencyKey:turn,expectedVersion:1,message:"设计一件灰色夹克",attributes:{},generation:{expectedPriceVersion:"synthetic-price"}};
  async function tryRole(connection:string,mode:"restricted-v1"|"legacy",readReceipts=false){
    process.env.WEB_CONSUMER_IDENTITY_SYNC=mode;
    const config={...fixture.environment,DATABASE_URL:connection};
    const input=loadAgentAppResourceConfiguration(config),policy={provider:"synthetic",model:"synthetic",credits:2,priceVersion:"synthetic-price",dispatchTtlSeconds:600,undeliveredPolicy:"release_undelivered_v1" as const};
    const policies={creative:{...policy,scopeHash:input.creative.scopeHash},display:{...policy,scopeHash:input.display.scopeHash}};
    const host=loadAgentAppHostConfiguration(agentAppHostEnvironment(policies));
    const ports={review:{review:stop,preflight},issuer:{issue:stop,preflight},models:{resolve:stop,preflight}};
    const resources=await createAgentAppResourceFactory({environment:config,services:ports,transports:{...fixture.transports,agent:stop,designer:stop}})(host);
    if(mode==="restricted-v1")await verifyAgentProcessLogin(resources.database,{mode:"external",release:"a".repeat(40),database:new URL(webUrl).pathname.slice(1),role:workerRole});
    const errors:Array<{code?:string;message:string}>=[];
    const designerReferences=createDesignerReferenceService({repository:createPostgresDesignerReferenceRepository(resources.database),storage:resources.storage,catalog:stop,origin:"https://fixture.example",ttlMs:60000});
    const materials=createCreativeMaterialService({repository:createMaterialRepository(resources.database,"https://fixture.example"),
      store:{sign:stop,read:stop,write:stop,remove:stop},privateStorage:resources.storage,publicBase:"https://fixture.example"});
    const runtime=createAgentAppRuntime({...resources,workerId:host.workerId,policies,operationsEnabled:true,designerReferences,materials,
      designer:{generationEnabled:true,generationFlowEnabled:true,allowance,operationsEnabled:true,
        engine:{guideConfigured:true,guideProvider:provider,guideModel:model,guide:async()=>{calls.external++;return designerGuide();}}}});
    const http=createServer((req,res)=>{initializeRequestContext(req,res);void (async()=>{
      try{for(const route of runtime.routes)if(await route({req,res,url:new URL(req.url!,"http://127.0.0.1")}))return;res.writeHead(404).end();}
      catch(err){if(err instanceof Error)errors.push({code:"code" in err?String(err.code):undefined,message:err.message});sendError(res,err);}
    })();});
    try{
      await new Promise<void>(resolve=>http.listen(0,"127.0.0.1",resolve));
      const base="http://127.0.0.1:"+(http.address() as AddressInfo).port+"/api/ai/designer/sessions";
      const post=(path:string,body:unknown,bearer:string)=>fetch(base+path,{method:"POST",headers:{authorization:bearer,"content-type":"application/json","X-IDO-Agent-Billing":"1"},body:JSON.stringify(body)});
      if(readReceipts){
        const manual=randomUUID(),directionTurn=randomUUID(),selection=randomUUID(),concept="direction-blue";
        const manualSession=await post("",{...jwtBody,idempotencyKey:manual},authorization);expect(manualSession.status).toBe(201);
        const request=await post("/"+manual+"/turns",{...turnBody,idempotencyKey:directionTurn,generation:{expectedPriceVersion:"synthetic-price",directions:true}},authorization);
        expect(request.status).toBe(202);
        const workerRepository=createPostgresDesignerRepository(worker,true,true);
        await owner.query(`insert into ai_operations.bindings(capability,scope,policy_sha256,acceptance_data_id)
          values('image','synthetic-image',repeat('c',64),null),('vision','synthetic-vision',repeat('c',64),null),('review','synthetic-review',repeat('c',64),repeat('d',64))
          on conflict(capability) do nothing`);
        await owner.query("update ai_credit_accounts set available_credits=20,active_limit=8 where user_id=$1",[user]);
        if(fundingSchema==="experience"){
          const policy={daily:{total:1},reset:{hour:0,timezone:"Asia/Shanghai"},protection:{concurrent:8,requestsPerMinute:10,cooldownSeconds:0},
            purchase:{enabled:false,minimumPaidFen:100,creation:0,display:0,monthlyOrderCap:4,expiresDays:7}};
          await owner.query("insert into ai_experience_policy.releases(version,policy,effective_at,actor,reason) values(1,$1,clock_timestamp(),$2,'Synthetic HTTP funding')",[JSON.stringify(policy),user]);
        }
        const scope=input.creative.scopeHash;
        const autoNotes=new Set<string>();
        for(let i=0;i<10;i++){
          const next=await workerRepository.claim(allowance,provider,model);if(!next)break;
          expect(next.userId).toBe(user);
          const guide=designerGuide(),blue={...designerGuide("深蓝色").concepts[0]!,id:concept};
          await workerRepository.finish(next,next.id===directionTurn?{...guide,concepts:[...guide.concepts,blue]}:guide);
          autoNotes.add(next.id);
        }
        expect(autoNotes.has(turn)).toBe(true);expect(autoNotes.has(directionTurn)).toBe(true);
        for(let i=0;i<5;i++){if(!await workerRepository.continueGeneration({allowanceId:allowance.id,provider,model,scopeHash:scope,generationEnabled:true},
          async()=>{throw Error("Independent scheduler may only use the fixed database action");}))break;}
        expect((await owner.query("select state,failure_code from designer_generation.intents where id=$1",[turn])).rows).toEqual([{state:"admitted",failure_code:null}]);
        expect((await owner.query("select state,task_id from designer_generation.intents where id=$1",[directionTurn])).rows).toEqual([{state:"needs_clarification",task_id:null}]);
        const baseTask=base.replace("/designer/sessions","/agent-tasks");
        const getTask=async(id:string,projectId:string)=>{
          const res=await fetch(baseTask+"/"+id,{headers:{authorization,"X-IDO-Agent-Billing":"1"}});
          expect(res.status,JSON.stringify(errors)).toBe(200);
          return decodeTask(await res.json(),{id,projectId,agent:"creative"});
        };
        const auto=await getTask(turn,session);
        expect(auto.billing).toMatchObject({priceVersion:"synthetic-price",credits:2});
        const chosen=await post("/"+manual+"/generate",{idempotencyKey:selection,expectedVersion:2,expectedPriceVersion:"synthetic-price",conceptId:concept},authorization);
        expect(chosen.status,JSON.stringify(errors)).toBe(202);
        const received=decodeTask((await chosen.json()).item,{id:selection,projectId:manual,agent:"creative"});
        expect(received).toEqual(await getTask(selection,manual));
        const activeFunding=fundingSchema==="experience";
        for(const [task,source] of [[auto,"daily"],[received,"credits"]] as const){
          expect(task.billing.failurePolicy).toBe(activeFunding?"delivered":undefined);
          expect(task.billing.funding).toEqual(activeFunding?{source,reservedCredits:source==="credits"?2:0,chargedCredits:0}:undefined);
        }
        const persisted=await owner.query("select to_jsonb(j)->>'billing_failure_policy' failure_policy,c.credits,c.status from ai_generation_jobs j join ai_credit_reservations c on c.generation_id=j.id and c.user_id=j.user_id where j.id=any($1::uuid[]) order by j.id",[[turn,selection]]);
        expect(persisted.rows).toEqual(Array.from({length:2},()=>({failure_policy:activeFunding?"delivered":fundingSchema==="0149"?null:"provider_invoked",credits:2,status:"reserved"})));
        const account=await owner.query<{available_credits:number}>("select available_credits from ai_credit_accounts where user_id=$1",[user]);
        expect(account.rows).toEqual([{available_credits:activeFunding?18:16}]);
        const stranger=await fetch(baseTask+"/"+selection,{headers:{authorization:"Bearer "+fixture.token(randomUUID())}});
        expect(stranger.status).toBe(404);
        expect((await owner.query("select count(*)::int n from ai_credit_reservations where generation_id=any($1::uuid[])",[[turn,selection]])).rows).toEqual([{n:2}]);
        return {create:manualSession.status,turn:request.status,errors,state:await ledger(),receipt:{
          mobileBilling:[auto.billing,received.billing],persisted:persisted.rows,balance:account.rows[0]!.available_credits,
          crossAccountStatus:stranger.status,selectedStatus:chosen.status}};
      }
      const unauth=await post("",jwtBody,"Bearer "+fixture.token(user,{aud:"wrong-audience"}));expect(unauth.status).toBe(401);
      const created=await post("",jwtBody,authorization),enqueued=await post("/"+session+"/turns",turnBody,authorization);
      if(stage==="paid" && mode==="restricted-v1" && enqueued.ok){
        const stranger=randomUUID(),foreignBearer="Bearer "+fixture.token(stranger);
        const read=(id:string,token:string)=>fetch(base+"/"+id,{headers:{authorization:token}});
        expect((await read(session,authorization)).status).toBe(200);expect((await read(session,foreignBearer)).status).toBe(404);
        expect((await post("/"+session+"/turns",{...turnBody,idempotencyKey:randomUUID()},foreignBearer)).status).toBe(404);
        expect((await post("/"+session+"/turns",{...turnBody,message:"改为蓝色"},authorization)).status).toBe(409);
        const repeated=await Promise.all([1,2].map(()=>post("/"+session+"/turns",turnBody,authorization)));
        for(const replay of repeated){expect(replay.status).toBe(202);expect((await replay.json()).replayed).toBe(true);}
        const supplement=randomUUID(),plainTurn=randomUUID(),otherTurn=randomUUID(),shop=randomUUID(),product=randomUUID(),category=randomUUID();
        await owner.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Fixture shop',$3,'merchant','active',now()+interval '1 day')",[shop,stranger,shop]);
        await owner.query("insert into product_categories(id,name,slug) values($1,$2,$3)",[category,"夹克-"+category,category]);
        await owner.query("insert into products(id,store_id,category_id,name,category,status,base_price,cover_url) values($1,$2,$3,'夹克',$4,'active',10,'https://fixture.example/shirt.png')",[product,shop,category,"夹克-"+category]);
        expect((await post("",{...jwtBody,idempotencyKey:supplement,template:{id:product,productId:product,title:"unused",productType:"unused"}},authorization)).status).toBe(201);
        const repo=createMaterialRepository(owner,"https://fixture.example");
        const asset=async(actor:string)=>{const item=await repo.reserve(actor,{name:"纹样",byteLength:64,contentType:"image/png",md5:"1".repeat(32)},randomUUID());await repo.ready(actor,item.id,"4".repeat(64));return item.id;};
        const mine=await asset(user),other=await asset(stranger);
        const plain={idempotencyKey:plainTurn,expectedVersion:1,message:"仅咨询版型",attributes:{},referenceMaterialIds:[mine]};
        const submit=(body:unknown)=>post("/"+supplement+"/turns",body,authorization);
        expect((await submit({...plain,referenceMaterialIds:[other]})).status).toBe(404);
        await owner.query("update products set brand_rights_current=false where id=$1",[product]);
        expect((await submit(plain)).status).toBe(404);await owner.query("update products set brand_rights_current=true where id=$1",[product]);
        expect((await submit({...plain,idempotencyKey:otherTurn,generation:{expectedPriceVersion:"stale"}})).status).toBe(409);
        await owner.query("update ai_operations.settings set enabled=false where singleton");
        expect((await submit(plain)).status).toBe(503);
        await owner.query("update ai_operations.settings set enabled=true,dialogue_limit=0 where singleton");
        expect((await submit(plain)).status).toBe(429);
        expect((await owner.query("select count(*)::int n from ai_operations.calls where intent=any($1::text[])",[[plainTurn,otherTurn]])).rows[0]).toEqual({n:0});
        await owner.query("update ai_operations.settings set dialogue_limit=10000 where singleton");
        const attempts=await Promise.all([submit(plain),submit(plain)]);expect(attempts.map(res=>res.status)).toEqual([202,202]);
        const replayed=await Promise.all(attempts.map(async res=>(await res.json()).replayed));expect(replayed.sort()).toEqual([false,true]);
        const stored=await owner.query("select user_id,input->'referenceMaterialIds' refs,input->>'source' source from ai_designer_turns where id=$1",[plainTurn]);
        expect(stored.rows).toEqual([{user_id:user,refs:[mine],source:"verified_product"}]);
        expect((await owner.query("select count(*)::int n from designer_generation.intents where id=$1",[plainTurn])).rows).toEqual([{n:0}]);
        expect((await owner.query("select count(*)::int n from ai_operations.calls where intent=$1",[plainTurn])).rows).toEqual([{n:1}]);
        expect((await owner.query("select i.user_id,i.session_id,i.expected_price_version,q.scope_hash=i.scope_hash matching from designer_generation.intents i join ido_agent_runtime.designer_quote q on q.singleton where i.id=$1",[turn])).rows).toEqual([{user_id:user,session_id:session,expected_price_version:"synthetic-price",matching:true}]);
      }
      return {create:created.status,turn:enqueued.status,errors,state:await ledger()};
    }finally{http.closeAllConnections();await new Promise<void>(resolve=>http.close(()=>resolve()));await resources.close();}
  }
  try{
    await owner.query("insert into ai_designer_allowances(id,maximum_calls,expires_at,daily_user_limit) values($1,10,$2,10) on conflict do nothing",[allowance.id,allowance.expiresAt]);
    await owner.query("insert into ai_operations.bindings(capability,scope,policy_sha256) values('dialogue',$1,$2) on conflict do nothing",[allowance.id,designerFingerprint({provider,model})]);
    await owner.query("update ai_operations.settings set enabled=true where singleton");
    const legacySupervision="select account_status,coalesce(to_jsonb(profiles)->>'account_domain','consumer') account_domain from profiles where id=$1";
    await expect(web.query(legacySupervision,[user])).rejects.toMatchObject({code:"42501"});
    await expect(web.query("select * from ai_credit_accounts where user_id=$1",[user])).rejects.toMatchObject({code:"42501"});
    expect(await ledger()).toEqual(empty);
    const restricted=await tryRole(webUrl,"restricted-v1");
    if(stage==="paid"){
      expect(restricted,restricted.errors.map(e=>e.code+" "+e.message).join("; ")).toMatchObject({create:201,turn:202,state:{sessions:1,turns:1,reservations:1,images:0}});
    }else{
      expect(restricted,JSON.stringify(restricted.errors)).toMatchObject({create:201,turn:500,state:{...empty,sessions:1}});
      expect(["42501","42883"]).toContain(restricted.errors.at(-1)?.code);
    }
    const baseline=await tryRole(ownerUrl,"legacy");
    expect(baseline,baseline.errors.map(e=>e.code+" "+e.message).join("; ")).toMatchObject({create:201,turn:202,state:{sessions:1,turns:1,reservations:1,images:0}});
    const completed=stage==="paid"?await tryRole(webUrl,"restricted-v1",true):undefined;
    expect(calls.external).toBe(0);
    return {restricted,baseline,receipt:completed?.receipt,externalCalls:calls.external};
  }finally{
    if(previous===undefined)delete process.env.WEB_CONSUMER_IDENTITY_SYNC;else process.env.WEB_CONSUMER_IDENTITY_SYNC=previous;
    fixture.close();
  }
}
