// @vitest-environment node
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { ExperiencePolicy } from "../../shared/ai-experience-policy.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { aiExperienceReleaseMigrations } from "../../server/candidates/ai-experience-release-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { verifyOutputReviewSchema, installOutputReviewSchema } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { installExperiencePolicySchema } from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import { installExperienceRuntime } from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import { createPostgresExperiencePolicyRepository } from "../../server/storage/postgres/ai-experience-policy-repository.ts";
import { reserveExperience, readExperienceAvailability } from "../../server/storage/postgres/ai-experience-runtime.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { decodeAiGenerationBudget } from "../../apps/mobile/src/shared/ai/aiDecoder.ts";
const connection = process.env.EXPERIENCE_POLICY_TEST_DATABASE_URL;
if (connection !== undefined && connection !== "postgresql://experience_test:synthetic_only@127.0.0.1:56448/experience_test") throw Error("ISOLATED_EXPERIENCE_DATABASE_REQUIRED");
const sample = (): ExperiencePolicy => ({ daily: { total: 30 }, reset: { hour: 0, timezone: "Asia/Shanghai" },
  protection: { concurrent: 1, requestsPerMinute: 60, cooldownSeconds: 0 },
  purchase: { enabled: false, minimumPaidFen: 10000, creation: 2, display: 3, monthlyOrderCap: 2, expiresDays: 30 } });
