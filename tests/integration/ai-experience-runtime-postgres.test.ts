// @vitest-environment node
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { ExperiencePolicy } from "../../shared/ai-experience-policy.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { installExperiencePolicySchema } from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import { installExperienceRuntime } from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import { createPostgresExperiencePolicyRepository } from "../../server/storage/postgres/ai-experience-policy-repository.ts";
import { readExperienceAvailability } from "../../server/storage/postgres/ai-experience-runtime.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { decodeAiGenerationBudget } from "../../apps/mobile/src/shared/ai/aiDecoder.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createAgentAppClient, prepareCreative } from "../../apps/mobile/src/shared/ai/agentClient/index.ts";
const connection = process.env.EXPERIENCE_POLICY_TEST_DATABASE_URL;
if (connection !== undefined && connection !== "postgresql://experience_test:synthetic_only@127.0.0.1:56448/experience_test") throw Error("ISOLATED_EXPERIENCE_DATABASE_REQUIRED");
const sample = (): ExperiencePolicy => ({ daily: { total: 2 }, reset: { hour: 0, timezone: "Asia/Shanghai" },
  protection: { concurrent: 1, requestsPerMinute: 6, cooldownSeconds: 0 },
  purchase: { enabled: false, minimumPaidFen: 10000, creation: 2, display: 3, monthlyOrderCap: 2, expiresDays: 30 } });
