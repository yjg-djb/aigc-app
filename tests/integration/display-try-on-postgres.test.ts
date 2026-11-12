// @vitest-environment node
import { createPostgresWearableSourceRepository } from "../../server/storage/postgres/wearable-source-repository.ts";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { rollbackTryOnAppUpgrade, tryOnAppUpgradePlan } from "../../server/candidates/try-on-app-upgrade.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { captureWearableSources, createPostgresTryOnSourceRepository, resolveWearableSource } from "../../server/storage/postgres/display-try-on-repository.ts";
import { createPostgresTryOnSourceGrantRepository } from "../../server/storage/postgres/try-on-source-grant-repository.ts";
import { createTryOnSourceGrantService } from "../../server/orchestration/try-on-source-grant-service.ts";
import { tryOnSourceGrantHash } from "../../server/context/try-on-source-grant.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { createPostgresDisplaySubmissionRepository } from "../../server/storage/postgres/display-agent-submission-repository.ts";
import { captureAgentAppCommand } from "../../server/context/agent-app-task.ts";
import { captureTryOnIntent, type TryOnMediaPorts } from "../../server/context/display-try-on.ts";
import type { DisplaySubmission } from "../../server/context/display-agent-submission.ts";
import { createTryOnPreparationService } from "../../server/orchestration/display-try-on-preparation-service.ts";
import { createDisplayAgentPreparationService } from "../../server/orchestration/display-agent-preparation-service.ts";
import { createDisplayAgentSubmissionService } from "../../server/orchestration/display-agent-submission-service.ts";
import { createDisplayAgentResultService } from "../../server/orchestration/display-agent-result-service.ts";
import { createPostgresDisplayResultRepository } from "../../server/storage/postgres/display-agent-result-repository.ts";
import { createDisplayAgentArtifactAdapter } from "../../server/integrations/display-agent-artifact-adapter.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { displayResultWire } from "../fixtures/display-agent-result.ts";
import { assertVehicleDisplaySource, resolveVehicleDisplaySource } from "../../server/storage/postgres/vehicle-display-source.ts";