type Harness = Awaited<ReturnType<typeof agentAppFixture>>;
describe.skipIf(!connection).sequential("0149 launch allowance on the complete display ledger", () => {
  let admin: Database, db: Database, actor: string; const name = `experience_launch_${randomUUID().replaceAll("-", "")}`, fixtures: Harness[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: connection! }); await admin.query(`create database ${name}`);
    const url = new URL(connection!); url.pathname = `/${name}`; db = createPostgresDatabase({ connectionString: url.toString() });
    for (const file of ["0002_creative_profiles.sql", "0003_durable_creative_tasks.sql", "0005_model_invocation_allowances.sql"])
      await db.query((await readFile(`ido-ai-engine/backend/migrations/${file}`, "utf8")).replaceAll("\r\n", "\n"));
    await applyPostgresMigrations(db, designerOrderIntentsMigrations);
    await installDesignerGenerationSchema(db); await installCreativeMaterialSchema(db); await installOutputReviewSchema(db);
    await applyPostgresMigrations(db, aiExperienceReleaseMigrations);
    await installExperiencePolicySchema(db);
    const h = await setup(); actor = h.userId;
    await installExperienceRuntime(db); await installExperienceRuntime(db); await db.run(tx=>verifyOutputReviewSchema(tx));
  }, 60000);
  afterAll(async () => { for (const h of fixtures) await h.close(); await db?.close(); if (admin) { await admin.query(`drop database if exists ${name} with (force)`); await admin.query("drop role if exists ido_display_source_eraser_v1"); await admin.close(); } });
  async function setup(credits = 0) {
    const h = await agentAppFixture(db); fixtures.push(h);
    await db.query("insert into ai_credit_accounts(user_id,available_credits) values($1,$2) on conflict(user_id) do update set available_credits=excluded.available_credits", [h.userId, credits]); return h;
  }
  async function publish(policy = sample()) {
    const repo = createPostgresExperiencePolicyRepository(db);
    let state = await repo.read();
    await repo.execute(actor, { action: "save_draft", policy, expectedRevision: state.revision, idempotencyKey: randomUUID(), reason: "真实计次隔离验证" }); state = await repo.read();
    await repo.execute(actor, { action: "publish", effectiveAt: null, expectedRevision: state.revision, idempotencyKey: randomUUID(), reason: "真实计次隔离验证" });
  }
  beforeEach(async () => { await publish(); });
  const create = (h: Harness, input = h.createInput()) => h.request("/api/ai/agent-tasks/creative", input);
  const cancel = (h: Harness, id: string) => h.request(`/api/ai/agent-tasks/${id}/cancel`, { idempotencyKey: randomUUID() });
  const allowance = (h: Harness) => readExperienceAvailability(db, h.userId, "product");
  async function finish(h: Harness) { await h.due(); await h.runtime().scheduler.runOnce(); }
  it("admits 30 shared daily tasks despite expired paid credits and the old daily limit 20, then refuses 31", async()=>{
    const h=await setup();
    await db.query("update ai_credit_accounts set cycle_ends_at=clock_timestamp()-interval '1 day' where user_id=$1",[h.userId]);
    let task: Awaited<ReturnType<ReturnType<Harness['runtime']>['service']['get']>> | undefined;
    for(let i=0;i<29;i++) {
      const input=h.createInput(), response=await create(h,input);
      expect(response.status,JSON.stringify(await response.json())).toBe(202); await finish(h);
      task=await h.runtime().service.get(h.userId,input.idempotencyKey);expect(task.state).toBe('completed');
    }
    const confirmation=await h.runtime().service.confirm(h.userId,task!.id,{...task!.design!,idempotencyKey:randomUUID()});
    const response=await h.request('/api/ai/agent-tasks/display',{idempotencyKey:randomUUID(),expectedPriceVersion:h.policies.display.priceVersion,
      input:{projectId:h.projectId,modelId:randomUUID(),selection:{confirmationId:confirmation.confirmationId,sourceTaskId:task!.design!.taskId,
      sourceTaskVersion:task!.design!.taskVersion,identityFingerprintSha256:task!.design!.identitySha256,outputs:['model_display','scene'],scene:'snow'}}});
    expect(response.status,JSON.stringify(await response.json())).toBe(202);await finish(h);
    expect(await allowance(h)).toMatchObject({dailyLimit:30,dailyRemaining:0});
    const budget=decodeAiGenerationBudget(await h.generations.getBudget(h.userId,'product','synthetic','test'));
    expect(budget).toMatchObject({dailyUsed:30,dailyLimit:30,canGenerate:false,blockedReason:'AI_EXPERIENCE_LIMIT'});
    expect((await create(h)).status).toBe(429);
    expect(await h.credit()).toMatchObject({available_credits:0,reserved_credits:0,lifetime_charged_credits:0});
  },60000);
  it("serializes the last allowance and replays an identical intent once",async()=>{
    const p=sample();p.daily.total=1;p.protection.concurrent=3;await publish(p);const h=await setup(),input=h.createInput();
    const other=h.createInput();
    const [first,replay,competitor]=await Promise.all([create(h,input),create(h,input),create(h,other)]);
    expect(first.status).toBe(replay.status);
    expect([first.status,competitor.status].sort()).toEqual([202,429]);
    const winner=first.status===202?input:other;
    expect((await create(h,winner)).status).toBe(202);
    const reservations=await db.query("select generation_id from ai_credit_reservations where user_id=$1",[h.userId]);
    expect(reservations.rows).toEqual([{generation_id:winner.idempotencyKey}]);
    expect(await allowance(h)).toMatchObject({dailyRemaining:0});await cancel(h,winner.idempotencyKey);
    expect(await allowance(h)).toMatchObject({dailyRemaining:1});
    expect(await h.credit()).toMatchObject({available_credits:0,reserved_credits:0});
  });
  it("returns failed delivery quota and never mints paid credits",async()=>{
    const h=await setup(),input=h.createInput();h.controls.status='failed';
    expect((await create(h,input)).status).toBe(202);await finish(h);
    expect((await h.runtime().service.get(h.userId,input.idempotencyKey)).state).toBe('failed');
    expect(await allowance(h)).toMatchObject({dailyRemaining:30});
    expect(await h.credit()).toMatchObject({available_credits:0,reserved_credits:0,lifetime_charged_credits:0});
  });
  it("preserves account suspension and a manually closed concurrency limit",async()=>{
    const h=await setup();await db.query("update ai_credit_accounts set active_limit=0 where user_id=$1",[h.userId]);
    expect(decodeAiGenerationBudget(await h.generations.getBudget(h.userId,'product','synthetic','test'))).toMatchObject({canGenerate:false,activeLimit:0,blockedReason:'AI_ACTIVE_LIMIT_EXCEEDED'});
    expect((await create(h)).status).toBe(429);await db.query("update ai_credit_accounts set active_limit=3 where user_id=$1",[h.userId]);
    await db.query("update profiles set account_status='suspended' where id=$1",[h.userId]);expect((await create(h)).status).toBe(403);
  });
  it("uses valid paid credits after daily allowance and still rejects expired paid funding",async()=>{
    const p=sample();p.daily.total=0;await publish(p);const h=await setup(2),input=h.createInput();
    expect((await create(h,input)).status).toBe(202);await finish(h);
    expect(await h.credit()).toMatchObject({available_credits:1,reserved_credits:0,lifetime_charged_credits:1});
    await db.query("update ai_credit_accounts set cycle_ends_at=clock_timestamp()-interval '1 day' where user_id=$1",[h.userId]);
    expect((await create(h)).status).toBe(429);
  });
  it("preserves a current cycle when reset configuration changes and restores next-day allowance",async()=>{
    const h=await setup(),input=h.createInput();await create(h,input);await finish(h);const before=await allowance(h);
    const p=sample();p.reset.hour=12;await publish(p);expect(await allowance(h)).toMatchObject({dailyRemaining:29,resetsAt:before!.resetsAt});
    await db.query("update ai_experience_runtime.cycles set starts_at=starts_at-interval '2 days',ends_at=ends_at-interval '2 days' where user_id=$1",[h.userId]);
    await db.query("update ai_experience_runtime.reservations set admitted_at=admitted_at-interval '2 days' where user_id=$1",[h.userId]);
    expect(await allowance(h)).toMatchObject({dailyRemaining:30});expect((await create(h)).status).toBe(202);
  });
  const insertJob = (tx: import('../../server/core/database.ts').QueryExecutor,user:string,id:string) => tx.query(`insert into ai_generation_jobs(id,user_id,kind,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits)
    values($1,$2,'product','test','test','live','test only','{}',repeat('a',64),'test-v1',1)`,[id,user]);
  it.each(['missing','wrong-feature','wrong-cycle'])("rejects %s reservation at the actual database trigger",async(mode)=>{
    const h=await setup(),id=randomUUID();
    await expect(db.run(async tx=>{
      await tx.query('select user_id from ai_credit_accounts where user_id=$1 for update',[h.userId]);
      if(mode!=='missing'){
        await reserveExperience(tx,h.userId,id,'product',1,1);
        if(mode==='wrong-feature')await tx.query("update ai_experience_runtime.reservations set feature='display' where generation_id=$1",[id]);
        else await tx.query("update ai_experience_runtime.reservations set cycle_start=admitted_at where generation_id=$1",[id]);
      }
      await insertJob(tx,h.userId,id);
    })).rejects.toThrow('AI_EXPERIENCE_RESERVATION_REQUIRED');
  });
  it("honors the policy effective at reservation admission across a concurrent publication",async()=>{
    const h=await setup(),id=randomUUID(),stop=Error('rollback synthetic transaction');
    await expect(db.run(async tx=>{
      await tx.query('select user_id from ai_credit_accounts where user_id=$1 for update',[h.userId]);
      await reserveExperience(tx,h.userId,id,'product',1,1);
      const changed=sample();changed.daily.total=0;await publish(changed);
      await insertJob(tx,h.userId,id);throw stop;
    })).rejects.toBe(stop);
    expect((await create(h)).status).toBe(429);
  });
  it("accepts the next reserved attempt without reusing the released previous attempt",async()=>{
    const h=await setup(),id=randomUUID(),stop=Error('rollback synthetic retry');
    await expect(db.run(async tx=>{
      await tx.query('select user_id from ai_credit_accounts where user_id=$1 for update',[h.userId]);
      await reserveExperience(tx,h.userId,id,'product',1,1);await insertJob(tx,h.userId,id);
      await tx.query("update ai_generation_jobs set status='processing',attempt_count=1,lease_owner='synthetic',lease_until=now()+interval '1 minute',started_at=now() where id=$1",[id]);
      await tx.query("update ai_generation_jobs set status='failed',lease_owner=null,lease_until=null,error_code='AI_TEST',error_message='test only',completed_at=now() where id=$1",[id]);
      await tx.query("update ai_experience_runtime.reservations set state='released' where generation_id=$1",[id]);
      await reserveExperience(tx,h.userId,id,'product',2,1);
      await tx.query("update ai_generation_jobs set status='queued',completed_at=null,error_code=null,error_message=null where id=$1",[id]);
      expect((await tx.query("select count(*)::int n from ai_experience_runtime.reservations where generation_id=$1 and state='reserved'",[id])).rows[0]?.n).toBe(1);throw stop;
    })).rejects.toBe(stop);
  });

});
