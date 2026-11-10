// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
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
import { createPostgresAgentAppDraftRepository } from "../../server/storage/postgres/agent-app-draft-repository.ts";
import { captureVehicleProductAppCommand } from "../../server/context/vehicle-product-command.ts";
import { createPostgresVehicleProductAdmissionRepository } from "../../server/storage/postgres/vehicle-product-admission-repository.ts";
import { createPostgresVehicleProductSubmissionRepository } from "../../server/storage/postgres/vehicle-product-submission-repository.ts";
import { resolveVehicleDisplaySource } from "../../server/storage/postgres/vehicle-display-source.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { expectAdmissionWaitsForDeactivation, expectOperationWaitsForDeactivation } from "../fixtures/account-deactivation-race.ts";
import { captureVehicleProductIntent } from "../../server/context/vehicle-product-display.ts";
import { createVehicleProductPreparationService } from "../../server/orchestration/vehicle-product-preparation-service.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { createPostgresDisplayResultRepository } from "../../server/storage/postgres/display-agent-result-repository.ts";
import { createDisplayAgentResultService } from "../../server/orchestration/display-agent-result-service.ts";
import { createDisplayAgentArtifactAdapter } from "../../server/integrations/display-agent-artifact-adapter.ts";
import { displayResultWire } from "../fixtures/display-agent-result.ts";
import { createAgentAppRuntime } from "../../server/candidates/agent-app-runtime.ts";
import { sendError } from "../../server/api/http.mjs";
import { createPostgresWearableSourceRepository } from "../../server/storage/postgres/wearable-source-repository.ts";
import { createPostgresTryOnSourceRepository } from "../../server/storage/postgres/display-try-on-repository.ts";
import { createVehicleProductResources } from "../../server/candidates/vehicle-product-resources.ts";
import { createDisplayVehicleReferenceService } from "../../server/orchestration/display-vehicle-reference-service.ts";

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
  it("retires only an unadmitted draft and fences both old submit and direct-create before accepting a replacement", async () => {
    const x = await setup();
    try {
      const drafts = createPostgresAgentAppDraftRepository(database, "vehicle_product"), request = x.body("favorite", x.product);
      const command = captureVehicleProductAppCommand(request), policy = x.h.policies.display;
      const terms = { priceVersion: policy.priceVersion, credits: policy.credits, dispatchTtlSeconds: policy.dispatchTtlSeconds, undeliveredPolicy: policy.undeliveredPolicy };
      await drafts.save(x.h.userId, { version: 1, accountId: x.h.userId, agent: "display", terms, body: request }, command.fingerprint);
      expect(await drafts.retireUnadmitted(x.h.userId, command.id)).toBe("retired"); await drafts.prune();
      for (const required of [true, false]) await expect(x.repository.admit(x.h.userId, request, policy, required))
        .rejects.toMatchObject({ code: "AI_AGENT_DRAFT_UNAVAILABLE" });
      const next = x.body("favorite", x.product), nextCommand = captureVehicleProductAppCommand(next);
      await drafts.save(x.h.userId, { version: 1, accountId: x.h.userId, agent: "display", terms, body: next }, nextCommand.fingerprint);
      const results = await Promise.all([x.repository.admit(x.h.userId, next, policy, true), x.repository.admit(x.h.userId, next, policy, true)]);
      expect(results.map(value => value.replayed).sort()).toEqual([false, true]);
      expect(await drafts.retireUnadmitted(x.h.userId, next.idempotencyKey)).toBe("admitted");
      expect((await database.query("select count(*)::int n from ai_generation_jobs where id=any($1::uuid[])", [[command.id, next.idempotencyKey]])).rows[0]).toEqual({ n: 1 });
      expect((await database.query("select count(*)::int n from ai_credit_reservations where generation_id=any($1::uuid[])", [[command.id, next.idempotencyKey]])).rows[0]).toEqual({ n: 1 });
    } finally { await x.h.close(); }
  });
  it("does not admit a vehicle product while account deactivation commits", async () => {
    const x = await setup();
    try {
      const request = x.body("favorite", x.product);
      await expectAdmissionWaitsForDeactivation(database, x.h.userId, request.idempotencyKey,
        () => x.repository.admit(x.h.userId, request, x.h.policies.display));
    } finally { await x.h.close(); }
  });
  it("does not issue a vehicle source grant while account deactivation commits", async () => {
    const x = await setup();
    try {
      const source = await database.run(tx => resolveVehicleDisplaySource(tx, x.h.userId, { source: "favorite", id: x.product }));
      const token = "b".repeat(64), grants = createPostgresTryOnSourceGrantRepository(database);
      await expectOperationWaitsForDeactivation(database, x.h.userId, () => grants.create({ tokenSha256: token, ownerId: x.h.userId,
        source: "favorite", sourceId: x.product, snapshotJson: source.snapshotJson, sha256: "c".repeat(64), contentType: "image/png",
        expiresAt: new Date(Date.now() + 60_000).toISOString() }), "AI_TRY_ON_SOURCE_MEDIA_UNAVAILABLE");
      expect((await database.query("select count(*)::int n from ai_try_on_source_grants where token_sha256=$1", [token])).rows[0]).toEqual({ n: 0 });
    } finally { await x.h.close(); }
  });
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
  it("marks eligible catalog film only when vehicle support is explicitly enabled", async () => {
    const x = await setup();
    try {
      const enabled = createPostgresWearableSourceRepository(database, { vehicleProducts: true });
      const legacy = createPostgresWearableSourceRepository(database);
      const clothingOnly = createPostgresTryOnSourceRepository(database, { vehicleProducts: true });
      for (const [source, id] of [["favorite", x.product], ["cart", x.cart]] as const) {
        const item = (await enabled.list(x.h.userId, source)).items.find(row => row.id === id);
        expect(item).toMatchObject({ source, id, productId: x.product, title: "车身贴膜", unavailableReason: "AI_VEHICLE_PRODUCT_READY" });
        expect((await clothingOnly.list(x.h.userId, source)).items.find(row => row.id === id)).toMatchObject({ source, id, productId: x.product, unavailableReason: "AI_VEHICLE_PRODUCT_READY" });
        expect((await legacy.list(x.h.userId, source)).items.find(row => row.id === id)?.unavailableReason).toBe("AI_TRY_ON_SLOT_UNAVAILABLE");
      }
      await database.query("update products set catalog_attributes=$2::jsonb where id=$1", [x.product, JSON.stringify({ product_type: "汽车玻璃膜" })]);
      expect((await enabled.list(x.h.userId, "favorite")).items[0]?.unavailableReason).toBe("AI_TRY_ON_SLOT_UNAVAILABLE");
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
  it("assembles the actual source media and grant services for an admitted product", async () => {
    const x = await setup();
    try {
      const request = x.body("favorite", x.product), intent = captureVehicleProductIntent(request.input), bytes = Buffer.from("synthetic-film-image-bytes-for-test");
      const sha256 = createHash("sha256").update(bytes).digest("hex"), expiresAt = new Date(Date.now() + 60000).toISOString();
      const reference = { id: intent.vehicle.id, kind: "platform" as const, ownerId: null, revision: intent.vehicle.revision,
        sha256: intent.vehicle.sha256, mimeType: "image/png" as const, byteLength: 30, expiresAt: null };
      const vehicles = createDisplayVehicleReferenceService({ async resolve() { return reference; } },
        { async issue() { return { url: "https://assets.example/vehicle", sha256: reference.sha256, expiresAt }; } });
      type Resources = Parameters<typeof createVehicleProductResources>[0];
      const options: Resources = { database, storage: x.h.object.storage, media: {} as Resources["media"], models: {} as Resources["models"],
        personal: {} as Resources["personal"], catalog: async () => ({ bytes, sha256, contentType: "image/png" }),
        vehicles, origin: "https://assets.example", pathPrefix: "", ttlMs: 30000 };
      expect(() => createVehicleProductResources({ ...options, origin: "https://assets.example/path" })).toThrow();
      const resources = createVehicleProductResources(options);
      await x.repository.admit(x.h.userId, request, x.h.policies.display);
      const prepared = await resources.preparation.prepare(x.h.userId, request.idempotencyKey, intent);
      const body = JSON.parse(prepared.body), image = body.vehicle_catalog_film.image;
      expect(image.url).toMatch(/^https:\/\/assets\.example\/api\/ai\/vehicle-product\/source-media\/content\?access_token=/u);
      const token = new URL(image.url).searchParams.get("access_token")!;
      const read = await resources.grants.readGrant(token, new AbortController().signal);
      expect(read.bytes).toEqual(bytes); expect(body.vehicle_catalog_film.content_sha256).toBe(sha256);
      await database.query("update products set brand_rights_current=false where id=$1", [x.product]);
      await expect(resources.grants.readGrant(token, new AbortController().signal)).rejects.toThrow();
    } finally { await x.h.close(); }
  });
  it("runs the opted-in source, draft, worker and reviewed publication as one flow", async () => {
    const x = await setup(); let server: ReturnType<typeof createServer> | undefined;
    try {
      const request = x.body("favorite", x.product), intent = captureVehicleProductIntent(request.input);
      const expiresAt = new Date(Date.now() + 600000).toISOString();
      const reference = { id: intent.vehicle.id, kind: "platform" as const, ownerId: null, revision: intent.vehicle.revision,
        sha256: intent.vehicle.sha256, mimeType: "image/png" as const, byteLength: 1, expiresAt: null };
      const preparation = createVehicleProductPreparationService(x.repository, { async source() {
        return { url: "https://assets.example/film", sha256: "b".repeat(64), contentType: "image/png", expiresAt };
      } }, { async prepare() { return { reference, url: "https://assets.example/car", expiresAt }; }, async assertCurrent() { return reference; } });
      let wire: ReturnType<typeof displayResultWire> | undefined;
      const agent = { ...x.h.display, async preflightVehicleProduct() {},
        async createTask(submission: Parameters<typeof x.h.display.createTask>[0]) {
          const taskId = randomUUID(); wire = displayResultWire({ ...submission, taskId });
          const refs = JSON.parse(submission.requestBody), proof = { same_vehicle: true, vehicle_reference_sufficient: true,
            film_design_preserved: true, film_placement_valid: true };
          wire.snapshot = { ...wire.snapshot, result: { ...wire.result, source: refs.vehicle_catalog_film.image,
            vehicle_catalog_film: refs.vehicle_catalog_film, vehicle_transfer: refs.vehicle_transfer,
            plan: { product_family: "vehicle_wrap", subcategory: "body_wrap" },
            reviews: wire.result.reviews.map(review => ({ ...review, vehicle_transfer: proof })) } };
          return { taskId, taskVersion: 3, status: "completed" as const };
        },
        async findSubmission() { return wire ? { taskId: wire.snapshot.taskId, taskVersion: 3, status: "completed" as const } : null; },
        async completedResult() { if (!wire) throw Error("missing synthetic result"); return wire.snapshot; },
      };
      const runtime = createAgentAppRuntime({ ...x.h.runtimeOptions(), display: agent,
        displayArtifacts: { async read(submission, snapshot, signal) {
          if (!wire) throw Error("missing synthetic artifact");
          return createDisplayAgentArtifactAdapter({ allowedOrigins: ["https://assets.example"], retentionMs: 60000, fetcher: wire.fetcher }).read(submission, snapshot, signal);
        } },
        vehicleProduct: { preparation, sources: { resolve: x.repository.resolve, async readSource() { throw Error("unexpected read"); } },
          grants: { async readGrant() { throw Error("unexpected grant"); } }, async pruneGrants() { return 0; } },
      });
      server = createServer((req, res) => { void (async () => { try {
        for (const route of runtime.routes) if (await route({ req, res, url: new URL(req.url!, "http://127.0.0.1") })) return;
        res.statusCode = 404; res.end();
      } catch (error) { sendError(res, error); } })(); });
      await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
      const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const headers = { Authorization: `Bearer ${x.h.userId}`, "Content-Type": "application/json" };
      const profile = await fetch(`${root}/api/ai/vehicle-product/sources/favorite/${x.product}`, { headers });
      expect(profile.status).toBe(200); const view = await profile.json();
      expect(view).toMatchObject({ source: "favorite", id: x.product, productId: x.product });
      expect(JSON.stringify(view)).not.toMatch(/snapshot|catalog.synthetic|sha256/u);
      const terms = { priceVersion: x.h.policies.display.priceVersion, credits: x.h.policies.display.credits,
        dispatchTtlSeconds: x.h.policies.display.dispatchTtlSeconds, undeliveredPolicy: x.h.policies.display.undeliveredPolicy };
      const draft = { version: 1, accountId: x.h.userId, agent: "display", terms, body: request };
      expect((await fetch(`${root}/api/ai/vehicle-product/drafts`, { method: "POST", headers, body: JSON.stringify(draft) })).status).toBe(200);
      expect((await (await fetch(`${root}/api/ai/agent-tasks/drafts`, { headers })).json()).items).toEqual([]);
      const competitor = { ...draft, body: { ...request, idempotencyKey: randomUUID() } };
      expect((await fetch(`${root}/api/ai/vehicle-product/drafts`, { method: "POST", headers, body: JSON.stringify(competitor) })).status).toBe(409);
      const submit = `${root}/api/ai/vehicle-product/drafts/${request.idempotencyKey}/submit`;
      expect((await fetch(submit, { method: "POST", headers, body: "{}" })).status).toBe(202);
      const replay = await fetch(submit, { method: "POST", headers, body: "{}" }); expect((await replay.json()).replayed).toBe(true);
      await runtime.scheduler.runOnce();
      expect((await createPostgresAgentAppTaskRepository(database).find(x.h.userId, request.idempotencyKey))?.billing.state).toBe("charged");
      const source = await fetch(`${root}/api/ai/vehicle-product/tasks/${request.idempotencyKey}/source`, { headers });
      expect(await source.json()).toEqual({ id: request.idempotencyKey, intent });
      expect((await fetch(`${root}/api/ai/vehicle-product/tasks/${request.idempotencyKey}/source`, { headers: { Authorization: `Bearer ${x.h.foreign}` } })).status).toBe(404);
    } finally {
      if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server!.close(() => resolve())); }
      await x.h.close();
    }
  });
});
