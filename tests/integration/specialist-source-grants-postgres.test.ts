// @vitest-environment node
import {randomBytes,randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {afterAll,beforeAll,describe,it,expect} from "vitest";
import {agentAppFixture} from "../fixtures/agent-app-runtime.ts";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {aiExperienceReleaseMigrations} from "../../server/candidates/ai-experience-release-migrations.ts";
import {installDesignerGenerationSchema} from "../../server/storage/postgres/designer-generation-schema.ts";
import {installCreativeMaterialSchema} from "../../server/storage/postgres/creative-material-migration.ts";
import {installAiOperationsSchema} from "../../server/storage/postgres/ai-operations-schema.ts";
import {verifyAgentProcessLogin} from "../../server/candidates/agent-scheduler-binding.ts";
import {withAgentExecutionLease} from "../../server/candidates/agent-execution-lease.ts";
import {createPostgresAgentAppTaskRepository} from "../../server/storage/postgres/agent-app-task-repository.ts";
import {createPostgresWearableAdmissionRepository} from "../../server/storage/postgres/wearable-admission-repository.ts";
import {createPostgresVehicleProductAdmissionRepository} from "../../server/storage/postgres/vehicle-product-admission-repository.ts";
import {createPostgresTryOnSourceRepository} from "../../server/storage/postgres/display-try-on-repository.ts";
import {createPostgresWearableSourceRepository} from "../../server/storage/postgres/wearable-source-repository.ts";
import {createPostgresTryOnSourceGrantRepository} from "../../server/storage/postgres/try-on-source-grant-repository.ts";
import {createPostgresWearableSourceGrantRepository} from "../../server/storage/postgres/wearable-source-grant-repository.ts";
import {createSourceGrantService} from "../../server/orchestration/try-on-source-grant-service.ts";
import {tryOnSourceGrantHash,type GrantSourceIdentity} from "../../server/context/try-on-source-grant.ts";
import type {TryOnSource} from "../../server/context/display-try-on.ts";
import {DEFAULT_VEHICLE_ID} from "../../server/orchestration/display-vehicle-catalog.ts";
import {captureAgentAppCommand} from "../../server/context/agent-app-task.ts";

const url=process.env.IDO_AGENT_JOBS_TEST_URL, container=process.env.IDO_AGENT_JOBS_TEST_CONTAINER;
if (url && (new URL(url).hostname!=="127.0.0.1" || new URL(url).pathname!=="/agent_jobs_test" ||
    !/^ido-agent-jobs-[a-f0-9]{16}$/.test(container??""))) throw Error("Isolated local source grant DB required");

const modes=["try_on","wearable_v1","vehicle_product_v1"] as const;
type Mode=(typeof modes)[number];
type Db=ReturnType<typeof createPostgresDatabase>;
const tableNames=["ido_agent_runtime.specialist_grant_bindings","ido_agent_runtime.specialist_grant_policy","public.ai_try_on_source_grants","public.ai_wearable_source_grants"];
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=","base64");
const contentType="image/png" as const, mediaHash=tryOnSourceGrantHash(png);
const issueFn="select ido_agent_runtime.issue_specialist_grant($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)";
const dispatchFn="select ido_agent_runtime.specialist_dispatch_grant($1,$2,$3,$4,$5,$6) ok";

describe.skipIf(!url).sequential("specialist display media grants on the original 0149 schema",()=>{
  let owner:Db,web:Db,worker:Db,h:Awaited<ReturnType<typeof agentAppFixture>>;
  let store:string,category:string;
  function script(name:string){
    const p=h.policies.display;
    const vars={expected_db:"agent_jobs_test",web_role:"agent_jobs_test_web",ai_worker_role:"agent_jobs_test_worker",
      source_grant_ttl_ms:"600000",media_url_prefix:"https://synthetic.invalid/api/ai/agent-media/content?access_token=",
      creative_scope:h.policies.creative.scopeHash,display_scope:p.scopeHash,display_price:p.priceVersion,display_ttl:p.dispatchTtlSeconds,
      display_provider:p.provider,display_model:p.model,display_credits:p.credits,display_undelivered:p.undeliveredPolicy};
    execFileSync("docker",["--context","desktop-linux","exec","-i",container!,"psql","-X","-q","-U","postgres","-d","agent_jobs_test","-v","ON_ERROR_STOP=1",
      ...Object.entries(vars).flatMap(([k,v])=>["-v",k+"="+v])],{input:readFileSync("ops/consumer-web-runtime-20261206/"+name+".sql"),stdio:["pipe","pipe","pipe"]});
  }
  beforeAll(async()=>{
    owner=createPostgresDatabase({connectionString:url!});
    for(const name of ["0002_creative_profiles.sql","0003_durable_creative_tasks.sql","0005_model_invocation_allowances.sql"]){
      await owner.query(readFileSync("ido-ai-engine/backend/migrations/"+name,"utf8"));
    }
    await applyPostgresMigrations(owner,aiExperienceReleaseMigrations);
    await installAiOperationsSchema(owner);await installDesignerGenerationSchema(owner);await installCreativeMaterialSchema(owner);
    h=await agentAppFixture(owner,300,"release_undelivered_v1");
    for(const key of ["worker","web"] as const){
      const name="agent_jobs_test_"+key, secret=randomBytes(32).toString("hex");
      await owner.query("create role "+name+" login password '"+secret+"'");
      const login=new URL(url!);login.username=name;login.password=secret;
      const db=createPostgresDatabase({connectionString:login.href});if(key==="web")web=db;else worker=db;
    }
    for(const name of ["install-agent-scheduler","install-agent-job-operations","install-agent-execution","install-agent-web-media","install-designer-funding","install-specialist-display-admission","install-specialist-source-grants","install-specialist-source-grants"])script(name);
    for(const [db,mode] of [[worker,"worker"],[web,"external"]] as const){
      await verifyAgentProcessLogin(db,{mode,role:"agent_jobs_test_worker",database:"agent_jobs_test",release:"7".repeat(40)});
    }
    store=randomUUID();category=randomUUID();
    await owner.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Synthetic store',$3,'merchant','active',clock_timestamp()+interval '1 day')",[store,h.foreign,store]);
    await owner.query("insert into product_categories(id,name,slug) values($1::uuid,$2,$1::uuid::text)",[category,category]);
  },90000);
  afterAll(async()=>{await h?.close();await worker?.close();await web?.close();await owner?.close();});
  async function favorite(type:string,slot?:string){
    const id=randomUUID();await owner.query(`insert into products(id,store_id,category_id,name,category,status,base_price,cover_url,catalog_attributes)
      values($1,$2,$3,$4,$5,'active',12,'https://catalog.synthetic.invalid/item.png',$6::jsonb)`,[id,store,category,type,category,JSON.stringify({product_type:type,try_on_slot:slot})]);
    await owner.query("insert into product_favorites(user_id,product_id) values($1,$2)",[h.userId,id]);
    return {source:"favorite" as const,id};
  }
  function reader(db:Db,mode:Mode){
    const inspect=(user:string,source:TryOnSource,id:string):Promise<GrantSourceIdentity>=>{
      if(mode==="wearable_v1")return createPostgresWearableSourceRepository(db,{vehicleProducts:true}).inspect(user,source,id);
      if(mode==="vehicle_product_v1")return createPostgresVehicleProductAdmissionRepository(db).resolve(user,{source,id});
      return createPostgresTryOnSourceRepository(db,{vehicleProducts:true}).inspect(user,source,id);
    };
    const repository=mode==="wearable_v1"?createPostgresWearableSourceGrantRepository(db):createPostgresTryOnSourceGrantRepository(db,mode);
    const service=(changedBytes=false)=>createSourceGrantService({repository,inspect,ttlMs:600000,
      async readSource(user,source,id){return {source:await inspect(user,source,id),bytes:changedBytes?Buffer.from("changed fixture bytes"):png,sha256:mediaHash,contentType,expiresAt:new Date(Date.now()+900000).toISOString()};}});
    return {repository,inspect,service};
  }
  it("keeps underlying grants and internal delegations inaccessible to both ordinary logins",async()=>{
    for(const db of [worker,web]){
      for(const table of tableNames){
        await expect(db.query("select * from "+table+" limit 0")).rejects.toMatchObject({code:"42501"});
        await expect(db.query("delete from "+table+" where false")).rejects.toMatchObject({code:"42501"});
      }
      await expect(db.query("select * from ido_agent_runtime.lookup_specialist_grant(null,null)")).rejects.toMatchObject({code:"42501"});
      await expect(db.query(dispatchFn,Array(6).fill(null))).rejects.toMatchObject({code:"42501"});
    }
    await expect(web.query(issueFn,Array(14).fill(null))).rejects.toMatchObject({code:"42501"});
    await expect(worker.query("select * from ido_agent_runtime.read_specialist_grant(null,null)")).rejects.toMatchObject({code:"42501"});
  });
  for(const mode of modes)it("issues, reads, authenticates expiry and revokes "+mode+" grants",async()=>{
    const workerReader=reader(worker,mode),browser=reader(web,mode),policy=h.policies.display;
    const first=await favorite(mode==="try_on"?"shirt":mode==="wearable_v1"?"戒指":"车身改色膜",mode==="try_on"?"top":undefined);
    const id=randomUUID(),projectId=h.projectId,modelId=randomUUID(),scene="自然光";
    const body=(input:unknown)=>({idempotencyKey:id,expectedPriceVersion:policy.priceVersion,input});
    if(mode==="try_on"){
      const second=await favorite("trousers","bottom");
      const input={mode,projectId,modelId,scene,items:[{...first,slot:"top"},{...second,slot:"bottom"}]};
      await createPostgresAgentAppTaskRepository(owner).admit(h.userId,captureAgentAppCommand("display",body(input)),policy);
    }else if(mode==="wearable_v1"){
      await createPostgresWearableAdmissionRepository(owner).admit(h.userId,body({mode,projectId,modelId,scene,view:"hand",overallGenerationId:null,items:[{...first,slot:"hand"}]}),policy);
    }else{
      const vehicle={id:DEFAULT_VEHICLE_ID,sha256:"52596ff0755cc947afc0c61d46c112404a45c86a670ac3b12c852e1bd17d8f4d",revision:"default-electric-fastback-v1"};
      await createPostgresVehicleProductAdmissionRepository(owner).admit(h.userId,body({mode,projectId,scene,item:first,vehicle}),policy);
    }
    const claim=await createPostgresAgentAppTaskRepository(worker).claim("display",policy.scopeHash,"specialist-grant-test",180);
    expect(claim?.fence.generationId).toBe(id);if(!claim)throw Error("unclaimed source");
    const source=await withAgentExecutionLease(claim,()=>workerReader.inspect(h.userId,first.source,first.id));
    const other=modes.find(x=>x!==mode)!;
    const reference={sha256:mediaHash,contentType,expiresAt:new Date(Date.now()+90000).toISOString()};
    const grant=await withAgentExecutionLease(claim,()=>workerReader.service().issue(h.userId,source,reference));
    const digest=tryOnSourceGrantHash(grant.token);
    const signal=new AbortController().signal;
    const fetched=await browser.service().readGrant(grant.token,signal);
    expect(fetched.bytes.equals(png)).toBe(true);expect(fetched.expiresAt).toBe(grant.expiresAt);
    expect((await browser.repository.authorize(digest)).ownerId).toBe(h.userId);
    await expect(browser.inspect(h.foreign,first.source,first.id)).rejects.toThrow();
    await expect(browser.service(true).readGrant(grant.token,signal)).rejects.toThrow();
    await expect(browser.service().readGrant(grant.token.slice(0,-1)+"=",signal)).rejects.toThrow();
    for(const otherMode of modes.filter(x=>x!==mode))await expect(reader(web,otherMode).service().readGrant(grant.token,signal)).rejects.toThrow();
    await expect(workerReader.service().issue(h.userId,source,reference)).rejects.toThrow();

    const limit=new Date(Date.now()+1000);
    const dispatch=[id,h.userId,mode,digest,source.snapshotJson,limit];
    const accepted=async(values:unknown[])=>(await owner.query<{ok:boolean}>(dispatchFn,values)).rows[0]?.ok;
    expect(await accepted(dispatch)).toBe(true);
    for(const [idx,value] of [[0,randomUUID()],[1,h.foreign],[2,other],[3,"0".repeat(64)],[4,source.snapshotJson+" "],[5,new Date(0)],[5,new Date(Date.now()+200000)]] as const)
      expect(await accepted(dispatch.map((v,i)=>i===idx?value:v))).toBe(false);

    const base=[id,h.userId,"display",policy.scopeHash,claim.fence.workerId,claim.fence.attemptCount,mode,"",first.source,first.id,source.snapshotJson,mediaHash,contentType,new Date(grant.expiresAt)];
    for(const [idx,value] of [[0,randomUUID()],[1,h.foreign],[2,"creative"],[3,"0".repeat(64)],[4,"unclaimed-worker"],[5,99],[6,other],[7,"invalid"],
      [8,"unregistered"],[9,randomUUID()],[10,source.snapshotJson+" "],[11,"invalid"],[12,"text/plain"],[13,new Date(0)],[13,new Date(Date.now()+601000)]] as const){
      const args=base.map((v,i)=>i===idx?value:i===7?randomBytes(32).toString("hex"):v);
      await expect(worker.query(issueFn,args)).rejects.toThrow();
    }
    const expiring=await withAgentExecutionLease(claim,()=>workerReader.service().issue(h.userId,source,{...reference,expiresAt:new Date(Date.now()+700).toISOString()}));
    expect((await browser.service().readGrant(expiring.token,signal)).bytes.equals(png)).toBe(true);
    await new Promise(done=>setTimeout(done,Math.max(0,Date.parse(expiring.expiresAt)-Date.now()+20)));
    await expect(browser.service().readGrant(expiring.token,signal)).rejects.toThrow();
    await owner.query("delete from product_favorites where user_id=$1 and product_id=$2",[h.userId,first.id]);
    await expect(browser.service().readGrant(grant.token,signal)).rejects.toThrow();
    expect(await accepted([...dispatch.slice(0,5),new Date(Date.now()+500)])).toBe(false);
    await expect(withAgentExecutionLease(claim,()=>workerReader.service().issue(h.userId,source,reference))).rejects.toThrow();
  },30000);
  it("withdraws only fixed access and bindings and restores the original grant tables",async()=>{
    const previous=await owner.query("select count(*)::int n from ai_try_on_source_grants union all select count(*)::int from ai_wearable_source_grants");
    expect(previous.rows.every(r=>r.n>0)).toBe(true);
    script("rollback-specialist-source-grants");
    expect((await owner.query("select to_regprocedure('ido_agent_runtime.read_specialist_grant(text,text)') is null gone")).rows[0]?.gone).toBe(true);
    expect((await owner.query("select count(*)::int n from ai_try_on_source_grants union all select count(*)::int from ai_wearable_source_grants")).rows).toEqual(previous.rows);
    script("install-specialist-source-grants");
  });
});
