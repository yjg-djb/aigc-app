// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { installAiOperationsSchema } from "../../server/storage/postgres/ai-operations-schema.ts";
import { createAiOperationsRoutes } from "../../server/api/routes/ai-operations-routes.ts";
import { createAiOperationsService } from "../../server/orchestration/ai-operations-service.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { createPostgresAiOperationsRepository, reserveAiOperation } from "../../server/storage/postgres/ai-operations-repository.ts";
import { createDesignerSessionService } from "../../server/candidates/designer-session-service.ts";
import { createAgentAppRuntime } from "../../server/candidates/agent-app-runtime.ts";
import { designerFingerprint } from "../../server/context/designer-session.ts";
import { createPostgresSafetyReviewJournal } from "../../server/storage/postgres/agent-safety-review-repository.ts";
import { createAgentSafetyReviewService } from "../../server/orchestration/agent-safety-review-service.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";
import { readJsonBody, send, sendError } from "../../server/api/http.mjs";

const connection = process.env.AI_OPERATIONS_TEST_DATABASE_URL;
if(connection !== undefined && connection !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_OPERATIONS_DATABASE_REQUIRED");
describe.skipIf(!connection).sequential("platform settings govern actual durable AI journals", () => {
  let adminDb: Database, db: Database, base: string;
  const name = `ai_ops_${randomUUID().replaceAll("-", "")}`, closes: (() => Promise<void>)[] = [];
  const person = (role: IdentityPrincipal["role"]): IdentityPrincipal => { const id=randomUUID(); return {accountId:id,subject:id,issuer:"synthetic-operations",role,email:null,displayName:"Synthetic",avatarUrl:null,assuranceLevel:"aal2",authenticationMethods:[]}; };
  const administrator=person("admin"), merchant=person("merchant"), reader=person("consumer");
  const scope="synthetic-ops", policy="b".repeat(64), reviewScope="c".repeat(64), probe=randomUUID();
  const bytes=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=","base64");
  const hash=(value:string|Uint8Array)=>createHash("sha256").update(value).digest("hex");
  const acceptance=hash(JSON.stringify({scopeHash:reviewScope,probeId:probe}));
  beforeAll(async () => {
    adminDb=createPostgresDatabase({connectionString:connection!}); await adminDb.query(`create database ${name}`);
    const url=new URL(connection!);url.pathname=`/${name}`;db=createPostgresDatabase({connectionString:url.toString()});
    await applyPostgresMigrations(db,designerAppRuntimeMigrations);await installAiOperationsSchema(db);await installAiOperationsSchema(db);
    const platform=createPostgresPlatformGovernanceRepository(db);
    for(const principal of [administrator,merchant,reader])await platform.ensurePrincipal(principal);
    for(const [id,role] of [[administrator.accountId,"super_admin"],[reader.accountId,"auditor"]])await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,$2,'active',$3,'Synthetic test role') on conflict(user_id,role) do nothing",[id,role,administrator.accountId]);
    const route=createAiOperationsRoutes({service:createAiOperationsService(createPostgresAiOperationsRepository(db),platform,true),authenticate:async req=>req.headers.authorization==="merchant"?merchant:req.headers.authorization==="reader"?reader:req.headers.authorization==="aal1"?{...administrator,assuranceLevel:"aal1"}:administrator,readJsonBody,send});
    const server=createServer((req,res)=>{void route({req,res,url:new URL(req.url!,"http://127.0.0.1")}).then(handled=>{if(!handled){res.statusCode=404;res.end();}}).catch(error=>sendError(res,error));});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/admin/ai-operations`;
    closes.push(()=>new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve())));
  },60000);
  afterAll(async()=>{for(const close of closes.reverse())await close();await db?.close();if(adminDb){await adminDb.query(`drop database if exists ${name}`);await adminDb.close();}});
  const request=(body?:unknown,identity="admin",key?:string)=>fetch(base,{method:body?"PATCH":"GET",headers:{Authorization:identity,"Content-Type":"application/json",...(body?{"Idempotency-Key":key??(body as {idempotency_key:string}).idempotency_key}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const change=(version:number,enabled=true)=>({expected_version:version,enabled,dialogue_limit:60,image_limit:2,vision_limit:10,review_limit:10,alert_percent:80,reason:"内部合成数据库验证",idempotency_key:randomUUID()});
  it("rejects store users, non-MFA admins and read-only mutations; returns real inactive defaults",async()=>{
    expect((await request(undefined,"merchant")).status).toBe(403);
    expect((await request(undefined,"aal1")).status).toBe(403);
    expect((await request(change(1),"reader")).status).toBe(403);
    expect(await (await request()).json()).toMatchObject({available:true,settings:{enabled:false,image_limit:1000,dialogue_limit:10000},usage:[],monetary_budget_enforced:false});
    expect((await request(change(1))).status).toBe(409);
    expect((await request({...change(1,false),image_limit:-1})).status).toBe(400);
  });
  it("saves with version fencing and one audit; cannot reuse a key for a different limit",async()=>{
    const dialoguePolicy=designerFingerprint({provider:"synthetic",model:"designer-test"});
    for(const capability of ["dialogue","image","vision","review"])await db.query("insert into ai_operations.bindings(capability,scope,policy_sha256,acceptance_data_id) values($1,$2,$3,$4)",[capability,capability==="review"?reviewScope:scope,capability==="review"?reviewScope:capability==="dialogue"?dialoguePolicy:policy,capability==="review"?acceptance:null]);
    const body=change(1),results=await Promise.all([request(body),request(body)]);
    expect(results.map(r=>r.status)).toEqual([200,200]);expect((await Promise.all(results.map(r=>r.json()))).map(r=>r.replayed).sort()).toEqual([false,true]);
    expect((await request({...body,image_limit:3})).status).toBe(409);expect((await request(change(1))).status).toBe(409);
    expect((await request(change(2),"admin",randomUUID())).status).toBe(400);
    expect((await db.query("select * from platform_admin_audit_events where action='ai.operations.update'")).rows).toHaveLength(1);
  });
  it("serializes concurrent admissions, keeps monthly history and refuses orphan re-dispatch",async()=>{
    // A synthetic previous-month reservation does not consume this month's capacity.
    await db.query("insert into ai_operations.calls(capability,intent,fingerprint,scope,policy_sha256,month,settings_version) values('image','historical',$1,$2,$1,(date_trunc('month',clock_timestamp() at time zone 'Asia/Shanghai')-interval '1 month')::date,1)",[policy,scope]);
    const ids=Array.from({length:8},()=>randomUUID());
    const results=await Promise.allSettled(ids.map(id=>db.run(tx=>reserveAiOperation(tx,"image",scope,policy,id,policy))));
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(2);
    expect((await createPostgresAiOperationsRepository(db).read()).usage).toContainEqual(expect.objectContaining({capability:"image",reserved_calls:2}));
    const first=ids[results.findIndex(r=>r.status==="fulfilled")]!;
    await expect(db.run(tx=>reserveAiOperation(tx,"image",scope,policy,first,policy))).rejects.toMatchObject({code:"AI_OPERATIONS_RECEIPT_REQUIRED"});
    expect((await request({...change(2),image_limit:1})).status).toBe(200);
    await expect(db.run(tx=>reserveAiOperation(tx,"image",scope,policy,randomUUID(),policy))).rejects.toMatchObject({code:"AI_OPERATIONS_MONTHLY_LIMIT"});
    await expect(db.query("delete from ai_operations.calls where intent='historical'")).rejects.toThrow("AI_OPERATIONS_LEDGER_IMMUTABLE");
    expect((await db.query("select * from ai_operations.calls where capability='image'")).rows).toHaveLength(3);
  });
  it("runs over 40 dialogue turns with expired old trial unchanged, without consuming user credits",async()=>{
    const fixture=await agentAppFixture(db);closes.push(fixture.close);
    const credit=await fixture.credit();
    const allowance={id:scope,maximumCalls:1,dailyUserLimit:1,expiresAt:"2020-01-01T00:00:00.000Z"};
    await db.query("insert into ai_designer_allowances(id,maximum_calls,daily_user_limit,used_calls,expires_at) values($1,1,1,1,$2)",[scope,allowance.expiresAt]);
    const before=(await db.query("select * from ai_designer_allowances where id=$1",[scope])).rows;
    const engine={guideConfigured:true,guideProvider:"synthetic",guideModel:"designer-test",guide:vi.fn(async()=>designerGuide())};
    const options={engine,allowance,generationEnabled:true,operationsEnabled:true};
    let service=createDesignerSessionService(db,fixture.policies.creative,options);
    const session=(await service.create(fixture.userId,{idempotencyKey:randomUUID(),template:{id:"test",title:"夹克",productType:"服装"},attributes:{}})).item;
    for(let version=1;version<=41;version++){
      const body={idempotencyKey:randomUUID(),expectedVersion:version,message:"保持山脊图案，修改颜色",attributes:{}};
      await service.turn(fixture.userId,session.id,body);await service.turn(fixture.userId,session.id,body);
      service=createDesignerSessionService(db,fixture.policies.creative,options);await service.runOnce();
    }
    expect(engine.guide).toHaveBeenCalledTimes(41);expect((await service.get(fixture.userId,session.id)).version).toBe(42);expect(await fixture.credit()).toEqual(credit);
    expect((await db.query("select * from ai_designer_allowances where id=$1",[scope])).rows).toEqual(before);
    const body={idempotencyKey:randomUUID(),expectedVersion:42,message:"继续保持设计",attributes:{}};
    await service.turn(fixture.userId,session.id,body);
    expect((await request(change(3,false))).status).toBe(200);await service.runOnce();expect(engine.guide).toHaveBeenCalledTimes(41);
    expect((await request(change(4,true))).status).toBe(200);await service.runOnce();expect(engine.guide).toHaveBeenCalledTimes(42);
    engine.guide.mockRejectedValueOnce(Error("Synthetic uncertain response"));
    await service.turn(fixture.userId,session.id,{...body,idempotencyKey:randomUUID(),expectedVersion:43});await service.runOnce();await service.runOnce();
    expect(engine.guide).toHaveBeenCalledTimes(43);expect((await service.get(fixture.userId,session.id)).status).toBe("outcome_unknown");
  },30000);
  it("requires a fresh continuous-mode activation probe and still checks actual asset decisions",async()=>{
    await db.query("insert into ai_agent_safety_budgets(scope_hash,max_calls) values($1,1)",[reviewScope]);
    const journal=createPostgresSafetyReviewJournal(db,true);
    await expect(journal.assertAcceptance("old-proof",reviewScope)).rejects.toMatchObject({code:"AI_SAFETY_ACCEPTANCE_REQUIRED"});
    const provider={scopeHash:reviewScope,policyVersion:"synthetic-test",review:vi.fn(async()=>({decision:"allow" as const,sha256:hash(bytes),reviewId:randomUUID(),policyVersion:"synthetic-test"}))};
    const service=createAgentSafetyReviewService(journal,provider,{maxCalls:1,acceptanceId:"old-proof"});
    await service.probe(probe,bytes,"image/png",new AbortController().signal);
    await service.preflight(new AbortController().signal);
    const input={dataId:hash("asset"),scopeHash:reviewScope,inputSha256:hash("request"),sha256:hash(bytes),purpose:"asset" as const,policyVersion:"synthetic-test"};
    const claim=await journal.claim(input,1);expect(claim.acquired).toBe(true);
    await journal.complete(input,claim.token,{decision:"block",sha256:hash(bytes),reviewId:randomUUID(),policyVersion:"synthetic-test"});
    expect((await journal.claim(input,1)).result?.decision).toBe("block");expect(provider.review).toHaveBeenCalledOnce();
    expect((await db.query("select max_calls from ai_agent_safety_budgets where scope_hash=$1",[reviewScope])).rows[0]?.max_calls).toBe(1);
    expect((await createPostgresAiOperationsRepository(db).read()).usage).toContainEqual(expect.objectContaining({capability:"review",reserved_calls:2}));
  });
  it("rejects known exhausted/paused generation before charging credits and still replays admitted tasks",async()=>{
    const fixture=await agentAppFixture(db);closes.push(fixture.close);
    const runtime=createAgentAppRuntime({...fixture.runtimeOptions(),operationsEnabled:true});
    const before=await fixture.credit(),body=fixture.createInput();
    await expect(runtime.service.create(fixture.userId,"creative",body)).rejects.toMatchObject({code:"AI_OPERATIONS_MONTHLY_LIMIT"});
    expect(await fixture.credit()).toEqual(before);
    expect((await request({...change(5),image_limit:5})).status).toBe(200);
    const admitted=await runtime.service.create(fixture.userId,"creative",body);expect(admitted.replayed).toBe(false);
    const reserved=await fixture.credit();
    expect((await request({...change(6,false),image_limit:5})).status).toBe(200);
    expect((await runtime.service.create(fixture.userId,"creative",body)).replayed).toBe(true);
    await expect(runtime.service.create(fixture.userId,"creative",fixture.createInput())).rejects.toMatchObject({code:"AI_OPERATIONS_PAUSED"});
    expect(await fixture.credit()).toEqual(reserved);expect(fixture.creative.createTask).not.toHaveBeenCalled();
  });
});
