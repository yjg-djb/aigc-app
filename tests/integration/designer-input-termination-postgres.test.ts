// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { createPostgresDesignerReferenceRepository } from "../../server/storage/postgres/designer-reference-repository.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { rejectUndispatchedDesignerInput } from "../../server/storage/postgres/designer-input-termination-repository.ts";
import { createDesignerReferenceService } from "../../server/orchestration/designer-reference-service.ts";
import { createDesignerSessionService } from "../../server/candidates/designer-session-service.ts";
import { createAgentAppRuntime } from "../../server/candidates/agent-app-runtime.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && !["postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app", "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app"].includes(url)) throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("undispatched designer input settlement", () => {
  let database: Database, admin: Database;
  const name = `designer_input_${randomUUID().replaceAll("-", "")}`, cleanups: (() => Promise<void>)[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const connection = new URL(url!); connection.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, designerAppRuntimeMigrations); await installDesignerGenerationSchema(database);
  }, 60000);
  afterAll(async () => { for (const close of cleanups.reverse()) await close(); await database?.close();
    if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); } });
  async function setup() {
    const h = await agentAppFixture(database); cleanups.push(h.close);
    const store = randomUUID(), product = randomUUID(), category = randomUUID();
    await database.query("insert into product_categories(id,name,slug) values($1::uuid,'服装',$2)", [category, category]);
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'输入结算测试店',$3,'merchant','active',clock_timestamp()+interval '1 day')", [store, h.userId, store]);
    await database.query("insert into products(id,store_id,category_id,name,category,base_price,status,cover_url) values($1::uuid,$2::uuid,$3::uuid,'测试夹克','服装',10,'active','https://catalog.example/template.png')", [product, store, category]);
    const engine = { guideConfigured: true, guideProvider: "synthetic", guideModel: "designer-test", guide: vi.fn(async () => designerGuide()) };
    const service = createDesignerSessionService(database, h.policies.creative, { engine, generationEnabled: true, generationFlowEnabled: true,
      allowance: { id: randomUUID(), maximumCalls: 10, dailyUserLimit: 10, expiresAt: new Date(Date.now() + 3600000).toISOString() } });
    const session = (await service.create(h.userId, { idempotencyKey: randomUUID(), template: { id: product, productId: product, title: "ignored", productType: "ignored" }, attributes: {} })).item;
    const id = randomUUID(), before = await h.credit();
    await service.turn(h.userId, session.id, { idempotencyKey: id, expectedVersion: 1, message: "保留剪裁，改为灰色山脊图案", attributes: {}, generation: { expectedPriceVersion: h.policies.creative.priceVersion } });
    await service.runOnce();
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=", "base64");
    const catalog = vi.fn(async () => ({ bytes, sha256: createHash("sha256").update(bytes).digest("hex"), contentType: "image/png" as const }));
    const references = createDesignerReferenceService({ repository: createPostgresDesignerReferenceRepository(database), storage: h.object.storage, catalog, origin: "https://app.example", ttlMs: 3600000 });
    const runtime = createAgentAppRuntime({ ...h.runtimeOptions(), designerReferences: references });
    return { h, id, product, catalog, runtime, before };
  }
  async function assertReleased(t: Awaited<ReturnType<typeof setup>>) {
    expect(await t.runtime.service.get(t.h.userId, t.id)).toMatchObject({ state: "failed", reason: "AI_DESIGNER_REFERENCE_UNAVAILABLE", canCancel: false, assets: [], billing: { state: "released" } });
    expect((await database.query("select reason,credits,failure_code from ai_agent_app_terminations where generation_id=$1::uuid", [t.id])).rows).toEqual([{ reason: "input_unavailable", credits: t.h.policies.creative.credits, failure_code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" }]);
    expect((await database.query("select status,provider_invoked,final_status from ai_credit_reservations where generation_id=$1::uuid", [t.id])).rows).toEqual([{ status: "released", provider_invoked: false, final_status: "cancelled" }]);
    expect((await t.h.credit())!.reserved_credits).toBe(0);
    expect(t.h.creative.createTask).not.toHaveBeenCalled();
  }
  it.each([false, true])("releases the original reservation when reference is invalid before dispatch (prepared=%s)", async prepared => {
    const t = await setup();
    const reserved = (await t.h.credit())!;
    if (prepared) {
      t.h.creative.preflightSubmission.mockRejectedValueOnce(Error("synthetic preflight outage"));
      await expect(t.runtime.scheduler.runOnce()).rejects.toThrow();
      expect((await database.query("select state from ai_agent_submissions where generation_id=$1::uuid", [t.id])).rows).toEqual([{ state: "prepared" }]);
      await t.h.due();
    }
    await database.query("update products set cover_url='https://catalog.example/changed.png' where id=$1::uuid", [t.product]);
    await t.runtime.scheduler.runOnce(); await assertReleased(t);
    expect((await t.h.credit())!.available_credits).toBe(Number(reserved.available_credits) + t.h.policies.creative.credits);
    const after = await t.h.credit(); await t.runtime.scheduler.runOnce(); expect(await t.h.credit()).toEqual(after);
  });
  it("does not interpret a transient catalog network failure as invalid input or retry generation", async () => {
    const t = await setup(), reserved = await t.h.credit();
    t.catalog.mockRejectedValueOnce(Error("synthetic network outage"));
    await expect(t.runtime.scheduler.runOnce()).rejects.toThrow();
    expect(await t.h.credit()).toEqual(reserved);
    expect((await database.query("select reason from ai_agent_app_terminations where generation_id=$1::uuid", [t.id])).rows).toEqual([]);
    expect(await t.runtime.service.get(t.h.userId, t.id)).toMatchObject({ canCancel: true, billing: { state: "reserved" } });
    expect(t.h.creative.createTask).not.toHaveBeenCalled();
    await t.h.due(); await t.runtime.scheduler.runOnce();
    expect(t.h.creative.createTask).toHaveBeenCalledOnce();
    expect((await t.runtime.service.get(t.h.userId, t.id)).state).toBe("completed");
  });
  it("requires the live worker fence, releases once, and preserves atomic rollback on a receipt failure", async () => {
    const t = await setup(), reserved = await t.h.credit();
    const claim = (await createPostgresAgentAppTaskRepository(database).claim("creative", t.h.policies.creative.scopeHash, "input-fence", 300))!;
    expect(await rejectUndispatchedDesignerInput(database, { ...claim, fence: { ...claim.fence, workerId: "another-worker" } })).toBe(false);
    const failing: Database = { query: (sql, p) => database.query(sql, p), health: () => database.health(), close: async () => {},
      run: fn => database.run(tx => fn({ async query<Row extends object>(sql: string, p?: readonly unknown[]) { const result = await tx.query<Row>(sql, p);
        if (sql.startsWith("insert into ai_agent_app_terminations")) throw Error("synthetic receipt transaction fault"); return result; } })) };
    await expect(rejectUndispatchedDesignerInput(failing, claim)).rejects.toThrow("synthetic receipt transaction fault");
    expect(await t.h.credit()).toEqual(reserved);
    expect((await database.query("select reason from ai_agent_app_terminations where generation_id=$1::uuid", [t.id])).rows).toEqual([]);
    expect(await rejectUndispatchedDesignerInput(database, claim)).toBe(true); await assertReleased(t);
    const released = await t.h.credit();
    expect(await rejectUndispatchedDesignerInput(database, claim)).toBe(true); expect(await t.h.credit()).toEqual(released);
  });
  it("never releases an in-flight or unknown invocation even if the input later becomes unavailable", async () => {
    const t = await setup(); let enter!: () => void, release!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; }), released = new Promise<void>(resolve => { release = resolve; });
    t.h.creative.createTask.mockImplementationOnce(async () => { enter(); await released; throw Error("synthetic lost dispatch receipt"); });
    const run = t.runtime.scheduler.runOnce(), rejection = expect(run).rejects.toThrow();
    try {
      await entered; const reserved = await t.h.credit();
      const job = (await t.h.generations.findJob(t.h.userId, t.id))!;
      expect(job.provider_invoked).toBe(true);
      expect(await rejectUndispatchedDesignerInput(database, { agent: "creative", scopeHash: t.h.policies.creative.scopeHash, job,
        fence: { generationId: t.id, userId: t.h.userId, attemptCount: job.attempt_count, workerId: job.lease_owner! } })).toBe(false);
      expect(await t.h.credit()).toEqual(reserved);
    } finally { release(); }
    await rejection;
    await database.query("update products set cover_url='https://catalog.example/changed.png' where id=$1::uuid", [t.product]);
    t.h.controls.notFound = true; await t.h.due(); await t.runtime.scheduler.runOnce();
    expect((await t.runtime.service.get(t.h.userId, t.id)).reason).toBe("AI_AGENT_RECEIPT_PENDING");
    expect((await t.h.credit())!.reserved_credits).toBe(t.h.policies.creative.credits);
    expect((await database.query("select reason from ai_agent_app_terminations where generation_id=$1::uuid", [t.id])).rows).toEqual([]);
    expect(t.h.creative.createTask).toHaveBeenCalledOnce();
  });
  it("preserves explicit user cancellation after installing the extension", async () => {
    const t = await setup();
    await t.runtime.service.cancel(t.h.userId, t.id, { idempotencyKey: randomUUID() });
    expect(await t.runtime.service.get(t.h.userId, t.id)).toMatchObject({ state: "cancelled", reason: "user_cancelled", billing: { state: "released" } });
    expect((await database.query("select worker_id,failure_code from ai_agent_app_terminations where generation_id=$1::uuid", [t.id])).rows).toEqual([{ worker_id: null, failure_code: null }]);
  });
});
