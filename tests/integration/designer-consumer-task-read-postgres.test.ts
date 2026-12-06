// @vitest-environment node
import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {createServer,type Server} from "node:http";
import type {AddressInfo} from "node:net";
import {afterAll,beforeAll,describe,expect,it,vi} from "vitest";
import {sendError} from "../../server/api/http.mjs";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {designerOrderIntentsMigrations} from "../../server/candidates/designer-order-intents-migrations.ts";
import {aiExperienceReleaseMigrations} from "../../server/candidates/ai-experience-release-migrations.ts";
import {installSavedWorkRetentionSchema} from "../../server/storage/postgres/saved-work-retention-schema.ts";
import {installDesignerGenerationSchema} from "../../server/storage/postgres/designer-generation-schema.ts";
import {installExperiencePolicySchema} from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import {installExperienceRuntime} from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import {verifyAgentProcessLogin} from "../../server/candidates/agent-scheduler-binding.ts";
import {createAgentAppRuntime} from "../../server/candidates/agent-app-runtime.ts";
import {createPostgresAgentAppTaskRepository} from "../../server/storage/postgres/agent-app-task-repository.ts";
import {createPostgresPrivateResultRepository} from "../../server/storage/postgres/ai-private-result-repository.ts";
import {agentAppFixture} from "../fixtures/agent-app-runtime.ts";