const url = process.env.TRY_ON_TEST_DATABASE_URL;
// Windows may reserve 56437; both accepted endpoints remain fixed loopback-only synthetic databases.
if (url !== undefined && !["postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app",
  "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app"].includes(url)) throw Error("ISOLATED_TRY_ON_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("outfit immutable source and existing display authority", () => {
  let database: Database, admin: Database; const name = `try_on_${randomUUID().replaceAll("-", "")}`, fixtures: Awaited<ReturnType<typeof agentAppFixture>>[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const connection = new URL(url!); connection.pathname = `/${name}`; database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, tryOnAppRuntimeMigrations);
  }, 30000);
  afterAll(async () => { for (const h of fixtures) await h.close(); await database?.close(); if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); } });
  async function setup() {
    const h = await agentAppFixture(database); fixtures.push(h); const original = h.creative.createTask.getMockImplementation()!; let productType = "shirt";
    h.creative.createTask.mockImplementation(async (user, input) => {
      const task = await original(user, input), result = task.result as { creative_agent: { design_brief: Record<string, unknown> } };
      result.creative_agent.design_brief.product_type = productType; return task;
    });
    const ids: string[] = [];
    for (const type of ["shirt", "trousers"]) {
      productType = type; const body = h.createInput(); await h.runtime().service.create(h.userId, "creative", body); await h.runtime().scheduler.runOnce();
      const completed = await h.runtime().service.get(h.userId, body.idempotencyKey);
      expect(completed.state).toBe("completed");
      expect((await h.request(`/api/ai/agent-tasks/${completed.id}/confirm`, { ...completed.design!, idempotencyKey: completed.id })).status).toBe(200);
      ids.push(body.idempotencyKey);
    }
    const intent = captureTryOnIntent({ projectId: h.projectId, mode: "try_on", modelId: randomUUID(), scene: "灰色自然光摄影棚",
      items: [{ source: "work", id: ids[0], slot: "top" }, { source: "work", id: ids[1], slot: "bottom" }] });
    const taskId = randomUUID(), command = captureAgentAppCommand("display", { idempotencyKey: taskId, expectedPriceVersion: h.policies.display.priceVersion, input: intent });
    const tasks = createPostgresAgentAppTaskRepository(database), sources = createPostgresTryOnSourceRepository(database), submissions = createPostgresDisplaySubmissionRepository(database);
    const media: TryOnMediaPorts = { async materialize(_user, source) {
      if (source.asset.kind !== "private_result") throw Error("fixture only owns creative results");
      return { url: `https://synthetic.invalid/${source.id}`, sha256: source.asset.record.sha256, contentType: source.asset.record.contentType, expiresAt: source.asset.record.expiresAt };
    }, async resolveModel() { return { url: "https://synthetic.invalid/person", sha256: "b".repeat(64), contentType: "image/png", expiresAt: new Date(Date.now() + 60000).toISOString() }; } };
    const tryOn = createTryOnPreparationService(sources, media);
    const legacy = createDisplayAgentPreparationService({ async resolve() { return null; } }, { async authorize() { throw Error("legacy not called"); } }, h.runtimeOptions().models);
    let loseReceipt = false; const upstream = new Map<string, string>();
    const agent = { submissionScope: h.policies.display.scopeHash, preflightSubmission: vi.fn(async () => {}),
      createTask: vi.fn(async (submission: DisplaySubmission) => { const id = randomUUID(); upstream.set(submission.generationId, id); if (loseReceipt) throw Error("synthetic lost receipt"); return { taskId: id, taskVersion: 3, status: "completed" as const }; }),
      findSubmission: vi.fn(async (submission: DisplaySubmission) => { const id = upstream.get(submission.generationId); return id ? { taskId: id, taskVersion: 3, status: "completed" as const } : null; }) };
    const service = createDisplayAgentSubmissionService(submissions, legacy, agent, tryOn);
    const claim = async () => { const result = await tasks.claim("display", h.policies.display.scopeHash, "outfit-test", 300); expect(result).not.toBeNull(); return result!; };
    return { h, intent, taskId, command, tasks, sources, submissions, service, claim, agent, setLost() { loseReceipt = true; } };
  }
  it("authorizes two owned works, reserves once concurrently, persists selection and dispatches once", async () => {
    const x = await setup(), list = await x.sources.list(x.h.userId, "work"); expect(list.items.map(item => item.slot).sort()).toEqual(["bottom", "top"]);
    expect(JSON.stringify(list)).not.toMatch(/https:|objectKey|sha256|snapshotJson/u);
    const results = await Promise.all([x.tasks.admit(x.h.userId, x.command, x.h.policies.display), x.tasks.admit(x.h.userId, x.command, x.h.policies.display)]);
    expect(results.map(value => value.replayed).sort()).toEqual([false, true]); expect((await x.tasks.find(x.h.userId, x.taskId))!.tryOn).toEqual({ modelId: x.intent.modelId, items: x.intent.items, scene: x.intent.scene });
    const before = await x.h.credit(), claimed = await x.claim();
    const dispatched = await Promise.all([x.service.submit(claimed.fence, x.intent), x.service.submit(claimed.fence, x.intent)]);
    expect(dispatched.filter(result => result.dispatched)).toHaveLength(1); expect(x.agent.createTask).toHaveBeenCalledOnce(); expect(await x.h.credit()).toEqual(before);
    expect((await database.query("select confirmation_id from ai_display_agent_submissions where generation_id=$1::uuid", [x.taskId])).rows[0]).toEqual({ confirmation_id: null });
    expect((await database.query("select count(*)::int amount from ai_credit_reservations where generation_id=$1::uuid", [x.taskId])).rows[0]).toEqual({ amount: 1 });
    await expect(database.query("update ai_try_on_items set slot='outerwear' where generation_id=$1::uuid and position=0", [x.taskId])).rejects.toThrow("AI_TRY_ON_SNAPSHOT_IMMUTABLE");
  });
  it("rejects foreign source, stale slot and reused key before another reservation", async () => {
    const x = await setup(); await expect(x.tasks.admit(x.h.foreign, x.command, x.h.policies.display)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    const wrong = captureAgentAppCommand("display", { idempotencyKey: randomUUID(), expectedPriceVersion: x.h.policies.display.priceVersion,
      input: { ...x.intent, items: [{ ...x.intent.items[0], slot: "outerwear" }] } });
    await expect(x.tasks.admit(x.h.userId, wrong, x.h.policies.display)).rejects.toMatchObject({ code: "AI_TRY_ON_SLOT_CHANGED" });
    await x.tasks.admit(x.h.userId, x.command, x.h.policies.display);
    await expect(x.tasks.admit(x.h.userId, { ...x.command, fingerprint: "f".repeat(64) }, x.h.policies.display)).rejects.toMatchObject({ code: "AI_AGENT_APP_IDEMPOTENCY_CONFLICT" });
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("revoked selected work stops dispatch without new paid invocation", async () => {
    const x = await setup(); await x.tasks.admit(x.h.userId, x.command, x.h.policies.display); const claimed = await x.claim();
    await x.h.request(`/api/ai/private-results/${x.intent.items[0]!.id}`, undefined, x.h.userId, "DELETE");
    await expect(x.service.submit(claimed.fence, x.intent)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    expect(x.agent.createTask).not.toHaveBeenCalled(); expect(await x.submissions.find(x.h.userId, x.taskId)).toBeNull();
  });
  it("removes revoked works from the library while preserving audit, ownership and cursor validation", async () => {
    const x = await setup(), removed = x.intent.items[0]!.id, remaining = x.intent.items[1]!.id;
    await x.h.request(`/api/ai/private-results/${removed}`, undefined, x.h.userId, "DELETE");
    expect((await x.sources.list(x.h.userId, "work")).items.map(item => item.id)).toEqual([remaining]);
    await expect(x.sources.inspect(x.h.userId, "work", removed)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    // An issued cursor remains valid after the corresponding image is revoked.
    await expect(x.sources.list(x.h.userId, "work", removed)).resolves.toBeDefined();
    await expect(x.sources.list(x.h.foreign, "work", removed)).rejects.toMatchObject({ code: "AI_TRY_ON_CURSOR_UNAVAILABLE" });
    expect((await database.query("select status from ai_generation_jobs where id=$1::uuid", [removed])).rows[0]).toEqual({ status: "completed" });
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("revoking an owned work invalidates its issued source grant at both database and byte-reader boundaries", async () => {
    const x = await setup(), source = await x.sources.inspect(x.h.userId, "work", x.intent.items[0]!.id);
    if (source.asset.kind !== "private_result") throw Error("private work required");
    const repository = createPostgresTryOnSourceGrantRepository(database);
    const service = createTryOnSourceGrantService({ repository, inspect: x.sources.inspect, ttlMs: 60000,
      async readSource(user, kind, id, signal) {
        const current = await x.sources.inspect(user, kind, id);
        if (current.asset.kind !== "private_result") throw Error("private work required");
        const record = current.asset.record;
        const bytes = await x.h.object.storage.read(record.objectKey, { signal, maxBytes: record.byteLength, storageIdentity: record.storageIdentity });
        return { source: current, bytes, sha256: record.sha256, contentType: record.contentType, expiresAt: record.expiresAt };
      } });
    const grant = await service.issue(x.h.userId, source, source.asset.record);
    expect((await service.readGrant(grant.token, new AbortController().signal)).sha256).toBe(source.asset.record.sha256);
    await x.h.request(`/api/ai/private-results/${source.id}`, undefined, x.h.userId, "DELETE");
    await expect(repository.authorize(tryOnSourceGrantHash(grant.token))).rejects.toThrow();
    await expect(service.readGrant(grant.token, new AbortController().signal)).rejects.toThrow();
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("unknown receipt is recovered by original lookup, never by a second create", async () => {
    const x = await setup(); await x.tasks.admit(x.h.userId, x.command, x.h.policies.display); const claimed = await x.claim(); x.setLost();
    await expect(x.service.submit(claimed.fence, x.intent)).rejects.toMatchObject({ code: "AI_DISPLAY_SUBMISSION_OUTCOME_UNKNOWN" });
    expect((await x.service.submit(claimed.fence, x.intent)).dispatched).toBe(false);
    expect((await x.service.reconcile(x.h.userId, x.taskId)).submission.state).toBe("bound"); expect(x.agent.createTask).toHaveBeenCalledOnce();
  });
  it("refuses schema rollback after outfit admission and dispatch without removing task, snapshot or receipt audit", async () => {
    const x = await setup(); await x.tasks.admit(x.h.userId, x.command, x.h.policies.display);
    const claimed = await x.claim(); await x.service.submit(claimed.fence, x.intent);
    const audit = async () => (await database.query(`select
      (select count(*)::int from ai_agent_app_tasks where generation_id=$1) tasks,
      (select count(*)::int from ai_try_on_items where generation_id=$1) items,
      (select count(*)::int from ai_display_agent_submissions where generation_id=$1) submissions`, [x.taskId])).rows[0];
    const before = await audit(); expect(before).toEqual({ tasks: 1, items: 2, submissions: 1 });
    await expect(rollbackTryOnAppUpgrade(database, { expectedPlanSha256: tryOnAppUpgradePlan().planSha256 })).rejects.toMatchObject({ code: "TRY_ON_UPGRADE_AUDIT_PRESENT" });
    expect(await audit()).toEqual(before); expect(x.agent.createTask).toHaveBeenCalledOnce();
  });
  it("cancels an undispatched outfit once, releases its exact reservation and retains source audit", async () => {
    const x = await setup(), before = await x.h.credit(); await x.tasks.admit(x.h.userId, x.command, x.h.policies.display);
    const key = { idempotencyKey: randomUUID() };
    const cancelled = await x.h.runtime().service.cancel(x.h.userId, x.taskId, key);
    expect(cancelled).toMatchObject({ replayed: false, item: { state: "cancelled", billing: { state: "released" } } });
    expect((await x.h.runtime().service.cancel(x.h.userId, x.taskId, key)).replayed).toBe(true);
    expect(await x.h.credit()).toEqual(before);
    expect((await database.query("select count(*)::int amount from ai_try_on_items where generation_id=$1", [x.taskId])).rows[0]).toEqual({ amount: 2 });
    expect((await database.query("select count(*)::int amount from ai_credit_reservations where generation_id=$1", [x.taskId])).rows[0]).toEqual({ amount: 1 });
    expect(await x.tasks.claim("display", x.h.policies.display.scopeHash, "cancelled-outfit", 300)).toBeNull();
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("publishes a fully reviewed outfit through existing private result and exact credit settlement", async () => {
    const x = await setup(); await x.tasks.admit(x.h.userId, x.command, x.h.policies.display); const claimed = await x.claim(), submitted = await x.service.submit(claimed.fence, x.intent);
    const wire = displayResultWire(submitted.submission), request = JSON.parse(submitted.submission.requestBody), references = request.try_on;
    const result = { ...wire.result, try_on: { ...references, contract_version: "try_on_v1" }, reviews: wire.result.reviews.map(review => ({ ...review, try_on: {
      person_count: 1, same_person: true, person_reference_sufficient: true, person_consistency_score: 0.95,
      garments: references.garments.map((item: { item_id: string; slot: string }) => ({ ...item, present: true, correct_slot: true, sufficiently_visible: true, design_preserved: true, fidelity_score: 0.95 })) } })) };
    const repository = createPostgresDisplayResultRepository(database), publication = createDisplayAgentResultService({ submissions: x.submissions, repository, storage: x.h.object.storage,
      agent: { submissionScope: x.h.policies.display.scopeHash, async completedResult() { return { ...wire.snapshot, result }; } }, review: x.h.review,
      artifacts: createDisplayAgentArtifactAdapter({ allowedOrigins: ["https://assets.example"], retentionMs: 60000, fetcher: wire.fetcher }) });
    await publication.publish(claimed.fence); const completed = await x.tasks.find(x.h.userId, x.taskId);
    expect(completed).toMatchObject({ state: "completed", billing: { state: "charged", credits: 2 }, tryOn: { modelId: x.intent.modelId } }); expect(completed!.assets).toHaveLength(1);
    const asset = await repository.authorize(x.h.userId, x.taskId, completed!.assets[0]!.id); expect(asset.sha256).toBe(createHash("sha256").update(wire.data.values().next().value!).digest("hex"));
    await expect(repository.authorize(x.h.foreign, x.taskId, completed!.assets[0]!.id)).rejects.toThrow();
    const before = await x.h.credit(); await x.tasks.admit(x.h.userId, x.command, x.h.policies.display); expect(await x.h.credit()).toEqual(before);
  });
  async function catalog(x: Awaited<ReturnType<typeof setup>>, withVariant = false, qualificationExpiresAt = new Date(Date.now() + 86400000).toISOString()) {
    const storeId = randomUUID(), categoryId = randomUUID(), productId = randomUUID(), cartId = randomUUID(), variantId = withVariant ? randomUUID() : null;
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Synthetic shop',$3,'merchant','active',$4::timestamptz)", [storeId, x.h.foreign, storeId, qualificationExpiresAt]);
    await database.query("insert into product_categories(id,name,slug) values($1,'服装',$2)", [categoryId, categoryId]);
    await database.query(`insert into products(id,store_id,category_id,name,category,status,base_price,cover_url,catalog_attributes)
      values($1,$2,$3,'Synthetic shirt','服装','active',12,'https://catalog.synthetic.invalid/shirt.png','{"product_type":"shirt"}'::jsonb)`, [productId, storeId, categoryId]);
    if (variantId) await database.query(`insert into product_variants(id,product_id,name,image_url,attributes,price,stock)
      values($1,$2,'Blue','https://catalog.synthetic.invalid/blue.png','{"color":"blue"}',12,5)`, [variantId, productId]);
    await database.query("insert into product_favorites(user_id,product_id) values($1,$2)", [x.h.userId, productId]);
    await database.query("insert into cart_items(id,user_id,product_id,variant_id,quantity,customization) values($1,$2,$3,$4,2,'{}')", [cartId, x.h.userId, productId, variantId]);
    return { storeId, categoryId, productId, cartId, variantId };
  }
  it("resolves an owned vehicle work through the same vehicle source contract", async () => {
    const x = await setup(), original = x.h.creative.createTask.getMockImplementation()!;
    x.h.creative.createTask.mockImplementation(async (user, input) => {
      const task = await original(user, input), result = task.result as { creative_agent: { design_brief: Record<string, unknown> } };
      const brief = result.creative_agent.design_brief, identity = brief.identity_fingerprint as Record<string, unknown>;
      brief.product_type = "车身改色膜"; identity.specialist_skill_id = "category.vehicle_wrap.body_wrap";
      identity.product_form = "汽车车身贴膜";
      brief.category_capability = { family: "vehicle_wrap", subcategory: "body_wrap", specialist_skill_id: "category.vehicle_wrap.body_wrap" };
      return task;
    });
    const body = x.h.createInput(); await x.h.runtime().service.create(x.h.userId, "creative", body); await x.h.runtime().scheduler.runOnce();
    const task = await x.h.runtime().service.get(x.h.userId, body.idempotencyKey);
    expect((await x.h.request(`/api/ai/agent-tasks/${task.id}/confirm`, { ...task.design!, idempotencyKey: task.id })).status).toBe(200);
    const source = { source: "work" as const, id: task.id };
    const result = await database.run(tx => resolveVehicleDisplaySource(tx, x.h.userId, source));
    expect(result.asset.kind).toBe("private_result"); expect(result.productId).toBeNull();
    await expect(database.run(tx => resolveVehicleDisplaySource(tx, x.h.foreign, source))).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    await x.h.request(`/api/ai/private-results/${task.id}`, undefined, x.h.userId, "DELETE");
    await expect(database.run(tx => resolveVehicleDisplaySource(tx, x.h.userId, source))).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
  });
  it("resolves one vehicle product consistently from favorite and cart with ownership and category checks", async () => {
    const x = await setup(), product = await catalog(x);
    await database.query("update products set category='汽车用品',catalog_attributes=$2::jsonb where id=$1",
      [product.productId, JSON.stringify({ product_type: "车身改色膜" })]);
    const favorite = { source: "favorite" as const, id: product.productId }, cart = { source: "cart" as const, id: product.cartId };
    const a = await database.run(tx => resolveVehicleDisplaySource(tx, x.h.userId, favorite));
    const b = await database.run(tx => resolveVehicleDisplaySource(tx, x.h.userId, cart));
    expect(a.productKey).toBe(b.productKey); expect(a.productId).toBe(product.productId);
    expect(a.asset).toEqual(b.asset); expect(JSON.parse(a.snapshotJson).source).toBe("favorite");
    expect(JSON.parse(b.snapshotJson).source).toBe("cart");
    await expect(database.run(tx => assertVehicleDisplaySource(tx, x.h.userId, favorite, a.snapshotJson))).resolves.toMatchObject({ productKey: a.productKey });
    await database.query("update products set cover_url='https://catalog.synthetic.invalid/new-film.png',updated_at=clock_timestamp() where id=$1", [product.productId]);
    await expect(database.run(tx => assertVehicleDisplaySource(tx, x.h.userId, favorite, a.snapshotJson))).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
    await expect(database.run(tx => resolveVehicleDisplaySource(tx, x.h.foreign, favorite)))
      .rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    await database.query("update products set catalog_attributes=$2::jsonb where id=$1", [product.productId, JSON.stringify({ product_type: "汽车玻璃膜" })]);
    for (const source of [favorite, cart]) await expect(database.run(tx => resolveVehicleDisplaySource(tx, x.h.userId, source)))
      .rejects.toMatchObject({ code: "AI_VEHICLE_SOURCE_UNSUPPORTED" });
    await database.query("update products set catalog_attributes=$2::jsonb,brand_rights_current=false where id=$1", [product.productId, JSON.stringify({ product_type: "车身改色膜" })]);
    await expect(database.run(tx => resolveVehicleDisplaySource(tx, x.h.userId, cart)))
      .rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("retains an exact vehicle cart variant and rejects mismatched or missing variants", async () => {
    const x = await setup(), product = await catalog(x, true);
    await database.query("update products set category='汽车用品',catalog_attributes=$2::jsonb where id=$1", [product.productId, JSON.stringify({ product_type: "车身改色膜" })]);
    const cart = { source: "cart" as const, id: product.cartId };
    const result = await database.run(tx => resolveVehicleDisplaySource(tx, x.h.userId, cart));
    expect(result.variantId).toBe(product.variantId); expect(result.asset).toEqual({ kind: "catalog", url: "https://catalog.synthetic.invalid/blue.png" });
    await database.query("update product_variants set attributes=$2::jsonb where id=$1", [product.variantId, JSON.stringify({ product_type: "汽车玻璃膜" })]);
    await expect(database.run(tx => resolveVehicleDisplaySource(tx, x.h.userId, cart))).rejects.toMatchObject({ code: "AI_VEHICLE_SOURCE_UNSUPPORTED" });
    await database.query("update cart_items set variant_id=null where id=$1", [product.cartId]);
    await expect(database.run(tx => resolveVehicleDisplaySource(tx, x.h.userId, cart))).rejects.toMatchObject({ code: "AI_TRY_ON_VARIANT_REQUIRED" });
  });
  it("resolves owned jewelry separately without changing the legacy clothing endpoint", async () => {
    const x = await setup(), product = await catalog(x);
    await database.query("update products set category='首饰',catalog_attributes=$2::jsonb where id=$1",
      [product.productId, JSON.stringify({ product_type: "戒指" })]);
    const favorite = { source: "favorite" as const, id: product.productId, slot: "hand" as const };
    const cart = { source: "cart" as const, id: product.cartId, slot: "hand" as const };
    const resolved = await database.run(tx => resolveWearableSource(tx, x.h.userId, favorite));
    expect(resolved).toMatchObject({ slot: "hand", productId: product.productId });
    await expect(x.sources.inspect(x.h.userId, "favorite", product.productId))
      .rejects.toMatchObject({ code: "AI_TRY_ON_SLOT_UNAVAILABLE" });
    await expect(database.run(tx => resolveWearableSource(tx, x.h.foreign, favorite)))
      .rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    await expect(database.run(tx => resolveWearableSource(tx, x.h.userId, { ...favorite, slot: "ear" })))
      .rejects.toMatchObject({ code: "AI_TRY_ON_SLOT_CHANGED" });
    await expect(database.run(tx => captureWearableSources(tx, x.h.userId, [favorite, cart])))
      .rejects.toMatchObject({ code: "AI_TRY_ON_DUPLICATE_GARMENT" });
    await database.query("update products set brand_rights_current=false where id=$1", [product.productId]);
    await expect(database.run(tx => resolveWearableSource(tx, x.h.userId, favorite)))
      .rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("rejects a jewelry variant whose product category conflicts with its parent", async () => {
    const x = await setup(), product = await catalog(x, true);
    await database.query("update products set category='首饰',catalog_attributes=$2::jsonb where id=$1",
      [product.productId, JSON.stringify({ product_type: "戒指" })]);
    await database.query("update product_variants set attributes=$2::jsonb where id=$1",
      [product.variantId, JSON.stringify({ product_type: "项链" })]);
    await expect(database.run(tx => resolveWearableSource(tx, x.h.userId,
      { source: "cart", id: product.cartId, slot: "hand" })))
      .rejects.toMatchObject({ code: "AI_TRY_ON_SLOT_UNAVAILABLE" });
    await database.query("update products set category='服装',catalog_attributes=$2::jsonb where id=$1",
      [product.productId, JSON.stringify({ product_type: "shirt" })]);
    await database.query("update product_variants set attributes=$2::jsonb where id=$1",
      [product.variantId, JSON.stringify({ product_type: "pants" })]);
    await expect(database.run(tx => resolveWearableSource(tx, x.h.userId,
      { source: "cart", id: product.cartId, slot: "top" })))
      .rejects.toMatchObject({ code: "AI_TRY_ON_SLOT_UNAVAILABLE" });
  });
  it("only recommends categories for owned valid sources, while leaving unsupported film unavailable", async () => {
    const x = await setup(), item = x.intent.items.find(value => value.slot === "top")!, product = await catalog(x);
    expect(await x.sources.displayProfile!(x.h.userId, "work", item.id)).toMatchObject({ subject: "person", placement: "apparel", selectionRoute: "try_on", garmentSlot: "top" });
    await expect(x.sources.displayProfile!(x.h.foreign, "work", item.id)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    await database.query("update products set catalog_attributes=$2::jsonb where id=$1", [product.productId, JSON.stringify({ product_type: "汽车玻璃膜" })]);
    expect(await x.sources.displayProfile!(x.h.userId, "favorite", product.productId)).toMatchObject({ subject: "vehicle", placement: "vehicle_window", selectionRoute: "unavailable", garmentSlot: null });
    expect(await x.sources.displayProfile!(x.h.userId, "cart", product.cartId)).toMatchObject({ subject: "vehicle", placement: "vehicle_window", selectionRoute: "unavailable" });
    await expect(x.sources.displayProfile!(x.h.foreign, "favorite", product.productId)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    await database.query("delete from product_favorites where user_id=$1 and product_id=$2", [x.h.userId, product.productId]);
    await expect(x.sources.displayProfile!(x.h.userId, "favorite", product.productId)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("reads the confirmed vehicle-wrap specialist from an owned design rather than its name", async () => {
    const x = await setup(), original = x.h.creative.createTask.getMockImplementation()!;
    x.h.creative.createTask.mockImplementation(async (user, input) => {
      const task = await original(user, input), result = task.result as { creative_agent: { design_brief: Record<string, unknown> } };
      const brief = result.creative_agent.design_brief, identity = brief.identity_fingerprint as Record<string, unknown>;
      brief.product_type = "汽车贴膜"; brief.title = "用户作品";
      identity.specialist_skill_id = "category.vehicle_wrap.window_film"; identity.product_form = "汽车车窗膜";
      brief.category_capability = { family: "vehicle_wrap", subcategory: "window_film", specialist_skill_id: "category.vehicle_wrap.window_film" };
      return task;
    });
    const body = x.h.createInput(); await x.h.runtime().service.create(x.h.userId, "creative", body); await x.h.runtime().scheduler.runOnce();
    const task = await x.h.runtime().service.get(x.h.userId, body.idempotencyKey);
    expect(task.state).toBe("completed");
    expect((await x.h.request(`/api/ai/agent-tasks/${task.id}/confirm`, { ...task.design!, idempotencyKey: task.id })).status).toBe(200);
    expect(await x.sources.displayProfile!(x.h.userId, "work", task.id)).toMatchObject({ subject: "vehicle", placement: "vehicle_window", selectionRoute: "single_work", garmentSlot: null });
    await expect(x.sources.displayProfile!(x.h.foreign, "work", task.id)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("retains governed cart metadata for unsupported placement and missing AI images without granting generation", async () => {
    const x = await setup(), product = await catalog(x, true);
    const wearable = createPostgresWearableSourceRepository(database);
    const repositories = [x.sources, wearable];
    await database.query("update products set catalog_attributes='{\"product_type\":\"家具\"}'::jsonb,category='家具' where id=$1", [product.productId]);
    for (const repository of repositories) {
      const item = (await repository.list(x.h.userId, "cart")).items[0];
      expect(item).toMatchObject({ id: product.cartId, productId: product.productId, variantId: product.variantId,
        title: "Synthetic shirt", slot: null, contentPath: null, unavailableReason: "AI_TRY_ON_SLOT_UNAVAILABLE" });
      expect((await repository.list(x.h.foreign, "cart")).items).toHaveLength(0);
    }
    await database.query("update products set catalog_attributes='{\"product_type\":\"shirt\"}'::jsonb,category='服装' where id=$1", [product.productId]);
    await database.query("update product_variants set image_url=null where id=$1", [product.variantId]);
    for (const repository of repositories) expect((await repository.list(x.h.userId, "cart")).items[0]).toMatchObject({
      productId: product.productId, variantId: product.variantId, title: "Synthetic shirt", contentPath: null, unavailableReason: "AI_TRY_ON_IMAGE_UNAVAILABLE" });
    await expect(x.sources.inspect(x.h.userId, "cart", product.cartId)).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_UNAVAILABLE" });
    await expect(wearable.inspect(x.h.userId, "cart", product.cartId)).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_UNAVAILABLE" });
    await database.query("update cart_items set variant_id=null where id=$1", [product.cartId]);
    for (const repository of repositories) expect((await repository.list(x.h.userId, "cart")).items[0]).toMatchObject({
      productId: product.productId, variantId: null, contentPath: null, unavailableReason: "AI_TRY_ON_VARIANT_REQUIRED" });
    await database.query("update products set status='inactive' where id=$1", [product.productId]);
    for (const repository of repositories) expect((await repository.list(x.h.userId, "cart")).items[0]).toMatchObject({
      productId: null, variantId: null, contentPath: null, unavailableReason: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    const expiredOwner = await setup(), expired = await catalog(expiredOwner, false, "2000-01-01T00:00:00Z");
    for (const repository of repositories) expect((await repository.list(expiredOwner.h.userId, "cart")).items.find(item => item.id === expired.cartId))
      .toMatchObject({ productId: null, unavailableReason: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    await database.query("delete from cart_items where id=$1", [product.cartId]);
    for (const repository of repositories) expect((await repository.list(x.h.userId, "cart")).items.some(item => item.id === product.cartId)).toBe(false);
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("favorite and cart resolve the same product identity without touching shopping data", async () => {
    const x = await setup(), product = await catalog(x);
    const favorite = await x.sources.resolve(x.h.userId, { source: "favorite", id: product.productId, slot: "top" });
    const cart = await x.sources.resolve(x.h.userId, { source: "cart", id: product.cartId, slot: "top" });
    expect(cart.garmentKey).toBe(favorite.garmentKey); expect(cart.productId).toBe(product.productId);
    const before = (await database.query("select row_to_json(c) state from cart_items c where id=$1", [product.cartId])).rows[0];
    const command = captureAgentAppCommand("display", { idempotencyKey: randomUUID(), expectedPriceVersion: x.h.policies.display.priceVersion,
      input: { ...x.intent, items: [{ source: "favorite", id: product.productId, slot: "top" }] } });
    await x.tasks.admit(x.h.userId, command, x.h.policies.display);
    expect((await x.sources.admitted(x.h.userId, command.id))[0]!.snapshotJson).toBe(favorite.snapshotJson);
    const changedCommand = { ...command, id: randomUUID() };
    await expect(x.tasks.admit(x.h.userId, changedCommand, x.h.policies.display,
      [{ source: favorite.source, id: favorite.id, snapshotJson: "stale-read-before-admission" }]))
      .rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
    expect((await database.query("select count(*)::int n from ai_credit_reservations where generation_id=$1", [changedCommand.id])).rows[0]).toEqual({ n: 0 });
    expect((await database.query("select count(*)::int n from ai_generation_jobs where id=$1", [changedCommand.id])).rows[0]).toEqual({ n: 0 });
    expect((await database.query("select row_to_json(c) state from cart_items c where id=$1", [product.cartId])).rows[0]).toEqual(before);
    expect((await database.query("select count(*)::int amount from orders where user_id=$1", [x.h.userId])).rows[0]).toEqual({ amount: 0 });
    await expect(x.sources.inspect(x.h.foreign, "cart", product.cartId)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    await expect(x.sources.inspect(x.h.foreign, "favorite", product.productId)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
  });
  it("preserves a root-relative shop cover through listing and immutable try-on admission", async () => {
    const x = await setup(), product = await catalog(x);
    const url = "/mobile-candidate/static/experience-catalog-v1/tshirt-02.png";
    await database.query("update products set cover_url=$2 where id=$1", [product.productId, url]);
    const favorite = await x.sources.inspect(x.h.userId, "favorite", product.productId);
    expect(favorite.asset).toEqual({ kind: "catalog", url });
    expect((await x.sources.list(x.h.userId, "favorite")).items[0]).toMatchObject({ id: product.productId, unavailableReason: null });
    const command = captureAgentAppCommand("display", { idempotencyKey: randomUUID(), expectedPriceVersion: x.h.policies.display.priceVersion,
      input: { ...x.intent, items: [{ source: "favorite", id: product.productId, slot: "top" }] } });
    await x.tasks.admit(x.h.userId, command, x.h.policies.display);
    expect((await x.sources.admitted(x.h.userId, command.id))[0]!.snapshotJson).toBe(favorite.snapshotJson);
    await database.query("update products set cover_url='/mobile-candidate/static/changed.png' where id=$1", [product.productId]);
    await expect(x.sources.admitted(x.h.userId, command.id)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("favorite freezes the product cover while cart pins its exact variant", async () => {
    const x = await setup(), product = await catalog(x, true);
    const item = await x.sources.inspect(x.h.userId, "cart", product.cartId);
    expect(item.variantId).toBe(product.variantId); expect(item.asset).toEqual({ kind: "catalog", url: "https://catalog.synthetic.invalid/blue.png" });
    const favorite = await x.sources.inspect(x.h.userId, "favorite", product.productId);
    expect(favorite.variantId).toBeNull(); expect(favorite.asset).toEqual({ kind: "catalog", url: "https://catalog.synthetic.invalid/shirt.png" });
    expect(favorite.garmentKey).not.toBe(item.garmentKey);
    expect((await x.sources.list(x.h.userId, "favorite")).items[0]).toMatchObject({ id: product.productId, slot: "top", variantId: null, unavailableReason: null });
    const favoriteCommand = captureAgentAppCommand("display", { idempotencyKey: randomUUID(), expectedPriceVersion: x.h.policies.display.priceVersion,
      input: { ...x.intent, items: [{ source: "favorite", id: product.productId, slot: "top" }] } });
    await x.tasks.admit(x.h.userId, favoriteCommand, x.h.policies.display);
    expect((await x.sources.admitted(x.h.userId, favoriteCommand.id))[0]!.snapshotJson).toBe(favorite.snapshotJson);
    const command = captureAgentAppCommand("display", { idempotencyKey: randomUUID(), expectedPriceVersion: x.h.policies.display.priceVersion,
      input: { ...x.intent, items: [{ source: "cart", id: product.cartId, slot: "top" }] } });
    await x.tasks.admit(x.h.userId, command, x.h.policies.display);
    await database.query("update product_variants set image_url='https://catalog.synthetic.invalid/replaced.png',updated_at=clock_timestamp() where id=$1", [product.variantId]);
    await expect(x.sources.admitted(x.h.userId, command.id)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
    expect((await x.sources.admitted(x.h.userId, favoriteCommand.id))[0]!.snapshotJson).toBe(favorite.snapshotJson);
    await database.query("update products set cover_url='https://catalog.synthetic.invalid/replaced-cover.png',updated_at=clock_timestamp() where id=$1", [product.productId]);
    await expect(x.sources.admitted(x.h.userId, favoriteCommand.id)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("does not substitute a variant for a missing cover or a cover for a missing exact variant image", async () => {
    const x = await setup(), product = await catalog(x, true);
    await database.query("update products set cover_url=null where id=$1", [product.productId]);
    expect((await x.sources.list(x.h.userId, "favorite")).items[0]).toMatchObject({ id: product.productId, slot: null, unavailableReason: "AI_TRY_ON_IMAGE_UNAVAILABLE" });
    expect((await x.sources.inspect(x.h.userId, "cart", product.cartId)).variantId).toBe(product.variantId);
    await database.query("update products set cover_url='https://catalog.synthetic.invalid/shirt.png' where id=$1", [product.productId]);
    await database.query("update product_variants set image_url=null where id=$1", [product.variantId]);
    await expect(x.sources.inspect(x.h.userId, "cart", product.cartId)).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_UNAVAILABLE" });
    await database.query("update products set catalog_attributes='{}'::jsonb where id=$1", [product.productId]);
    await expect(x.sources.inspect(x.h.userId, "favorite", product.productId)).rejects.toMatchObject({ code: "AI_TRY_ON_SLOT_UNAVAILABLE" });
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("deleted favorite and revoked catalog rights cannot authorize a new paid request", async () => {
    const x = await setup(), product = await catalog(x);
    const command = captureAgentAppCommand("display", { idempotencyKey: randomUUID(), expectedPriceVersion: x.h.policies.display.priceVersion,
      input: { ...x.intent, items: [{ source: "favorite", id: product.productId, slot: "top" }] } });
    await x.tasks.admit(x.h.userId, command, x.h.policies.display);
    await database.query("delete from product_favorites where user_id=$1 and product_id=$2", [x.h.userId, product.productId]);
    await expect(x.sources.admitted(x.h.userId, command.id)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    await database.query("update products set brand_rights_current=false where id=$1", [product.productId]);
    await expect(x.sources.inspect(x.h.userId, "cart", product.cartId)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    expect(x.agent.createTask).not.toHaveBeenCalled();
  });
  it("database classifier agrees on governed apparel hints and rejects conflicting claims", async () => {
    const rows = await database.query(`select
      try_on_slot_for(null,array['apparel','oversized T-shirt']) top,try_on_slot_for(null,array['服装','宽松长裤']) bottom,
      try_on_slot_for('top',array['trousers']) conflict,try_on_slot_for(null,array['衬衫＋裤子']) invalid,
      try_on_slot_for(null,array['内搭']) inner_top,try_on_slot_for(null,array['硬壳外套']) hard_shell,
      try_on_slot_for(null,array['滑雪服']) ambiguous_ski`);
    expect(rows.rows[0]).toEqual({ top: "top", bottom: "bottom", conflict: null, invalid: null, inner_top: "top", hard_shell: "outerwear", ambiguous_ski: null });
  });
  it("keeps the original confirmed-design path and its result checks working after 0119", async () => {
    const x = await setup(), design = await x.h.runtime().service.get(x.h.userId, x.intent.items[0]!.id);
    const confirmed = await x.h.runtime().service.confirm(x.h.userId, design.id, { ...design.design!, idempotencyKey: randomUUID() });
    const body = { idempotencyKey: randomUUID(), expectedPriceVersion: x.h.policies.display.priceVersion, input: { projectId: x.h.projectId, modelId: randomUUID(), selection: {
      confirmationId: confirmed.confirmationId, sourceTaskId: design.design!.taskId, sourceTaskVersion: design.design!.taskVersion,
      identityFingerprintSha256: design.design!.identitySha256, outputs: ["model_display", "scene"], scene: "自然光摄影棚" } } };
    await x.h.runtime().service.create(x.h.userId, "display", body); await x.h.runtime().scheduler.runOnce();
    const finished = await x.h.runtime().service.get(x.h.userId, body.idempotencyKey);
    expect(finished.state).toBe("completed"); expect(finished.assets).toHaveLength(2); expect(finished).not.toHaveProperty("tryOn");
    expect((await database.query("select count(*)::int amount from ai_try_on_items where generation_id=$1", [body.idempotencyKey])).rows[0]).toEqual({ amount: 0 });
    expect((await database.query("select confirmation_id from ai_display_agent_submissions where generation_id=$1", [body.idempotencyKey])).rows[0]).toEqual({ confirmation_id: confirmed.confirmationId });
  });
  it("rolls back reservation and route if any immutable outfit item is missing at commit", async () => {
    const x = await setup(), before = await x.h.credit();
    const incomplete: Database = { query: (sql, args) => database.query(sql, args), health: () => database.health(), close: async () => {},
      run: operation => database.run(tx => operation({ query: (sql, args) => sql.startsWith("insert into ai_try_on_items") ? Promise.resolve({ rows: [], rowCount: 0 }) : tx.query(sql, args) })) };
    await expect(createPostgresAgentAppTaskRepository(incomplete).admit(x.h.userId, x.command, x.h.policies.display)).rejects.toThrow("AI_TRY_ON_ADMISSION_INCOMPLETE");
    expect(await x.h.credit()).toEqual(before); expect(await x.tasks.find(x.h.userId, x.taskId)).toBeNull();
  });
});
