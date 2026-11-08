// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { startAgentApiFixture } from "../fixtures/agent-app-api.ts";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { verifyAgentAppSchema } from "../../server/candidates/agent-app-migrations.ts";
import { agentHeldAdjudicationCandidate } from "../../server/storage/postgres/agent-held-adjudication-candidate.ts";
import { createHeldAdjudicationRepository } from "../../server/storage/postgres/agent-held-adjudication-repository.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { rollbackEmptyHeldUpgrade, applyHeldUpgrade, inspectHeldUpgrade } from "../../server/candidates/agent-held-upgrade.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("held adjudication real PostgreSQL", () => {
  let db: Database, admin: Database;
  const name = `held_${randomUUID().replaceAll("-", "")}`;
  const fixtures: Awaited<ReturnType<typeof agentAppFixture>>[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({connectionString:url!}); await admin.query(`create database ${name}`);
    const target = new URL(url!); target.pathname = `/${name}`;
    db = createPostgresDatabase({connectionString:target.toString(),maxConnections:25});
    await applyPostgresMigrations(db,tryOnAppRuntimeMigrations);
    await db.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql","utf8"));
    await applyPostgresMigrations(db,[...tryOnAppRuntimeMigrations,agentHeldAdjudicationCandidate]);
  },30000);
  afterAll(async () => { for (const h of fixtures) await h.close(); await db?.close(); if(admin){await admin.query(`drop database ${name}`);await admin.close();} });
  async function setup() {
    const h=await agentAppFixture(db); fixtures.push(h);
    await db.query("insert into account_roles(user_id,role,active) values($1,'admin',true) on conflict(user_id,role) do update set active=true",[h.foreign]);
    return h;
  }
  it("boots the ordinary API on the actual held ledger and rechecks schema drift without migrating", async () => {
    const jwks = createServer((_req, res) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ keys: [] })); });
    await new Promise<void>(resolve => jwks.listen(0, "127.0.0.1", resolve));
    const address = jwks.address(); if (!address || typeof address === "string") throw Error("FIXTURE_ADDRESS_INVALID");
    const connection = new URL(url!); connection.pathname = `/${name}`;
    let api: Awaited<ReturnType<typeof startAgentApiFixture>> | undefined;
    try {
      api = await startAgentApiFixture(connection.href, `http://127.0.0.1:${address.port}/synthetic-issuer`, true, true, true);
      const ready = await fetch(`${api.baseUrl}/api/health/ready`);
      expect(ready.status).toBe(200);
      expect(await ready.json()).toMatchObject({ schemaCompatible: true, expectedSchemaVersion: agentHeldAdjudicationCandidate.id, databaseSchemaVersion: agentHeldAdjudicationCandidate.id });
      await db.query("update app_schema_migrations set checksum=$1 where id=$2", ["0".repeat(64), agentHeldAdjudicationCandidate.id]);
      try { expect((await fetch(`${api.baseUrl}/api/health/ready`)).status).toBe(503); }
      finally { await db.query("update app_schema_migrations set checksum=$1 where id=$2", [agentHeldAdjudicationCandidate.checksum, agentHeldAdjudicationCandidate.id]); }
      expect(await inspectHeldUpgrade(db)).toBe("current");
    } finally { await api?.stop(); await new Promise<void>(resolve => jwks.close(() => resolve())); }
  }, 30000);
  async function held(h: Awaited<ReturnType<typeof setup>>, kind="creative", ownerRequest=false) {
    h.controls.status="completed";
    let id: string;
    if(kind==="display") {
      const source=h.createInput();await h.request("/api/ai/agent-tasks/creative",source);await h.runtime().scheduler.runOnce();
      const task=await h.runtime().service.get(h.userId,source.idempotencyKey);
      const confirmed=await h.runtime().service.confirm(h.userId,source.idempotencyKey,{...task.design!,idempotencyKey:randomUUID()});
      id=randomUUID();
      expect((await h.request("/api/ai/agent-tasks/display",{idempotencyKey:id,expectedPriceVersion:h.policies.display.priceVersion,input:{projectId:h.projectId,modelId:randomUUID(),selection:{confirmationId:confirmed.confirmationId,sourceTaskId:task.design!.taskId,sourceTaskVersion:task.design!.taskVersion,identityFingerprintSha256:task.design!.identitySha256,outputs:["model_display","scene"],scene:"snow"}}})).status).toBe(202);
    } else {const input=h.createInput();id=input.idempotencyKey;expect((await h.request("/api/ai/agent-tasks/creative",input)).status).toBe(202);}
    h.controls.status="failed";await h.runtime().scheduler.runOnce();
    const f=(await db.query<{task_id:string;task_version:number;hash:string}>("select *,encode(sha256(convert_to(to_jsonb(f)::text,'UTF8')),'hex') hash from ai_agent_app_failures f where generation_id=$1",[id])).rows[0]!;
    await db.query("insert into agent_runtime_tasks(id,user_id,project_id,task_version,status,snapshot) values($1,$2,$3,$4,'failed',$5::jsonb)",[f.task_id,h.userId,h.projectId,f.task_version,JSON.stringify({task_id:f.task_id,task_version:f.task_version,status:"failed",context:{user_id:h.userId,project_id:h.projectId}})]);
    const command={generationId:id,actorId:ownerRequest?h.userId:h.foreign,idempotencyKey:randomUUID(),failureSha256:f.hash};
    await db.query("insert into ai_agent_held_grants values($1,$2,session_user,$5,$3,$4,'synthetic isolated regression',clock_timestamp()+interval '1 hour')",[id,command.actorId,command.idempotencyKey,f.hash,ownerRequest?'account_owner_request':'admin_review']);
    return command;
  }
  const repository=()=>createHeldAdjudicationRepository(db);
  it("empty candidate rollback restores original guards and rejects baseline drift atomically",async()=>{
    await rollbackEmptyHeldUpgrade(db);expect(await inspectHeldUpgrade(db)).toBe("pending");
    await expect(db.run(async tx=>{
      const original=(await tx.query<{body:string}>("select pg_get_functiondef('guard_agent_routed_generation()'::regprocedure) body")).rows[0]!.body;
      await tx.query(original.replace("declare route", "-- synthetic drift\ndeclare route"));
      await agentHeldAdjudicationCandidate.up(tx);
    })).rejects.toThrow("AI_HELD_GUARD_BASELINE_CHANGED");
    expect((await db.query("select to_regclass('ai_agent_app_adjudications') present")).rows[0]).toEqual({present:null});
    await applyHeldUpgrade(db);expect(await inspectHeldUpgrade(db)).toBe("current");
  });
  it("successor verifies every migration checksum while old runtime refuses the new schema",async()=>{
    await expect(verifyAgentAppSchema(db,true,true,true)).resolves.toBeUndefined();
    await expect(verifyAgentAppSchema(db,true,true)).rejects.toThrow();
  });
  it("records an explicitly provisioned account-owner request without inventing an admin",async()=>{
    const h=await setup(),c=await held(h,"creative",true);
    await repository().resolve(c);
    const event=(await db.query("select actor_id,metadata->>'authorityKind' kind from platform_admin_audit_events where source_event_key=$1",[`ai-held:${c.generationId}`])).rows[0];
    expect(event).toEqual({actor_id:h.userId,kind:"account_owner_request"});
  });
  async function auditCount(id:string){return (await db.query<{n:number}>("select count(*)::int n from platform_admin_audit_events where source_event_key=$1",[`ai-held:${id}`])).rows[0]!.n;}
  it.each(["creative","display"])("settles %s, preserving original evidence and charged credits",async kind=>{
    const h=await setup(),c=await held(h,kind),before=await h.credit();
    const receipt=await repository().resolve(c);
    expect(receipt.credits).toBe(kind==="creative"?1:2);
    expect(await h.credit()).toMatchObject({reserved_credits:0,lifetime_charged_credits:before!.lifetime_charged_credits});
    const response=await h.request(`/api/ai/agent-tasks/${c.generationId}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({state:"failed",billing:{state:"released",undeliveredPolicy:"hold_for_review_v1"},assets:[]});
    expect((await db.query("select encode(sha256(convert_to(to_jsonb(f)::text,'UTF8')),'hex') hash from ai_agent_app_failures f where generation_id=$1",[c.generationId])).rows[0]).toEqual({hash:c.failureSha256});
    expect(await auditCount(c.generationId)).toBe(1);
    await expect(rollbackEmptyHeldUpgrade(db)).rejects.toThrow("AI_HELD_FORWARD_ONLY");
  });
  it("twenty concurrent same-key calls return one receipt, including after later spending",async()=>{
    const h=await setup(),c=await held(h),results=await Promise.all(Array.from({length:20},()=>repository().resolve(c)));
    expect(results.every(r=>JSON.stringify(r)===JSON.stringify(results[0]))).toBe(true);
    h.controls.status="completed";const next=h.createInput();expect((await h.request("/api/ai/agent-tasks/creative",next)).status).toBe(202);await h.runtime().scheduler.runOnce();
    const balance=await h.credit();expect(await repository().resolve(c)).toEqual(results[0]);expect(await h.credit()).toEqual(balance);
    expect(await auditCount(c.generationId)).toBe(1);
  });
  it("rejects alternate keys, actor and evidence without another credit release",async()=>{
    const h=await setup(),c=await held(h);await repository().resolve(c);const before=await h.credit();
    for(const change of [{idempotencyKey:randomUUID()},{actorId:h.userId},{failureSha256:"f".repeat(64)}]) await expect(repository().resolve({...c,...change})).rejects.toThrow("AI_HELD_GRANT_REQUIRED");
    expect(await h.credit()).toEqual(before);
  });
  it("same-account tasks settle concurrently and partial submission resumes safely",async()=>{
    const h=await setup(),a=await held(h),b=await held(h);
    const first=await repository().resolve(a);expect((await h.credit())!.reserved_credits).toBe(1);
    const results=await Promise.all([repository().resolve(a),repository().resolve(b)]);
    expect(results[0]).toEqual(first);expect((await h.credit())!.reserved_credits).toBe(0);
    expect(await auditCount(a.generationId)).toBe(1);expect(await auditCount(b.generationId)).toBe(1);
  });
  it("two unsettled tasks and a normal new admission serialize without lost account updates",async()=>{
    const h=await setup(),a=await held(h),b=await held(h),next=h.createInput();
    const [,,response]=await Promise.all([repository().resolve(a),repository().resolve(b),h.request("/api/ai/agent-tasks/creative",next)]);
    expect(response.status).toBe(202);expect((await h.credit())!.reserved_credits).toBe(1);
    expect(await auditCount(a.generationId)).toBe(1);expect(await auditCount(b.generationId)).toBe(1);
  });
  it("publication lock contention serializes, and late publication cannot revive held work",async()=>{
    const h=await setup(),c=await held(h);
    let release!:()=>void,locked!:()=>void;
    const ready=new Promise<void>(r=>{locked=r;}),gate=new Promise<void>(r=>{release=r;});
    const publishing=db.run(async tx=>{await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`ai-private-result:${c.generationId}`]);locked();await gate;});
    await ready;const resolving=repository().resolve(c);release();await publishing;await resolving;
    // Real publication repository rejects the already-held failure both before and after resolution.
    const {createPostgresPrivatePublicationRepository}=await import("../../server/storage/postgres/ai-private-publication-repository.ts");
    const publication=createPostgresPrivatePublicationRepository(db);
    await expect(publication.acquire(h.userId,c.generationId,"late-publisher",30)).rejects.toThrow();
    expect(await auditCount(c.generationId)).toBe(1);
  });
  it("rolls back after each settlement stage and allows a same-key retry",async()=>{
    for(const table of ["ai_generation_jobs","ai_generation_cost_events","ai_credit_reservations","ai_credit_accounts","platform_admin_audit_events"]) {
      const h=await setup(),c=await held(h),before=await h.credit();
      await db.query("create function synthetic_held_fault() returns trigger language plpgsql as $$begin raise exception 'SYNTHETIC_FAULT';end $$");
      await db.query(`create trigger z_synthetic_held_fault after ${table==="platform_admin_audit_events"?"insert":"update"} on ${table} for each row execute function synthetic_held_fault()`);
      await expect(repository().resolve(c)).rejects.toThrow("SYNTHETIC_FAULT");
      await db.query(`drop trigger z_synthetic_held_fault on ${table}`);await db.query("drop function synthetic_held_fault()");
      expect(await h.credit()).toEqual(before);expect(await auditCount(c.generationId)).toBe(0);
      expect((await db.query("select * from ai_agent_app_adjudications where generation_id=$1",[c.generationId])).rows).toHaveLength(0);
      await repository().resolve(c);
    }
  });
  it("lost commit acknowledgement recovers the original receipt",async()=>{
    const h=await setup(),c=await held(h);
    const lost:Database={...db,run:async fn=>{await db.run(fn);throw Error("SYNTHETIC_ACK_LOST");}};
    await expect(createHeldAdjudicationRepository(lost).resolve(c)).rejects.toThrow("SYNTHETIC_ACK_LOST");
    const balance=await h.credit();await repository().resolve(c);expect(await h.credit()).toEqual(balance);expect(await auditCount(c.generationId)).toBe(1);
  });
  it("blocks immutable evidence, ledger rewrites, revival and audit removal",async()=>{
    const h=await setup(),c=await held(h);await repository().resolve(c);
    for(const sql of ["delete from ai_agent_app_adjudications where generation_id=$1","delete from ai_agent_app_failures where generation_id=$1","update ai_credit_reservations set status='reserved',settled_at=null where generation_id=$1","update ai_generation_cost_events set status='started' where generation_id=$1","update ai_generation_jobs set status='queued' where id=$1","delete from platform_admin_audit_events where resource_id=$1::text"]) await expect(db.query(sql,[c.generationId])).rejects.toThrow();
  });
  it("rejects inactive owner, live lease and inconsistent reserved balance",async()=>{
    for(const change of ["update profiles set account_status='deletion_scheduled' where id=$1","update ai_generation_jobs set lease_until=clock_timestamp()+interval '1 minute' where user_id=$1","update ai_credit_accounts set reserved_credits=reserved_credits+1 where user_id=$1"]) {
      const h=await setup(),c=await held(h);await db.query(change,[h.userId]);const before=await h.credit();
      await expect(repository().resolve(c)).rejects.toThrow();expect(await h.credit()).toEqual(before);expect(await auditCount(c.generationId)).toBe(0);
    }
  });
});
