// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { ExperiencePolicy } from "../../shared/ai-experience-policy.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { aiExperienceReleaseMigrations } from "../../server/candidates/ai-experience-release-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { installOutputReviewSchema } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { installExperiencePolicySchema } from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import { installExperienceRuntime } from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import { createPostgresExperiencePolicyRepository } from "../../server/storage/postgres/ai-experience-policy-repository.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createAgentAppClient, prepareCreative, prepareConfirmation } from "../../apps/mobile/src/shared/ai/agentClient/index.ts";
import { creationTaskCredits } from "../../apps/mobile/src/features/create/creationTaskCredits.ts";
const connection = process.env.AGENT_FUNDING_TEST_DATABASE_URL;
if (connection !== undefined && connection !== "postgresql://postgres:local_supervision_test@127.0.0.1:56442/postgres") throw Error("ISOLATED_AGENT_FUNDING_DATABASE_REQUIRED");
type Harness = Awaited<ReturnType<typeof agentAppFixture>>;
const policy = (daily = 30): ExperiencePolicy => ({ daily: { total: daily }, reset: { hour: 0, timezone: "Asia/Shanghai" }, protection: { concurrent: 1, requestsPerMinute: 60, cooldownSeconds: 0 }, purchase: { enabled: false, minimumPaidFen: 10000, creation: 2, display: 3, monthlyOrderCap: 2, expiresDays: 30 } });
describe.skipIf(!connection).sequential("task funding over real HTTP and the installed launch ledger", () => {
  let admin: Database, db: Database, actor: string; const name = "agent_funding_" + randomUUID().replaceAll("-", ""), fixtures: Harness[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: connection! }); await admin.query(`create database ${name}`);
    const url = new URL(connection!); url.pathname = "/" + name; db = createPostgresDatabase({ connectionString: url.toString() });
    for (const file of ["0002_creative_profiles.sql", "0003_durable_creative_tasks.sql", "0005_model_invocation_allowances.sql"])
      await db.query((await readFile(`ido-ai-engine/backend/migrations/${file}`, "utf8")).replaceAll("\r\n", "\n"));
    await applyPostgresMigrations(db, designerOrderIntentsMigrations);
    await installDesignerGenerationSchema(db); await installCreativeMaterialSchema(db); await installOutputReviewSchema(db);
    await applyPostgresMigrations(db, aiExperienceReleaseMigrations); await installExperiencePolicySchema(db); await installExperienceRuntime(db);
    actor = (await setup()).userId;
  }, 60000);
  afterAll(async () => { for (const h of fixtures) await h.close(); await db?.close(); if (admin) { await admin.query(`drop database if exists ${name} with (force)`); await admin.query("drop role if exists ido_display_source_eraser_v1"); await admin.close(); } });
  async function setup(credits = 10) { const h = await agentAppFixture(db, 300, "release_undelivered_v1"); fixtures.push(h); await db.query("update ai_credit_accounts set available_credits=$2 where user_id=$1", [h.userId, credits]); return h; }
  async function publish(daily = 30) { const repo = createPostgresExperiencePolicyRepository(db); let state = await repo.read(); await repo.execute(actor, { action: "save_draft", policy: policy(daily), expectedRevision: state.revision, idempotencyKey: randomUUID(), reason: "Isolated task billing" }); state = await repo.read(); await repo.execute(actor, { action: "publish", effectiveAt: null, expectedRevision: state.revision, idempotencyKey: randomUUID(), reason: "Isolated task billing" }); }
  function client(h: Harness) { return createAgentAppClient({ accountId: h.userId, assertSessionBinding() {}, transport: createMobileApiClient({ configuration: { status: "configured", baseUrl: h.base, timeoutMs: 5000 }, metadata: { platform: "android", version: "billing-integration" }, sessionProvider: { readAccessSession: async () => ({ accessToken: h.userId, sessionBinding: h.userId }), recoverAccessSession: async () => null } }) }); }
  async function create(h: Harness) { const c = client(h), terms = (await c.policies()).creative; return { c, receipt: await c.create(prepareCreative(h.userId, randomUUID(), terms, { projectId: h.projectId, requestText: "Synthetic design" })) }; }
  async function finish(h: Harness) { await h.due(); await h.runtime().scheduler.runOnce(); }
  it("keeps pre-policy task billing unchanged even when the client negotiates", async () => {
    const h = await setup(), { c, receipt } = await create(h); expect(receipt.item.billing.funding).toBeUndefined();
    await finish(h); const done = await c.get(receipt.reference); expect(done.billing.funding).toBeUndefined(); expect(creationTaskCredits(done)).toBe(1);
  });
  it("negotiates free task evidence for create/get/list/history/confirmation/progress without exposing it to installed clients", async () => {
    await publish(); const h = await setup(0), { c, receipt } = await create(h), funding = { source: "daily", reservedCredits: 0, chargedCredits: 0 };
    expect(receipt.item.billing).toMatchObject({ credits: 1, state: "reserved", funding }); await finish(h);
    const done = await c.get(receipt.reference); expect(done.billing).toMatchObject({ credits: 1, state: "charged", funding }); expect(creationTaskCredits(done)).toBe(0);
    await c.confirm(prepareConfirmation(h.userId, randomUUID(), done));
    expect((await c.getConfirmedWork(done.id)).item.billing.funding).toEqual(funding);
    expect((await c.list(h.projectId))[0]!.billing.funding).toEqual(funding); expect((await c.history()).items[0]!.billing.funding).toEqual(funding);
    for (const path of [`/api/ai/agent-tasks/${done.id}`, `/api/ai/agent-tasks?projectId=${h.projectId}`, "/api/ai/agent-tasks/history", `/api/ai/agent-tasks/${done.id}/confirmation`, `/api/ai/agent-tasks/${done.id}/progress`]) {
      const legacy = await h.request(path); expect(legacy.status).toBe(200); expect(JSON.stringify(await legacy.json())).not.toContain('"funding"'); if (!path.endsWith("/progress")) expect(legacy.headers.get("vary")).toContain("X-IDO-Agent-Billing");
      const current = await fetch(h.base + path, { headers: { Authorization: "Bearer " + h.userId, "X-IDO-Agent-Billing": "1" } }); expect(current.status).toBe(200); if (path.endsWith("/progress")) expect(JSON.stringify(await current.json())).not.toContain('"funding"'); else expect(JSON.stringify(await current.json())).toContain('"funding"');
    }
    expect(await c.progress(receipt.reference)).toMatchObject({ id: done.id });
    await publish(0); expect((await c.get(receipt.reference)).billing.funding).toEqual(funding);
    expect(await h.credit()).toMatchObject({ available_credits: 0, reserved_credits: 0, lifetime_charged_credits: 0 });
  });
  it("keeps paid reservations distinct from actual charges and cancellation receipt contract", async () => {
    await publish(0); const h = await setup(), { c, receipt } = await create(h);
    expect(receipt.item.billing.funding).toEqual({ source: "credits", reservedCredits: 1, chargedCredits: 0 }); expect(creationTaskCredits(receipt.item)).toBe(0);
    const cancelled = await c.cancel(receipt.reference, randomUUID()); expect(cancelled.item.billing.funding).toEqual({ source: "credits", reservedCredits: 0, chargedCredits: 0 }); expect(cancelled.resolution.releasedCredits).toBe(1);
    const next = await create(h); await finish(h); const done = await next.c.get(next.receipt.reference); expect(done.billing.funding).toEqual({ source: "credits", reservedCredits: 0, chargedCredits: 1 }); expect(creationTaskCredits(done)).toBe(1);
    expect(await h.credit()).toMatchObject({ available_credits: 9, reserved_credits: 0, lifetime_charged_credits: 1 });
  });
  it("refuses backend retry and preserves funding on terminal App tasks instead of inventing a second attempt", async () => {
    await publish(); const h = await setup(); h.controls.status = "failed"; const { c, receipt } = await create(h); await finish(h);
    const before = await c.get(receipt.reference), credit = await h.credit(); expect(before).toMatchObject({ state: "failed", billing: { state: "released", funding: { source: "daily", reservedCredits: 0, chargedCredits: 0 } } });
    // App failure settlement has no legacy manual queue. Create a synthetic admin review
    // using its real failed-attempt evidence; every installed source guard remains enabled.
    const manual = (await db.query<{ id: string }>(`insert into ai_manual_tasks(generation_id,user_id,task_type,source_type,source_id,title,priority,reason)
      select j.id,j.user_id,'generation_failure','generation_attempt',j.id::text||':'||j.attempt_count::text,'AI 生成任务失败',
        case when j.retryable then 'medium' else 'high' end,ai_generation_failure_reason(c.error_code)
      from ai_generation_jobs j join ai_generation_cost_events c on c.generation_id=j.id and c.attempt_count=j.attempt_count
      where j.id=$1 returning id`, [receipt.item.id])).rows[0]!;
    expect(manual).toBeDefined();
    await h.generations.operateManualTask(actor, manual.id, { action: "claim", reason: "Isolated claim", expectedTaskStatus: "open", expectedTaskVersion: 1, expectedGenerationStatus: null, expectedGenerationAttemptCount: null, idempotencyKey: randomUUID() }, "a".repeat(64));
    await publish(0);
    await expect(h.generations.operateManualTask(actor, manual.id, { action: "retry_generation", reason: "Isolated retry", expectedTaskStatus: "in_progress", expectedTaskVersion: 2, expectedGenerationStatus: "failed", expectedGenerationAttemptCount: 1, idempotencyKey: randomUUID() }, "b".repeat(64))).rejects.toMatchObject({ code: "AI_MANUAL_TASK_GENERATION_CONFLICT" });
    await expect(db.query("update ai_generation_jobs set retryable=true where id=$1", [receipt.item.id])).rejects.toThrow("AI_AGENT_FAILURE_IMMUTABLE");
    expect((await c.get(receipt.reference)).billing).toEqual(before.billing); expect(await h.credit()).toEqual(credit);
    expect((await db.query("select count(*)::int n from ai_experience_runtime.reservations where generation_id=$1", [receipt.item.id])).rows[0]?.n).toBe(1);
  });
  it("preserves purchase-granted usage independently of the paid credit balance", async () => {
    await publish(0); const h = await setup(0), orderId = randomUUID();
    // Synthetic order/grant fixture only; no payment provider or real purchase is invoked.
    await db.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,shipping_fee,total,idempotency_key,checkout_request_fingerprint)
      values($1::uuid,$1::text,$2::uuid,'pending_payment','unpaid',100,0,100,$1,repeat('a',64))`, [orderId,h.userId]);
    await db.query(`insert into ai_experience_runtime.grants(order_id,user_id,policy_version,creation,display,granted_at,expires_at,month_key,paid_goods_fen)
      values($1,$2,(select max(version) from ai_experience_policy.releases),1,1,clock_timestamp(),clock_timestamp()+interval '1 day','synthetic',10000)`, [orderId,h.userId]);
    const { c, receipt } = await create(h); await finish(h); const done = await c.get(receipt.reference);
    expect(done.billing.funding).toEqual({ source: "purchase", reservedCredits: 0, chargedCredits: 0 }); expect(creationTaskCredits(done)).toBe(0);
    expect(await h.credit()).toMatchObject({ available_credits: 0, lifetime_charged_credits: 0 });
  });
  it("keeps default create and cancellation receipts free of new fields", async () => {
    await publish(); const h = await setup(0), input = h.createInput();
    const created = await h.request("/api/ai/agent-tasks/creative", input); expect(created.status).toBe(202);
    const item = (await created.json()).item; expect(Object.keys(item.billing).sort()).toEqual(["credits", "failurePolicy", "priceVersion", "state", "undeliveredPolicy"].sort());
    const cancelled = await h.request(`/api/ai/agent-tasks/${input.idempotencyKey}/cancel`, { idempotencyKey: randomUUID() });
    expect(cancelled.status).toBe(200); const result = await cancelled.json(); expect(result.item.billing.funding).toBeUndefined(); expect(result.resolution.releasedCredits).toBe(1);
  });
  it.each([30, 0])("reports zero consumption after failed funding with daily limit %i", async daily => {
    await publish(daily); const h = await setup(daily ? 0 : 10); h.controls.status = "failed"; const { c, receipt } = await create(h); await finish(h);
    const done = await c.get(receipt.reference); expect(done.billing.funding).toEqual({ source: daily ? "daily" : "credits", reservedCredits: 0, chargedCredits: 0 }); expect(creationTaskCredits(done)).toBe(0);
    expect(done).toMatchObject({ state: "failed", billing: { state: "released" } }); expect(await h.credit()).toMatchObject({ available_credits: daily ? 0 : 10, lifetime_charged_credits: 0 });
  });
});
