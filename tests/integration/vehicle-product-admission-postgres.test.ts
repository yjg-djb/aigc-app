import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { tryOnAppRuntimeMigrations, tryOnV2AppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { vehicleProductAdmissionCandidate } from "../../server/storage/postgres/vehicle-product-admission-candidate.ts";
import { vehicleProductSubmissionCandidate } from "../../server/storage/postgres/vehicle-product-submission-candidate.ts";
import { vehicleProductGrantsCandidate } from "../../server/storage/postgres/vehicle-product-grants-candidate.ts";
import { createPostgresTryOnSourceGrantRepository } from "../../server/storage/postgres/try-on-source-grant-repository.ts";
import { createSourceGrantService } from "../../server/orchestration/try-on-source-grant-service.ts";
import { wearableSlotsCandidate } from "../../server/storage/postgres/wearable-slots-candidate.ts";
import { wearableItemsCandidate } from "../../server/storage/postgres/wearable-items-candidate.ts";
import { wearableSourceGrantsCandidate } from "../../server/storage/postgres/wearable-source-grants-candidate.ts";
import { wearableSubmissionCandidate } from "../../server/storage/postgres/wearable-submission-candidate.ts";
import { createPostgresVehicleProductAdmissionRepository } from "../../server/storage/postgres/vehicle-product-admission-repository.ts";
import { createPostgresVehicleProductSubmissionRepository } from "../../server/storage/postgres/vehicle-product-submission-repository.ts";
import { resolveVehicleDisplaySource } from "../../server/storage/postgres/vehicle-display-source.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { captureVehicleProductIntent } from "../../server/context/vehicle-product-display.ts";
import { createVehicleProductPreparationService } from "../../server/orchestration/vehicle-product-preparation-service.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { createPostgresDisplayResultRepository } from "../../server/storage/postgres/display-agent-result-repository.ts";
import { createDisplayAgentResultService } from "../../server/orchestration/display-agent-result-service.ts";
import { createDisplayAgentArtifactAdapter } from "../../server/integrations/display-agent-artifact-adapter.ts";
import { displayResultWire } from "../fixtures/display-agent-result.ts";

const url = process.env.TRY_ON_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_TRY_ON_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("vehicle product admission", () => {
  let database: Database, admin: Database;
  const name = `vehicle_product_${randomUUID().replaceAll("-", "")}`;
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const target = new URL(url!); target.pathname = `/${name}`; database = createPostgresDatabase({ connectionString: target.href });
    await applyPostgresMigrations(database, tryOnAppRuntimeMigrations);
    await database.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", "utf8"));
    await applyPostgresMigrations(database, [...tryOnV2AppRuntimeMigrations, wearableSlotsCandidate, wearableItemsCandidate,
      wearableSourceGrantsCandidate, wearableSubmissionCandidate, vehicleProductAdmissionCandidate, vehicleProductSubmissionCandidate, vehicleProductGrantsCandidate]);
  }, 30000);
  afterAll(async () => { await database?.close(); if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); } });
  async function setup() {
    const h = await agentAppFixture(database), store = randomUUID(), category = randomUUID(), product = randomUUID(), cart = randomUUID();
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Shop',$3,'merchant','active',clock_timestamp()+interval '1 day')", [store, h.foreign, store]);
    await database.query("insert into product_categories(id,name,slug) values($1,'汽车用品',$2)", [category, category]);
    await database.query(`insert into products(id,store_id,category_id,name,category,status,base_price,cover_url,catalog_attributes)
      values($1,$2,$3,'车身贴膜','汽车用品','active',12,'https://catalog.synthetic.invalid/film.png','{"product_type":"车身改色膜"}'::jsonb)`, [product, store, category]);
    await database.query("insert into product_favorites(user_id,product_id) values($1,$2)", [h.userId, product]);
    await database.query("insert into cart_items(id,user_id,product_id,quantity,customization) values($1,$2,$3,1,'{}')", [cart, h.userId, product]);
    const body = (source: "favorite" | "cart", sourceId: string) => ({ idempotencyKey: randomUUID(), expectedPriceVersion: h.policies.display.priceVersion,
      input: { mode: "vehicle_product_v1", projectId: h.projectId, item: { source, id: sourceId },
        vehicle: { id: randomUUID(), sha256: "a".repeat(64), revision: "v1" }, scene: "自然光" } });
    return { h, product, cart, body, repository: createPostgresVehicleProductAdmissionRepository(database) };
  }
  it("admits once under concurrency and freezes the owned favorite source", async () => {
    const x = await setup();
    try {
      const request = x.body("favorite", x.product);
      const results = await Promise.all([x.repository.admit(x.h.userId, request, x.h.policies.display), x.repository.admit(x.h.userId, request, x.h.policies.display)]);
      expect(results.map(row => row.replayed).sort()).toEqual([false, true]);
      expect((await database.query("select count(*)::int n from ai_credit_reservations where generation_id=$1", [request.idempotencyKey])).rows[0]).toEqual({ n: 1 });
      const stored = await x.repository.admitted(x.h.userId, request.idempotencyKey);
      expect(stored).toMatchObject({ source: "favorite", id: x.product, productId: x.product });
      await expect(database.query("update ai_generation_jobs set input=jsonb_set(input,'{vehicle_product_source}',to_jsonb('forged'::text)) where id=$1", [request.idempotencyKey])).rejects.toThrow("AI_AGENT_ROUTE_IMMUTABLE");
      await expect(x.repository.admit(x.h.userId, { ...request, input: { ...request.input, scene: "changed" } }, x.h.policies.display)).rejects.toMatchObject({ code: "AI_AGENT_APP_IDEMPOTENCY_CONFLICT" });
      await database.query("delete from product_favorites where user_id=$1 and product_id=$2", [x.h.userId, x.product]);
      await expect(x.repository.admitted(x.h.userId, request.idempotencyKey)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    } finally { await x.h.close(); }
  });
  it("accepts an authorized cart and rejects changed rights and snapshot forgery", async () => {
    const x = await setup();
    try {
      const request = x.body("cart", x.cart), source = await database.run(tx => resolveVehicleDisplaySource(tx, x.h.userId, request.input.item));
      const check = async (snapshot: string) => (await database.query<{ ok: boolean }>(
        "select vehicle_product_source_authorized($1::uuid,$2::jsonb,$3) ok", [x.h.userId, JSON.stringify(request.input), snapshot])).rows[0]!.ok;
      expect(await check(source.snapshotJson)).toBe(true);
      const forged = JSON.parse(source.snapshotJson); forged.asset.url = "https://evil.synthetic.invalid/film.png";
      expect(await check(JSON.stringify(forged))).toBe(false);
      await expect(x.repository.admit(x.h.foreign, request, x.h.policies.display)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
      expect(await x.repository.admit(x.h.userId, request, x.h.policies.display)).toEqual({ id: request.idempotencyKey, replayed: false });
      await database.query("update products set brand_rights_current=false where id=$1", [x.product]);
      await expect(x.repository.admitted(x.h.userId, request.idempotencyKey)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    } finally { await x.h.close(); }
  });
  it("freezes an authorized vehicle work and denies it after revocation", async () => {
    const x = await setup();
    try {
      const original = x.h.creative.createTask.getMockImplementation()!;
      x.h.creative.createTask.mockImplementation(async (user, input) => {
        const task = await original(user, input), result = task.result as { creative_agent: { design_brief: Record<string, unknown> } };
        const brief = result.creative_agent.design_brief, identity = brief.identity_fingerprint as Record<string, unknown>;
        brief.product_type = "车身改色膜"; identity.specialist_skill_id = "category.vehicle_wrap.body_wrap"; identity.product_form = "汽车车身贴膜";
        brief.category_capability = { family: "vehicle_wrap", subcategory: "body_wrap", specialist_skill_id: "category.vehicle_wrap.body_wrap" };
        return task;
      });
      const body = x.h.createInput(); await x.h.runtime().service.create(x.h.userId, "creative", body); await x.h.runtime().scheduler.runOnce();
      const work = await x.h.runtime().service.get(x.h.userId, body.idempotencyKey);
      expect((await x.h.request(`/api/ai/agent-tasks/${work.id}/confirm`, { ...work.design!, idempotencyKey: work.id })).status).toBe(200);
      const template = x.body("favorite", x.product), request = { ...template, input: { ...template.input, item: { source: "work", id: work.id } } };
      expect(await x.repository.admit(x.h.userId, request, x.h.policies.display)).toEqual({ id: request.idempotencyKey, replayed: false });
      expect(await x.repository.admitted(x.h.userId, request.idempotencyKey)).toMatchObject({ source: "work", id: work.id, asset: { kind: "private_result" } });
      await x.h.request(`/api/ai/private-results/${work.id}`, undefined, x.h.userId, "DELETE");
      await expect(x.repository.admitted(x.h.userId, request.idempotencyKey)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    } finally { await x.h.close(); }
  });
  it("publishes only the selected vehicle and film after reviewed dispatch", async () => {
    const x = await setup();
    try {
      const request = x.body("cart", x.cart), intent = captureVehicleProductIntent(request.input);
      await x.repository.admit(x.h.userId, request, x.h.policies.display);
      const claim = await createPostgresAgentAppTaskRepository(database).claim("display", x.h.policies.display.scopeHash, "vehicle-test", 300);
      expect(claim).not.toBeNull();
      const expiresAt = new Date(Date.now() + 60000).toISOString();
      const reference = { id: intent.vehicle.id, kind: "platform" as const, ownerId: null, revision: intent.vehicle.revision,
        sha256: intent.vehicle.sha256, mimeType: "image/png" as const, byteLength: 1, expiresAt: null };
      const prep = createVehicleProductPreparationService(x.repository, { async source() {
        return { url: "https://assets.example/film", sha256: "b".repeat(64), contentType: "image/png", expiresAt };
      } }, { async prepare() { return { reference, url: "https://assets.example/car", expiresAt }; }, async assertCurrent() { return reference; } });
      const prepared = await prep.prepare(x.h.userId, request.idempotencyKey, intent), submission = createPostgresVehicleProductSubmissionRepository(database);
      const command = { scopeHash: x.h.policies.display.scopeHash, idempotencyKey: request.idempotencyKey, intentJson: JSON.stringify(intent),
        requestBody: prepared.body, requestFingerprint: createHash("sha256").update(prepared.body).digest("hex"), designReferenceExpiresAt: prepared.designReferenceExpiresAt };
      expect((await submission.prepare(claim!.fence, command)).state).toBe("prepared");
      const claimed = await Promise.all([submission.claim(claim!.fence, x.h.policies.display.scopeHash), submission.claim(claim!.fence, x.h.policies.display.scopeHash)]);
      expect(claimed.filter(value => value.dispatchToken)).toHaveLength(1);
      const bound = await submission.bind(x.h.userId, request.idempotencyKey, claimed.find(value => value.dispatchToken)!.dispatchToken!, randomUUID());
      const wire = displayResultWire(bound), refs = JSON.parse(prepared.body);
      const evidence = { same_vehicle: true, vehicle_reference_sufficient: true, film_design_preserved: true, film_placement_valid: true };
      const result = { ...wire.result, source: refs.vehicle_catalog_film.image, vehicle_catalog_film: refs.vehicle_catalog_film,
        vehicle_transfer: refs.vehicle_transfer, plan: { product_family: "vehicle_wrap", subcategory: "body_wrap" },
        reviews: wire.result.reviews.map(review => ({ ...review, vehicle_transfer: evidence })) };
      const publication = createDisplayAgentResultService({ submissions: submission, repository: createPostgresDisplayResultRepository(database),
        storage: x.h.object.storage, review: x.h.review,
        agent: { submissionScope: x.h.policies.display.scopeHash, async completedResult() { return { ...wire.snapshot, result }; } },
        artifacts: createDisplayAgentArtifactAdapter({ allowedOrigins: ["https://assets.example"], retentionMs: 60000, fetcher: wire.fetcher }) });
      await publication.publish(claim!.fence);
      const task = await createPostgresAgentAppTaskRepository(database).find(x.h.userId, request.idempotencyKey);
      expect(task).toMatchObject({ state: "completed", billing: { state: "charged" } });
    } finally { await x.h.close(); }
  });
  it("issues an expiring source grant and revokes it when product rights change", async () => {
    const x = await setup();
    try {
      const bytes = Buffer.from("synthetic-image-bytes-for-testing"), sha256 = createHash("sha256").update(bytes).digest("hex");
      const expiresAt = new Date(Date.now() + 60000).toISOString();
      const inspect = (user: string, source: "work" | "favorite" | "cart", id: string) => x.repository.resolve(user, { source, id });
      const grants = createSourceGrantService({ repository: createPostgresTryOnSourceGrantRepository(database), inspect, ttlMs: 30000,
        async readSource(user, source, id) { return { bytes, sha256, contentType: "image/png" as const, expiresAt, source: await inspect(user, source, id) }; } });
      const selected = await inspect(x.h.userId, "favorite", x.product);
      const issued = await grants.issue(x.h.userId, selected, { sha256, contentType: "image/png", expiresAt });
      expect((await grants.readGrant(issued.token, new AbortController().signal)).sha256).toBe(sha256);
      await database.query("update products set brand_rights_current=false where id=$1", [x.product]);
      await expect(grants.readGrant(issued.token, new AbortController().signal)).rejects.toThrow();
    } finally { await x.h.close(); }
  });
});