type Harness = Awaited<ReturnType<typeof agentAppFixture>>;
describe.skipIf(!connection).sequential("live generation allowance and purchase ledger", () => {
  let admin: Database, db: Database, actor: string; const name = `experience_runtime_${randomUUID().replaceAll("-", "")}`, fixtures: Harness[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: connection! }); await admin.query(`create database ${name}`);
    const url = new URL(connection!); url.pathname = `/${name}`; db = createPostgresDatabase({ connectionString: url.toString() });
    await applyPostgresMigrations(db, designerAppRuntimeMigrations); await installExperiencePolicySchema(db);
    const h = await setup(); actor = h.userId;
    await installExperienceRuntime(db); await installExperienceRuntime(db);
  }, 60000);
  afterAll(async () => { for (const h of fixtures) await h.close(); await db?.close(); if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); } });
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
  function client(h:Harness) {
    return createAgentAppClient({accountId:h.userId,assertSessionBinding(){},transport:createMobileApiClient({
      configuration:{status:"configured",baseUrl:h.base,timeoutMs:5000},metadata:{platform:"android",version:"experience-integration"},
      sessionProvider:{readAccessSession:async()=>({accessToken:h.userId,sessionBinding:h.userId}),recoverAccessSession:async()=>null},
    })});
  }
  it("works through the actual mobile API client without weakening immutable quote checks",async()=>{
    const h=await setup(), app=client(h), terms=await app.policies(), key=randomUUID();
    const command=prepareCreative(h.userId,key,terms.creative,{projectId:h.projectId,requestText:"蓝色滑雪服"});
    const receipt=await app.create(command);expect(receipt.item.billing).toMatchObject({failurePolicy:"delivered",undeliveredPolicy:terms.creative.undeliveredPolicy});
    await finish(h);expect(await app.getOwnedTask(key)).toMatchObject({state:"completed",billing:{failurePolicy:"delivered"}});
    expect(await app.create(command)).toMatchObject({replayed:true});
  });
  it("delivers the recovery time through the mobile network error mapping",async()=>{
    const p=sample();p.daily.total=0;await publish(p);const h=await setup(),app=client(h),terms=await app.policies();
    await expect(app.create(prepareCreative(h.userId,randomUUID(),terms.creative,{projectId:h.projectId,requestText:"蓝色滑雪服"})))
      .rejects.toMatchObject({code:"AI_EXPERIENCE_LIMIT",status:429,details:{retryAt:null}});
    p.daily.total=1;await publish(p);await create(h);await finish(h);
    await expect(app.create(prepareCreative(h.userId,randomUUID(),terms.creative,{projectId:h.projectId,requestText:"蓝色滑雪服"})))
      .rejects.toMatchObject({code:"AI_EXPERIENCE_LIMIT",status:429,details:{retryAt:expect.any(String)}});
  });
  // User decision 2026-11-08: one daily allowance per user, shared by creation and display.
  it("draws creation and display from one shared daily allowance", async () => {
    const p = sample(); p.daily.total = 2; p.protection.concurrent = 10; await publish(p); const h = await setup();
    const input = h.createInput(); expect((await create(h, input)).status).toBe(202); await finish(h);
    expect(await readExperienceAvailability(db, h.userId, "scene")).toMatchObject({ feature: "display", dailyLimit: 2, dailyRemaining: 1 });
    const task = await h.runtime().service.get(h.userId, input.idempotencyKey);
    const confirmation = await h.runtime().service.confirm(h.userId, input.idempotencyKey, { ...task.design!, idempotencyKey: randomUUID() });
    expect((await h.request("/api/ai/agent-tasks/display", { idempotencyKey: randomUUID(), expectedPriceVersion: h.policies.display.priceVersion,
      input: { projectId: h.projectId, modelId: randomUUID(), selection: { confirmationId: confirmation.confirmationId, sourceTaskId: task.design!.taskId,
        sourceTaskVersion: task.design!.taskVersion, identityFingerprintSha256: task.design!.identitySha256, outputs: ["model_display", "scene"], scene: "snow" } } })).status).toBe(202);
    expect(await allowance(h)).toMatchObject({ feature: "creation", dailyLimit: 2, dailyRemaining: 0 });
    expect(await readExperienceAvailability(db, h.userId, "scene")).toMatchObject({ feature: "display", dailyRemaining: 0 });
    expect((await create(h)).status).toBe(429);
  });
  it("does not seed the former 100-credit starter pool for a new account", async()=>{
    const h=await agentAppFixture(db);fixtures.push(h);expect((await create(h)).status).toBe(202);
    expect(await h.credit()).toMatchObject({available_credits:0,reserved_credits:1});await finish(h);
  });
  it("uses the published daily allowance with no paid credits and returns authoritative budget", async () => {
    const h = await setup(), input = h.createInput(); expect((await create(h, input)).status).toBe(202);
    expect(await h.credit()).toMatchObject({ available_credits: 0, reserved_credits: 1, lifetime_charged_credits: 0 });
    await finish(h); expect((await h.runtime().service.get(h.userId, input.idempotencyKey)).state).toBe("completed");
    expect(await h.credit()).toMatchObject({ available_credits: 0, reserved_credits: 0, lifetime_charged_credits: 0 });
    expect(await allowance(h)).toMatchObject({ dailyRemaining: 1 });
    expect(decodeAiGenerationBudget(await h.generations.getBudget(h.userId, "product", "synthetic", "test"))).toMatchObject({ canGenerate: true, experience: { dailyRemaining: 1 } });
  });
  it("replays concurrent clicks once and enforces concurrency across new keys", async () => {
    const h = await setup(), input = h.createInput();
    expect((await Promise.all([create(h, input), create(h, input)])).map(r => r.status)).toEqual([202,202]);
    expect((await create(h)).status).toBe(429);
    expect((await db.query("select * from ai_experience_runtime.reservations where user_id=$1", [h.userId])).rows).toHaveLength(1);
    expect((await cancel(h, input.idempotencyKey)).status).toBe(200);
    expect(await allowance(h)).toMatchObject({ dailyRemaining: 2 });
    expect(await h.credit()).toMatchObject({ available_credits: 0, reserved_credits: 0 });
  });
  it("releases an upstream failure under the previous hold policy without giving paid credits", async () => {
    const h = await setup(), input = h.createInput(); h.controls.status = "failed";
    expect((await create(h, input)).status).toBe(202); await finish(h);
    expect(await h.runtime().service.get(h.userId, input.idempotencyKey)).toMatchObject({ state: "failed", billing: { state: "released" } });
    expect(await allowance(h)).toMatchObject({ dailyRemaining: 2 });
    expect(await h.credit()).toMatchObject({ available_credits: 0, reserved_credits: 0, lifetime_charged_credits: 0 });
  });
  it("counts cancelled and failed submissions for rate protection", async () => {
    const p = sample(); p.protection.requestsPerMinute = 1; await publish(p);
    const h = await setup(), input = h.createInput(); expect((await create(h,input)).status).toBe(202); await cancel(h,input.idempotencyKey);
    const response = await create(h); expect(response.status).toBe(429); expect(await response.json()).toMatchObject({ code: "AI_EXPERIENCE_RATE_LIMIT", details: { retryAt: expect.any(String) } });
    expect(await allowance(h)).toMatchObject({ dailyRemaining: 2 });
  });
  it("applies a cooldown longer than a minute and keeps existing daily usage after policy edits", async () => {
    const h = await setup(), input=h.createInput(); await create(h,input); await finish(h);
    const p=sample(); p.protection.cooldownSeconds=300; p.daily.total=1; await publish(p);
    await db.query("update ai_experience_runtime.reservations set admitted_at=clock_timestamp()-interval '2 minutes' where user_id=$1",[h.userId]);
    expect(await allowance(h)).toMatchObject({ dailyRemaining: 0, blockedReason: "AI_EXPERIENCE_RATE_LIMIT" });
  });
  it("does not change a current cycle when the reset hour changes", async () => {
    const h=await setup(), input=h.createInput(); await create(h,input); await finish(h); const before=await allowance(h);
    const p=sample(); p.reset.hour=12; await publish(p);
    expect(await allowance(h)).toMatchObject({dailyRemaining:1,resetsAt:before!.resetsAt});
  });
  it("recovers the daily allowance after a completed cycle without carrying old refunds into the new day",async()=>{
    const h=await setup(),input=h.createInput();await create(h,input);await finish(h);
    await db.query("update ai_experience_runtime.reservations set admitted_at=admitted_at-interval '1 day',cycle_start=cycle_start-interval '1 day',cycle_end=cycle_end-interval '1 day' where user_id=$1",[h.userId]);
    await db.query("update ai_experience_runtime.cycles set starts_at=starts_at-interval '1 day',ends_at=ends_at-interval '1 day' where user_id=$1",[h.userId]);
    expect(await allowance(h)).toMatchObject({dailyRemaining:2});
    await create(h);await finish(h);expect(await allowance(h)).toMatchObject({dailyRemaining:1});
  });
  it("serializes competing admissions for the final daily use without overspending",async()=>{
    const p=sample();p.daily.total=1;p.protection.concurrent=10;await publish(p);const h=await setup();
    const results=await Promise.all([create(h),create(h)]);expect(results.map(r=>r.status).sort()).toEqual([202,429]);await finish(h);
    expect(await h.credit()).toMatchObject({available_credits:0,reserved_credits:0});
  });
  it("retains paid credits and uses them only after free and purchase uses", async () => {
    const p=sample();p.daily.total=1;await publish(p); const h=await setup(7);
    await create(h);await finish(h);expect(await h.credit()).toMatchObject({available_credits:7});
    const second=h.createInput();await create(h,second);await finish(h);expect(await h.credit()).toMatchObject({available_credits:6,lifetime_charged_credits:1});
  });
  it("exposes the next recovery time when daily allowance is exhausted", async () => {
    const p=sample();p.daily.total=1;await publish(p);const h=await setup(); await create(h);await finish(h);
    const response=await create(h);expect(response.status).toBe(429); expect(await response.json()).toMatchObject({code:"AI_EXPERIENCE_LIMIT",details:{retryAt:expect.any(String)}});
    expect(decodeAiGenerationBudget(await h.generations.getBudget(h.userId,"product","test","test"))).toMatchObject({canGenerate:false,blockedReason:"AI_EXPERIENCE_LIMIT"});
  });
  // Shared allowance (user decision 2026-11-08): the creation and the display each use one of the 2 daily generations.
  it("accounts for display against the shared allowance through the actual display dispatch and completion", async () => {
    const h=await setup(), source=h.createInput();await create(h,source);await finish(h);
    const task=await h.runtime().service.get(h.userId,source.idempotencyKey);
    const confirmation=await h.runtime().service.confirm(h.userId,task.id,{...task.design!,idempotencyKey:randomUUID()});
    const id=randomUUID(),response=await h.request('/api/ai/agent-tasks/display',{idempotencyKey:id,expectedPriceVersion:h.policies.display.priceVersion,input:{projectId:h.projectId,modelId:randomUUID(),selection:{confirmationId:confirmation.confirmationId,sourceTaskId:task.design!.taskId,sourceTaskVersion:task.design!.taskVersion,identityFingerprintSha256:task.design!.identitySha256,outputs:['model_display','scene'],scene:'snow'}}});
    expect(response.status).toBe(202);await finish(h);expect((await h.runtime().service.get(h.userId,id)).state).toBe('completed');
    expect(await readExperienceAvailability(db,h.userId,'scene')).toMatchObject({dailyRemaining:0});expect(await allowance(h)).toMatchObject({dailyRemaining:0});
  });
  async function order(h:Harness, paid=true,total=150,shipping=10) {
    const id=randomUUID();await db.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,shipping_fee,total,idempotency_key,checkout_request_fingerprint,paid_at)
      values($1,$2,$3,'shipped',$4,$5,$6,$7,$1,repeat('a',64),case when $8 then clock_timestamp() else null end)`,[id,id,h.userId,paid?'paid':'unpaid',total-shipping,shipping,total,paid]);
    if(paid) {
      const payment=randomUUID(),event=randomUUID();
      await db.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,status) values($1,$2,'alipay',$3,$4,$5,'succeeded')",[payment,id,event,total,total*100]);
      await db.query(`insert into payment_provider_events(payment_id,order_id,source_event_key,outcome,provider,provider_event_id,provider_payment_id,
        verification_method,signature_verified,payload_hash,amount_minor,currency,occurred_at)
        values($1,$2,$3,'succeeded','alipay',$3,$3,'webhook_signature',true,repeat('a',64),$4,'CNY',clock_timestamp())`,[payment,id,event,total*100]);
    }
    await db.query("update orders set status='completed',completed_at=clock_timestamp() where id=$1",[id]);return id;
  }
  it("grants only verified completed purchases once, uses amount excluding shipping, and caps by order",async()=>{
    const p=sample();p.purchase.enabled=true;p.daily.total=0;await publish(p);const h=await setup();
    await order(h,false);await order(h,true,105,10);expect((await allowance(h))!.bonusRemaining).toBe(0);
    const id=await order(h);await db.query("update orders set status='completed' where id=$1",[id]);await order(h);await order(h);
    expect(await allowance(h)).toMatchObject({bonusRemaining:4});
    await create(h);await finish(h);expect(await allowance(h)).toMatchObject({bonusRemaining:3});expect(await h.credit()).toMatchObject({available_credits:0,lifetime_charged_credits:0});
  });
  it("preserves already granted rewards after config changes and expires them",async()=>{
    const p=sample();p.purchase.enabled=true;p.daily.total=0;await publish(p);const h=await setup();await order(h);
    p.purchase.enabled=false;await publish(p);expect(await allowance(h)).toMatchObject({bonusRemaining:2});
    await db.query("update ai_experience_runtime.grants set expires_at=clock_timestamp()-interval '1 second' where user_id=$1",[h.userId]);expect(await allowance(h)).toMatchObject({bonusRemaining:0});
  });
  it("removes the additional per-user counters at the authoritative account erasure transition",async()=>{
    const h=await setup();await create(h);await finish(h);
    await db.query("update profiles set account_status='deleted' where id=$1",[h.userId]);
    expect((await db.query("select * from ai_experience_runtime.reservations where user_id=$1",[h.userId])).rows).toHaveLength(0);
    expect((await db.query("select * from ai_experience_runtime.cycles where user_id=$1",[h.userId])).rows).toHaveLength(0);
  });
});
