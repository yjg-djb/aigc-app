// @vitest-environment node
import {randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {afterAll,beforeAll,describe,it,expect} from "vitest";
import {agentAppFixture} from "../fixtures/agent-app-runtime.ts";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {aiExperienceReleaseMigrations} from "../../server/candidates/ai-experience-release-migrations.ts";
import {installDesignerGenerationSchema} from "../../server/storage/postgres/designer-generation-schema.ts";
import {installCreativeMaterialSchema} from "../../server/storage/postgres/creative-material-migration.ts";
import {verifyAgentProcessLogin} from "../../server/candidates/agent-scheduler-binding.ts";
import {createPostgresAgentAppTaskRepository} from "../../server/storage/postgres/agent-app-task-repository.ts";
import {createPostgresAgentAppTerminationRepository} from "../../server/storage/postgres/agent-app-termination-repository.ts";
import {createPostgresAgentAppDraftRepository} from "../../server/storage/postgres/agent-app-draft-repository.ts";
import {createMaterialRepository} from "../../server/storage/postgres/creative-material-repository.ts";
import {captureAgentAppCommand} from "../../server/context/agent-app-task.ts";

const url=process.env.IDO_AGENT_JOBS_TEST_URL;
const container=process.env.IDO_AGENT_JOBS_TEST_CONTAINER;
if(url && (new URL(url).hostname!=="127.0.0.1" || new URL(url).pathname!=="/agent_jobs_test" || !/^ido-agent-jobs-[a-f0-9]{16}$/.test(container??"")))throw Error("Isolated local agent jobs DB required");
describe.skipIf(!url).sequential("restricted AI job scheduler on actual 0149",()=>{
  type DB=ReturnType<typeof createPostgresDatabase>;
  let owner:DB,worker:DB,web:DB;
  const harnesses:Awaited<ReturnType<typeof agentAppFixture>>[]=[];
  const secret=randomUUID().replaceAll("-","");
  const open=(name:string)=>{const c=new URL(url!);if(name!=="postgres"){c.username=name;c.password=secret;}return createPostgresDatabase({connectionString:c.href});};
  let creative:string,display:string;
  function script(name:string){
    execFileSync("docker",["--context","desktop-linux","exec","-i",container!,"psql","-X","-q","-U","postgres","-d","agent_jobs_test","-v","ON_ERROR_STOP=1",
      "-v","expected_db=agent_jobs_test","-v","ai_worker_role=agent_jobs_test_worker","-v","web_role=agent_jobs_test_web","-v","creative_scope="+creative,"-v","display_scope="+display],
      {input:readFileSync("ops/consumer-web-runtime-20261206/"+name),stdio:["pipe","pipe","pipe"]});
  }
  beforeAll(async()=>{
    owner=open("postgres");
    for(const name of ["0002_creative_profiles.sql","0003_durable_creative_tasks.sql","0005_model_invocation_allowances.sql"]){
      await owner.query(readFileSync("ido-ai-engine/backend/migrations/"+name,"utf8"));
    }
    await applyPostgresMigrations(owner,aiExperienceReleaseMigrations);
    await installDesignerGenerationSchema(owner);await installCreativeMaterialSchema(owner);
    const a=await agentAppFixture(owner,60),b=await agentAppFixture(owner,60);harnesses.push(a,b);
    creative=a.policies.creative.scopeHash;display=a.policies.display.scopeHash;
    await owner.query("create role agent_jobs_test_worker login password '"+secret+"'");
    await owner.query("create role agent_jobs_test_web login password '"+secret+"'");
    worker=open("agent_jobs_test_worker");web=open("agent_jobs_test_web");
    script("install-agent-scheduler.sql");script("install-agent-job-operations.sql");script("install-agent-job-operations.sql");
    await verifyAgentProcessLogin(worker,{mode:"worker",database:"agent_jobs_test",role:"agent_jobs_test_worker",release:"b".repeat(40)});
  },90000);
  afterAll(async()=>{for(const h of harnesses)await h.close();await worker?.close();await web?.close();await owner?.close();});
  it("denies Web functions and worker direct writes, raw approval tables and non-deployed scopes",async()=>{
    for(const sql of ["select ido_agent_jobs.prune_drafts()","select ido_agent_jobs.prune_previews()","select * from ido_agent_jobs.claim('creative',$1,'x',60)","select ido_agent_jobs.expire_dispatches('creative',$1)","select ido_agent_jobs.terminal_state(null,null,'creative',$1,null,1)","select ido_agent_jobs.defer_task(null,null,'creative',$1,null,1,null,2)"])
      await expect(web.query(sql,sql.includes("$1")?[creative]:[])).rejects.toMatchObject({code:"42501"});
    for(const sql of ["select * from ai_agent_app_drafts","update ai_generation_jobs set status='failed' where false","select * from ido_agent_jobs.scopes","select * from ido_agent_jobs.eligible('creative',$1)"])
      await expect(worker.query(sql,sql.includes("$1")?[creative]:[])).rejects.toMatchObject({code:"42501"});
    await expect(worker.query("select * from ido_agent_jobs.claim('creative',$1,'x',60)",[display])).rejects.toThrow("scope");
  });
  it("claims each original reservation exactly once and refuses a cross-account or stale fence",async()=>{
    const [a,b]=harnesses;
    const first=a!.createInput(),second=b!.createInput();
    expect((await a!.request("/api/ai/agent-tasks/creative",first)).status).toBe(202);
    const adminTasks=createPostgresAgentAppTaskRepository(owner);
    await adminTasks.admit(b!.userId,captureAgentAppCommand("creative",second),a!.policies.creative);
    const task=createPostgresAgentAppTaskRepository(worker);
    const all=await Promise.all(["one","two","three"].map(id=>task.claim("creative",creative,id,60)));
    const claims=all.flatMap(x=>x?[x]:[]);
    expect(claims).toHaveLength(2);expect(new Set(claims.map(x=>x.job.id))).toEqual(new Set([first.idempotencyKey,second.idempotencyKey]));
    for(const c of claims){expect(c.job.status).toBe("processing");expect(c.fence.attemptCount).toBe(1);expect(await task.claimedTerminalState!(c)).toBeNull();}
    const active=claims[0]!,other=claims[1]!;
    await expect(task.defer({...active,fence:{...active.fence,userId:other.job.user_id}},null,2)).rejects.toMatchObject({code:"AI_AGENT_APP_CLAIM_LOST"});
    await expect(task.defer({...active,fence:{...active.fence,attemptCount:2}},null,2)).rejects.toMatchObject({code:"AI_AGENT_APP_CLAIM_LOST"});
    await task.defer(active,null,1);
    await owner.query("update ai_agent_app_tasks set next_check_at=clock_timestamp()-interval '1 second' where generation_id=$1",[active.job.id]);
    const again=await task.claim("creative",creative,"new-owner",60);expect(again!.job.id).toBe(active.job.id);
    await expect(task.defer(active,null,2)).rejects.toMatchObject({code:"AI_AGENT_APP_CLAIM_LOST"});
    const counts=await owner.query("select count(*)::int events,count(distinct user_id)::int users from ai_generation_cost_events where generation_id=any($1::uuid[]) and status='started'",[[first.idempotencyKey,second.idempotencyKey]]);
    expect(counts.rows[0]).toEqual({events:2,users:2});
  });
  it("prunes only eligible expired drafts and previews, keeping the seven-day rejection tombstone",async()=>{
    const [a,b]=harnesses, ids=Array.from({length:4},()=>randomUUID());
    await owner.query("insert into ai_agent_app_drafts(id,user_id,fingerprint,command_json,created_at,expires_at) values ($1,$5,repeat('a',64),'{}',now()-interval '9 days',now()-interval '1 day'),($2,$5,repeat('b',64),'{}',now()-interval '1 day',now()-interval '1 day'),($3,$6,repeat('c',64),'{}',now()-interval '8 days',now()-interval '8 days'),($4,$6,repeat('d',64),'{}',now(),now()+interval '3 days')",[...ids,a!.userId,b!.userId]);
    expect(await createPostgresAgentAppDraftRepository(worker).prune()).toBe(2);
    const left=await owner.query("select id from ai_agent_app_drafts where id=any($1::uuid[])",[ids]);expect(new Set(left.rows.map(x=>x.id))).toEqual(new Set([ids[1],ids[3]]));
    const m=randomUUID();
    await owner.query("insert into creative_materials(id,owner_id,name,content_type,byte_length,md5,object_key,public_url,idempotency_key,fingerprint) values($1,$2,'test','image/png',32,repeat('a',32),$3,'https://synthetic.invalid/test',$1,'test')",[m,a!.userId,"jobs/"+m]);
    await owner.query("insert into creative_material_previews values(repeat('a',64),$1,$3,now()-interval '1 second'),(repeat('b',64),$2,$3,now()+interval '1 hour')",[a!.userId,b!.userId,m]);
    await createMaterialRepository(worker).prune();const remaining=await owner.query("select token_sha256 from creative_material_previews");expect(remaining.rows).toEqual([{token_sha256:"b".repeat(64)}]);
  });
  it("retires only a deleted consumer's revoked material after storage confirms it, with retry and ownership binding",async()=>{
    const ownerId=randomUUID(),active=randomUUID(),removeId=randomUUID(),curated=randomUUID(),stillActive=randomUUID(),healthy=randomUUID();
    for(const who of [ownerId,active]){
      await harnesses[0]!.generations.ensurePrincipal({accountId:who,subject:who,issuer:"https://synthetic.invalid",email:null,displayName:"Cleanup fixture",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]});
    }
    for(const [id,account,status] of [[removeId,ownerId,"revoked"],[curated,ownerId,"revoked"],[healthy,ownerId,"ready"],[stillActive,active,"revoked"]]){
      await owner.query("insert into creative_materials(id,owner_id,name,content_type,byte_length,md5,sha256,object_key,public_url,idempotency_key,fingerprint,state) values($1,$2,'fixture','image/png',32,repeat('a',32),repeat('c',64),$3,$4,$1,'fixture',$5)",[id,account,"creation-materials/"+account+"/"+id+".png","https://synthetic.invalid/"+id,status]);
    }
    await owner.query("insert into platform_ip_materials(material_id,title,rights_ref,rights_expires_at) values($1,'retained','fixture',now()+interval '1 day')",[curated]);
    await owner.query("insert into creative_material_previews values(repeat('f',64),$1,$2,now()+interval '1 day')",[ownerId,removeId]);
    await owner.query("update public.profiles set account_status='deleted' where id=$1",[ownerId]);
    for(const q of ["select * from ido_agent_jobs.next_revoked_material()","select ido_agent_jobs.forget_revoked_material(null,null,null)"])
      await expect(web.query(q)).rejects.toMatchObject({code:"42501"});
    await expect(worker.query("select * from public.creative_materials")).rejects.toMatchObject({code:"42501"});
    const materialRepo=createMaterialRepository(worker);
    const remove=materialRepo.purgeNextDeletedMaterial!;
    await expect(remove(async entry=>{expect(entry.id).toBe(removeId);throw Error("synthetic storage unavailable");})).rejects.toThrow("synthetic storage unavailable");
    expect((await owner.query("select count(*)::int n from creative_material_previews where material_id=$1",[removeId])).rows[0]?.n).toBe(1);
    expect((await worker.query("select ido_agent_jobs.forget_revoked_material($1,$2,$3) ok",[removeId,active,"creation-materials/"+ownerId+"/"+removeId+".png"])).rows[0]?.ok).toBe(false);
    expect((await worker.query("select ido_agent_jobs.forget_revoked_material($1,$2,$3) ok",[curated,ownerId,"creation-materials/"+ownerId+"/"+curated+".png"])).rows[0]?.ok).toBe(false);
    const completed=await Promise.all([remove(async m=>{expect(m.ownerId).toBe(ownerId);await new Promise(r=>setTimeout(r,35));}),remove(async m=>{expect(m.id).toBe(removeId);})]);
    expect(completed.sort()).toEqual([false,true]);expect(await remove(async()=>{throw Error("unexpected");})).toBe(false);
    expect((await owner.query("select count(*)::int n from creative_material_previews where material_id=$1",[removeId])).rows[0]?.n).toBe(0);
    const left=await owner.query("select id from public.creative_materials where id=any($1::uuid[])",[[removeId,curated,healthy,stillActive]]);
    expect(new Set(left.rows.map(row=>row.id))).toEqual(new Set([curated,healthy,stillActive]));
  });

  it("expires real due dispatches through the original settlement trigger exactly once across two accounts",async()=>{
    const r=createPostgresAgentAppTerminationRepository(worker);
    const end=(await owner.query<{deadline:Date}>("select max(dispatch_expires_at) deadline from ai_agent_app_tasks where scope_hash=$1",[creative])).rows[0]!.deadline;
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,end.getTime()-Date.now()+200)));
    const counts=await Promise.all([r.expireDue("creative",creative,new AbortController().signal),r.expireDue("creative",creative,new AbortController().signal)]);
    expect(counts[0]!+counts[1]!).toBe(2);expect(await r.expireDue("creative",creative,new AbortController().signal)).toBe(0);
    const releases=await owner.query("select count(*)::int n,count(distinct t.user_id)::int users from ai_agent_app_terminations t join ai_credit_reservations c using(generation_id,user_id) where t.reason='dispatch_expired' and c.status='released'");
    expect(releases.rows).toEqual([{n:2,users:2}]);
    script("rollback-agent-job-operations.sql");expect((await owner.query("select to_regnamespace('ido_agent_jobs') is null gone")).rows[0]?.gone).toBe(true);
  },95000);
});