const dbURL=process.env.IDO_AGENT_JOBS_TEST_URL,container=process.env.IDO_AGENT_JOBS_TEST_CONTAINER;
if(dbURL && (new URL(dbURL).hostname!=="127.0.0.1" || new URL(dbURL).pathname!=="/agent_jobs_test" || !/^ido-agent-jobs-[a-f0-9]{16}$/.test(container??"")))throw Error("Private test database required");
describe.skipIf(!dbURL).sequential("authenticated task projection on original 0149",()=>{
  type DB=ReturnType<typeof createPostgresDatabase>;
  let admin:DB,web:DB,worker:DB,h:Awaited<ReturnType<typeof agentAppFixture>>,server:Server,base:string;
  let a:string,b:string;
  const webRole="task_read_web",workerRole="task_read_worker";
  function script(filename:string){
    execFileSync("docker",["--context","desktop-linux","exec","-i",container!,"psql","-X","-q","-U","postgres","-d","agent_jobs_test","-v","ON_ERROR_STOP=1",
      "-v","expected_db=agent_jobs_test","-v","web_role="+webRole,"-v","ai_worker_role="+workerRole],
      {input:readFileSync("ops/consumer-web-runtime-20261206/"+filename+".sql"),stdio:["pipe","pipe","pipe"]});
  }
  beforeAll(async()=>{
    admin=createPostgresDatabase({connectionString:dbURL!});
    for(const file of ["0002_creative_profiles.sql","0003_durable_creative_tasks.sql","0005_model_invocation_allowances.sql"])
      await admin.query(readFileSync("ido-ai-engine/backend/migrations/"+file,"utf8"));
    await applyPostgresMigrations(admin,designerOrderIntentsMigrations);await installSavedWorkRetentionSchema(admin);
    await applyPostgresMigrations(admin,aiExperienceReleaseMigrations);await installDesignerGenerationSchema(admin);
    await installExperiencePolicySchema(admin);await installExperienceRuntime(admin);
    const password=randomUUID().replaceAll("-","");
    const open=async(role:string)=>{await admin.query("create role "+role+" login password '"+password+"'");const url=new URL(dbURL!);url.username=role;url.password=password;return createPostgresDatabase({connectionString:url.href});};
    web=await open(webRole);worker=await open(workerRole);
    for(const f of ["install-web-consumer-identity","install-agent-scheduler","install-designer-consumer-sessions","install-designer-consumer-results","install-designer-consumer-task-read","install-designer-consumer-task-read"])script(f);
    await verifyAgentProcessLogin(web,{database:"agent_jobs_test",mode:"external",role:workerRole,release:"f".repeat(40)});
    h=await agentAppFixture(admin);
    vi.stubEnv("WEB_CONSUMER_IDENTITY_SYNC","restricted-v1");
    const runtime=createAgentAppRuntime({...h.runtimeOptions(),database:web});
    server=createServer((req,res)=>{void(async()=>{try{for(const route of runtime.routes)if(await route({req,res,url:new URL(req.url!,"http://127.0.0.1")}))return;res.statusCode=404;res.end();}catch(err){sendError(res,err);}})();});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));base="http://127.0.0.1:"+(server.address() as AddressInfo).port;
  },90000);
  afterAll(async()=>{vi.unstubAllEnvs();if(server)await new Promise<void>(res=>server.close(()=>res()));await h?.close();await web?.close();await worker?.close();await admin?.close();});
  const get=(user:string|null,id:string)=>fetch(base+"/api/ai/agent-tasks/"+id,{headers:{...(user?{Authorization:"Bearer "+user}:{}),"X-IDO-Agent-Billing":"1"}});
  async function submit(user:string){const cmd=h.createInput();await h.runtime().service.create(user,"creative",cmd);return cmd.idempotencyKey;}
  it("uses the real task route to enforce ownership for both consumers and anonymous requests",async()=>{
    a=await submit(h.userId);b=await submit(h.foreign);
    expect(await createPostgresAgentAppTaskRepository(web).find(h.userId,a)).toMatchObject({id:a,state:"queued"});
    for(const [who,id,other] of [[h.userId,a,b],[h.foreign,b,a]] as const){
      const http=await get(who,id);expect(http.status).toBe(200);expect(await http.json()).toEqual(await h.runtime().service.get(who,id));
      expect((await get(who,other)).status).toBe(404);expect((await get(who,randomUUID())).status).toBe(404);
      expect(await createPostgresAgentAppTaskRepository(web).observe!(who,other)).toBeNull();
    }
    expect((await get(null,a)).status).toBe(401);expect((await web.query("select * from ido_designer_web.task_read($1)",[a])).rows).toHaveLength(0);
    await h.runtime().service.cancel(h.foreign,b,{idempotencyKey:randomUUID()});
    expect(await (await get(h.foreign,b)).json()).toMatchObject({state:"cancelled",assets:[],billing:{state:"released"}});
  });
  it("preserves the original delivery and billing projection, saved-work expiry, and withdrawal",async()=>{
    await h.runtime().scheduler.runOnce();
    const original=await h.runtime().service.get(h.userId,a);
    expect(original.state).toBe("completed");expect(await(await get(h.userId,a)).json()).toEqual(original);
    const observed=await createPostgresAgentAppTaskRepository(web).observe!(h.userId,a);
    expect(observed?.item).toEqual(original);expect(observed?.binding).toMatchObject({userId:h.userId,projectId:h.projectId});
    const confirmed=await h.runtime().service.confirm(h.userId,a,{...original.design!,idempotencyKey:randomUUID()});
    expect((await(await get(h.userId,a)).json()).assets[0].expiresAt).toBe("9999-12-31T23:59:59.999Z");
    const displayId=randomUUID();
    await h.runtime().service.create(h.userId,"display",{idempotencyKey:displayId,expectedPriceVersion:h.policies.display.priceVersion,
      input:{projectId:h.projectId,modelId:randomUUID(),selection:{confirmationId:confirmed.confirmationId,sourceTaskId:original.design!.taskId,
        sourceTaskVersion:original.design!.taskVersion,identityFingerprintSha256:original.design!.identitySha256,outputs:["model_display","scene"],scene:"雪地"}}});
    await h.runtime().scheduler.runOnce();
    const display=await(await get(h.userId,displayId)).json();
    expect(display).toEqual(await h.runtime().service.get(h.userId,displayId));expect(display.state).toBe("completed");
    expect(display.assets).toHaveLength(2);expect(JSON.stringify(display)).not.toMatch(/scopeHash|objectKey|storageIdentity|request_fingerprint|https:/u);
    expect((await get(h.foreign,displayId)).status).toBe(404);
    const results=createPostgresPrivateResultRepository(web);
    await expect(results.revoke(h.foreign,displayId)).rejects.toMatchObject({statusCode:404});
    expect((await(await get(h.userId,displayId)).json()).assets).toHaveLength(2);
    await results.revoke(h.userId,displayId);
    expect(await(await get(h.userId,displayId)).json()).toMatchObject({state:"unavailable",assets:[],design:null});
    expect((await get(h.foreign,displayId)).status).toBe(404);
    await createPostgresPrivateResultRepository(web).revoke(h.userId,a);
    const withdrawn=await(await get(h.userId,a)).json();expect(withdrawn).toMatchObject({state:"unavailable",assets:[],design:null});
    expect(withdrawn).toEqual(await h.runtime().service.get(h.userId,a));
  });
  it("removes a delivered asset when its actual database clock deadline elapses",async()=>{
    const id=await submit(h.userId),opts=h.runtimeOptions(),original=opts.creativeArtifacts;
    const rt=createAgentAppRuntime({...opts,creativeArtifacts:{scopeHash:original.scopeHash,async read(...args){return {...await original.read(...args),expiresAt:new Date(Date.now()+3000).toISOString()};}}});
    await rt.scheduler.runOnce();
    const visible=await(await get(h.userId,id)).json();
    expect(visible.state).toBe("completed");expect(visible.assets).toHaveLength(1);
    await new Promise(res=>setTimeout(res,Math.max(0,Date.parse(visible.assets[0].expiresAt)-Date.now()+100)));
    expect(await(await get(h.userId,id)).json()).toMatchObject({state:"unavailable",assets:[],design:null});
    expect((await get(h.foreign,id)).status).toBe(404);
  });
  it("denies raw input, money, private references and worker access; undo preserves the original tasks",async()=>{
    for(const t of ["ai_generation_jobs","ai_credit_reservations","ai_private_results","ai_agent_submissions","ai_agent_app_tasks"])
      await expect(web.query("select * from public."+t+" limit 1")).rejects.toMatchObject({code:"42501"});
    await expect(worker.query("select * from ido_designer_web.task_read($1)",[a])).rejects.toMatchObject({code:"42501"});
    await admin.query("update public.profiles set account_status='suspended' where id=$1",[h.foreign]);
    expect((await get(h.foreign,b)).status).toBe(403);
    expect(await createPostgresAgentAppTaskRepository(web).find(h.foreign,b)).toBeNull();
    script("rollback-designer-consumer-task-read");
    expect((await admin.query("select to_regprocedure('ido_designer_web.task_read(uuid)') is null gone")).rows[0]).toEqual({gone:true});
    expect((await admin.query("select count(*)::int n from public.ai_agent_app_tasks where generation_id=any($1::uuid[])",[[a,b]])).rows[0]).toEqual({n:2});
  });
});
