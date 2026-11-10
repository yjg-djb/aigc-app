// @vitest-environment node
import { createWearableDraftService } from "../../server/orchestration/wearable-draft-service.ts";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { tryOnAppRuntimeMigrations, tryOnV2AppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { wearableSlotsCandidate } from "../../server/storage/postgres/wearable-slots-candidate.ts";
import { wearableItemsCandidate } from "../../server/storage/postgres/wearable-items-candidate.ts";
import { wearableSourceGrantsCandidate } from "../../server/storage/postgres/wearable-source-grants-candidate.ts";
import { wearableSubmissionCandidate } from "../../server/storage/postgres/wearable-submission-candidate.ts";
import { createPostgresWearableSourceGrantRepository } from "../../server/storage/postgres/wearable-source-grant-repository.ts";
import { createPostgresWearableSourceRepository } from "../../server/storage/postgres/wearable-source-repository.ts";
import { createPostgresWearableAdmissionRepository } from "../../server/storage/postgres/wearable-admission-repository.ts";
import { createSourceGrantService } from "../../server/orchestration/try-on-source-grant-service.ts";
import { savedWorkRetentionChecksum, savedWorkRetentionSql } from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { assertWearableAdmission, createPostgresTryOnSourceRepository, createPostgresWearablePreparationSources, resolveWearableSource } from "../../server/storage/postgres/display-try-on-repository.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { expectAdmissionWaitsForDeactivation, expectOperationWaitsForDeactivation } from "../fixtures/account-deactivation-race.ts";
import { wearableProductPlacement } from "../../server/context/wearable-product-profile.ts";
import { captureWearableIntent } from "../../server/context/wearable-display.ts";
import { createWearablePreparationService } from "../../server/orchestration/wearable-preparation-service.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { createPostgresWearableSubmissionRepository } from "../../server/storage/postgres/wearable-submission-repository.ts";
import { createPostgresDisplayResultRepository } from "../../server/storage/postgres/display-agent-result-repository.ts";
import { createDisplayAgentResultService } from "../../server/orchestration/display-agent-result-service.ts";
import { createDisplayAgentArtifactAdapter } from "../../server/integrations/display-agent-artifact-adapter.ts";
import { displayResultWire } from "../fixtures/display-agent-result.ts";
import { readWearableOverall } from "../../server/storage/postgres/wearable-overall-repository.ts";
import { captureTryOnIntent, tryOnSlot, tryOnSlotFromClues } from "../../server/context/display-try-on.ts";
import { captureAgentAppCommand } from "../../server/context/agent-app-task.ts";
import { createTryOnPreparationService } from "../../server/orchestration/display-try-on-preparation-service.ts";
import { createPostgresDisplaySubmissionRepository } from "../../server/storage/postgres/display-agent-submission-repository.ts";
import { createWearableTaskService } from "../../server/orchestration/wearable-task-service.ts";
import { readWearableTaskSource } from "../../server/storage/postgres/wearable-task-source.ts";
import { createAgentAppRuntime } from "../../server/candidates/agent-app-runtime.ts";
import { sendError } from "../../server/api/http.mjs";
import { createPostgresAgentAppDraftRepository } from "../../server/storage/postgres/agent-app-draft-repository.ts";
import { tryOnError } from "../../server/context/display-try-on.ts";
import { createDisplaySourcePreflight } from "../../server/orchestration/display-source-preflight.ts";

const url = process.env.TRY_ON_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_TRY_ON_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("wearable source classifier parity", () => {
  let database: Database, admin: Database;
  const name = `wearable_slots_${randomUUID().replaceAll("-", "")}`, id = randomUUID();
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const target = new URL(url!); target.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: target.href });
    await applyPostgresMigrations(database, tryOnAppRuntimeMigrations);
    await database.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", "utf8"));
    await applyPostgresMigrations(database, [...tryOnV2AppRuntimeMigrations, wearableSlotsCandidate, wearableItemsCandidate, wearableSourceGrantsCandidate, wearableSubmissionCandidate]);
  }, 30000);
  afterAll(async () => { await database?.close(); if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); } });
  const jewelry = (kind: string) => ({ identity_fingerprint: { specialist_skill_id: `category.jewelry.${kind}`, product_form: kind },
    category_capability: { specialist_skill_id: `category.jewelry.${kind}`, family: "jewelry", subcategory: kind } });
  it("does not admit wearable products while account deactivation commits", async () => {
    const h = await agentAppFixture(database);
    try {
      const taskId = randomUUID(), request = { idempotencyKey: taskId, expectedPriceVersion: h.policies.display.priceVersion,
        input: { mode: "wearable_v1", projectId: h.projectId, modelId: randomUUID(), scene: "自然光", view: "hand",
          overallGenerationId: null, items: [{ source: "favorite", id: randomUUID(), slot: "hand" }] } };
      const admission = createPostgresWearableAdmissionRepository(database);
      await expectAdmissionWaitsForDeactivation(database, h.userId, taskId, () => admission.admit(h.userId, request, h.policies.display));
    } finally { await h.close(); }
  });
  it("does not issue a wearable source grant while account deactivation commits", async () => {
    const h = await agentAppFixture(database);
    try {
      const productId = randomUUID(), token = "d".repeat(64), grants = createPostgresWearableSourceGrantRepository(database);
      const snapshotJson = JSON.stringify({ source: "favorite", id: productId });
      await expectOperationWaitsForDeactivation(database, h.userId, () => grants.create({ tokenSha256: token, ownerId: h.userId,
        source: "favorite", sourceId: productId, snapshotJson, sha256: "e".repeat(64), contentType: "image/png",
        expiresAt: new Date(Date.now() + 60_000).toISOString() }), "AI_TRY_ON_SOURCE_MEDIA_UNAVAILABLE");
      expect((await database.query("select count(*)::int n from ai_wearable_source_grants where token_sha256=$1", [token])).rows[0]).toEqual({ n: 0 });
    } finally { await h.close(); }
  });
  it("matches application decisions for owned work metadata", async () => {
    const cases = [jewelry("ring"), jewelry("necklace"), jewelry("earwear"), jewelry("bracelet"),
      { ...jewelry("ring"), product_type: "shirt" }, { ...jewelry("necklace"), try_on_slot: "top" },
      { ...jewelry("ring"), category_capability: { specialist_skill_id: "category.jewelry.necklace", family: "jewelry", subcategory: "necklace" } },
      { product_type: "shirt" }, { product_type: "pants" }, { product_type: "模糊产品" }];
    for (const brief of cases) {
      const raw = brief as { product_type?: unknown; try_on_slot?: unknown; identity_fingerprint?: { product_form?: unknown } };
      const garmentSlot = tryOnSlotFromClues(raw.try_on_slot, raw.product_type, raw.identity_fingerprint?.product_form);
      const expected = wearableProductPlacement({ source: "work", id, brief, garmentSlot, canSelectGarment: !!garmentSlot });
      const actual = (await database.query<{ value: string | null }>("select wearable_work_slot($1::jsonb) value", [JSON.stringify(brief)])).rows[0]!.value;
      expect(actual, JSON.stringify(brief)).toBe(expected);
    }
  });
  it("routes an opted-in wearable task through the real worker and private result publication", async () => {
    const h = await agentAppFixture(database);
    let server: ReturnType<typeof createServer> | undefined;
    try {
      const storeId = randomUUID(), categoryId = randomUUID(), productId = randomUUID();
      await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Shop',$3,'merchant','active',clock_timestamp()+interval '1 day')", [storeId, h.foreign, storeId]);
      await database.query("insert into product_categories(id,name,slug) values($1,'首饰',$2)", [categoryId, categoryId]);
      await database.query(`insert into products(id,store_id,category_id,name,category,status,base_price,cover_url,catalog_attributes)
        values($1,$2,$3,'Ring','首饰','active',12,'https://catalog.synthetic.invalid/ring.png','{"product_type":"戒指"}'::jsonb)`, [productId, storeId, categoryId]);
      await database.query("insert into product_favorites(user_id,product_id) values($1,$2)", [h.userId, productId]);
      const expiresAt = new Date(Date.now() + 600000).toISOString();
      const preparation = createWearablePreparationService(createPostgresWearablePreparationSources(database), {
        async model() { return { url: "https://assets.example/person", sha256: "c".repeat(64), contentType: "image/png", expiresAt }; },
        async source() { return { url: "https://assets.example/ring", sha256: "b".repeat(64), contentType: "image/png", expiresAt }; },
        async overall() { throw Error("unexpected overall read"); },
      });
      const library = createPostgresWearableSourceRepository(database);
      let wire: ReturnType<typeof displayResultWire> | undefined;
      const agent = { ...h.display, async preflightWearableDisplay() {},
        async createTask(submission: Parameters<typeof h.display.createTask>[0]) {
          const taskId = randomUUID(); wire = displayResultWire({ ...submission, taskId });
          const refs = JSON.parse(submission.requestBody).wearable;
          const proof = { view: "hand", subject_evidence_sufficient: true, subject_consistent: true,
            anchor_evidence_sufficient: true, anchor_consistent: true,
            items: [{ item_id: refs.items[0].item_id, slot: "hand", present: true, correct_placement: true,
              evidence_sufficient: true, design_preserved: true, fidelity_score: 0.95 }] };
          wire.snapshot = { ...wire.snapshot, result: { ...wire.result, wearable: refs,
            reviews: wire.result.reviews.map(review => ({ ...review, wearable: proof })) } };
          return { taskId, taskVersion: 3, status: "completed" as const };
        },
        async findSubmission() { return wire ? { taskId: wire.snapshot.taskId, taskVersion: 3, status: "completed" as const } : null; },
        async completedResult() { if (!wire) throw Error("missing synthetic result"); return wire.snapshot; },
      };
      let preflightFailure: Error | undefined;
      const runtime = createAgentAppRuntime({ ...h.runtimeOptions(), display: agent,
        displayArtifacts: { async read(submission, snapshot, signal) {
          if (!wire) throw Error("missing synthetic artifact");
          return createDisplayAgentArtifactAdapter({ allowedOrigins: ["https://assets.example"], retentionMs: 60000, fetcher: wire.fetcher }).read(submission, snapshot, signal);
        } },
        wearable: { preparation,
          verifySources: (user, intent) => { if (preflightFailure) return Promise.reject(preflightFailure); return createDisplaySourcePreflight({
            resolve: (owner, item) => library.inspect(owner, item.source, item.id),
            async readSource(owner, source, sourceId) {
              const bytes = Buffer.alloc(32, 1);
              return { bytes, sha256: createHash("sha256").update(bytes).digest("hex"), expiresAt,
                source: await library.inspect(owner, source, sourceId) };
            },
          })(user, intent.items); },
          sources: { list: library.list, inspectView: library.inspectView, async readSource() { throw Error("unexpected read"); } },
          grants: { async readGrant() { throw Error("unexpected grant"); } }, async pruneGrants() { return 0; } },
      });
      server = createServer((req, res) => { void (async () => { try {
        for (const route of runtime.routes) if (await route({ req, res, url: new URL(req.url!, "http://127.0.0.1") })) return;
        res.statusCode = 404; res.end();
      } catch (error) { sendError(res, error); } })(); });
      await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
      const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, taskId = randomUUID();
      const body = { idempotencyKey: taskId, expectedPriceVersion: h.policies.display.priceVersion,
        input: { mode: "wearable_v1", projectId: h.projectId, modelId: randomUUID(), scene: "自然光", view: "hand",
          overallGenerationId: null, items: [{ source: "favorite", id: productId, slot: "hand" }] } };
      const headers = { Authorization: `Bearer ${h.userId}`, "Content-Type": "application/json" };
      const capability = await fetch(`${root}/api/ai/wearable/capability`, { headers });
      expect(capability.status).toBe(200);
      expect(await capability.json()).toEqual({ version: "wearable_display_v1", available: true });
      const terms = { priceVersion: h.policies.display.priceVersion, credits: h.policies.display.credits,
        dispatchTtlSeconds: h.policies.display.dispatchTtlSeconds, undeliveredPolicy: h.policies.display.undeliveredPolicy };
      const draft = { version: 1, accountId: h.userId, agent: "display", terms, body };
      const retiredId = randomUUID(), rejectedBody = { ...body, idempotencyKey: retiredId };
      expect((await fetch(`${root}/api/ai/wearable/drafts`, { method: "POST", headers,
        body: JSON.stringify({ ...draft, body: rejectedBody }) })).status).toBe(200);
      preflightFailure = Object.assign(Error("upstream temporarily unavailable"), { code: "OTHER_UNAVAILABLE", statusCode: 503 });
      expect((await fetch(`${root}/api/ai/wearable/drafts/${retiredId}/submit`, { method: "POST", headers, body: "{}" })).status).toBe(503);
      // An unclassified/unknown response cannot retire the old key or permit a second task.
      expect((await fetch(`${root}/api/ai/wearable/drafts`, { method: "POST", headers, body: JSON.stringify(draft) })).status).toBe(409);
      preflightFailure = tryOnError("AI_TRY_ON_SOURCE_CHECK_TIMEOUT", 503);
      const rejected = await fetch(`${root}/api/ai/wearable/drafts/${retiredId}/submit`, { method: "POST", headers, body: "{}" });
      expect(rejected.status).toBe(503); expect((await rejected.json()).code).toBe("AI_TRY_ON_SOURCE_CHECK_TIMEOUT");
      preflightFailure = undefined;
      const drafts = createPostgresAgentAppDraftRepository(database, "wearable");
      await drafts.prune();
      expect((await database.query("select expires_at=created_at retired from ai_agent_app_drafts where id=$1", [retiredId])).rows[0]).toEqual({ retired: true });
      for (const requireDraft of [true, false]) await expect(createPostgresWearableAdmissionRepository(database)
        .admit(h.userId, rejectedBody, h.policies.display, undefined, requireDraft)).rejects.toMatchObject({ code: "AI_AGENT_DRAFT_UNAVAILABLE" });
      expect((await database.query("select count(*)::int n from ai_generation_jobs where id=$1", [retiredId])).rows[0]).toEqual({ n: 0 });
      expect((await database.query("select count(*)::int n from ai_credit_reservations where generation_id=$1", [retiredId])).rows[0]).toEqual({ n: 0 });
      const saved = await fetch(`${root}/api/ai/wearable/drafts`, { method: "POST", headers, body: JSON.stringify(draft) });
      expect(saved.status).toBe(200);
      const competing = await fetch(`${root}/api/ai/wearable/drafts`, { method: "POST", headers,
        body: JSON.stringify({ ...draft, body: { ...body, idempotencyKey: randomUUID() } }) });
      expect(competing.status).toBe(409);
      expect((await competing.json()).code).toBe("AI_WEARABLE_DRAFT_UNRESOLVED");
      const legacyDrafts = await fetch(`${root}/api/ai/agent-tasks/drafts`, { headers });
      expect((await legacyDrafts.json()).items).toEqual([]);
      const wearableDrafts = await fetch(`${root}/api/ai/wearable/drafts`, { headers });
      expect((await wearableDrafts.json()).items).toHaveLength(1);
      const response = await fetch(`${root}/api/ai/wearable/drafts/${taskId}/submit`, { method: "POST", headers, body: "{}" });
      expect(response.status).toBe(202);
      expect(await drafts.retireUnadmitted(h.userId, taskId)).toBe("admitted");
      const replay = await fetch(`${root}/api/ai/wearable/drafts/${taskId}/submit`, { method: "POST", headers, body: "{}" });
      expect(replay.status).toBe(202); expect((await replay.json()).replayed).toBe(true);
      await runtime.scheduler.runOnce();
      expect((await createPostgresAgentAppTaskRepository(database).find(h.userId, taskId))?.billing.state).toBe("charged");
      const changedPolicy = { ...h.policies.display, priceVersion: "new-price-v2" };
      const replayTasks = createWearableTaskService({ policy: changedPolicy,
        find: createPostgresAgentAppTaskRepository(database).find, admit: createPostgresWearableAdmissionRepository(database).admit,
        readIntent: (user, id) => readWearableTaskSource(database, user, id),
        async preflight() { throw Error("accepted replay must not preflight"); },
        async assertModelAccess() { throw Error("accepted replay must not read model"); },
        async verifySources() { throw Error("accepted replay must not read source"); } });
      const changedTerms = { ...terms, priceVersion: changedPolicy.priceVersion };
      const recovered = await createWearableDraftService(drafts, replayTasks, changedTerms).submit(h.userId, taskId, {});
      expect(recovered).toMatchObject({ replayed: true, item: { id: taskId, billing: { state: "charged", priceVersion: terms.priceVersion } } });
      expect((await database.query("select count(*)::int n from ai_credit_reservations where generation_id=any($1::uuid[])", [[retiredId, taskId]])).rows[0]).toEqual({ n: 1 });
      const source = await fetch(`${root}/api/ai/wearable/tasks/${taskId}/source`, { headers: { Authorization: `Bearer ${h.userId}` } });
      expect(source.status).toBe(200); expect(await source.json()).toEqual({ id: taskId, intent: captureWearableIntent(body.input) });
      const foreign = await fetch(`${root}/api/ai/wearable/tasks/${taskId}/source`, { headers: { Authorization: `Bearer ${h.foreign}` } });
      expect(foreign.status).toBe(404);
    } finally {
      if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server!.close(() => resolve())); }
      await h.close();
    }
  });
  it("matches application decisions for catalog metadata and explicit conflicts", async () => {
    for (const productType of ["戒指", "耳环", "项链", "shirt", "pants", "constructor", "精美项链"]) {
      for (const category of ["首饰", "T恤"]) {
        const attrs = { product_type: productType }, slot = tryOnSlotFromClues(undefined, productType, category);
        const expected = wearableProductPlacement({ source: "favorite", id, attributes: attrs, category, garmentSlot: slot, canSelectGarment: !!slot });
        const actual = (await database.query<{ value: string | null }>("select wearable_catalog_slot($1::jsonb,'{}'::jsonb,'{}'::jsonb,$2) value", [JSON.stringify(attrs), category])).rows[0]!.value;
        expect(actual, `${productType}/${category}`).toBe(expected);
      }
    }
  });
  it("rejects a variant with a conflicting or unknown product type", async () => {
    for (const productType of ["戒指", "项链", "shirt"]) {
      for (const variantType of ["戒指", "项链", "shirt", "pants", "未知"]) {
        const attrs = { product_type: productType }, variant = { product_type: variantType }, category = "其他";
        const garmentSlot = tryOnSlotFromClues(undefined, productType, category);
        const base = wearableProductPlacement({ source: "cart", id, attributes: attrs, category, garmentSlot, canSelectGarment: !!garmentSlot });
        const variantSlot = tryOnSlot(undefined, variantType) ?? wearableProductPlacement({ source: "cart", id,
          attributes: variant, garmentSlot: null, canSelectGarment: false });
        const expected = variantSlot && variantSlot === base ? base : null;
        const actual = (await database.query<{ value: string | null }>("select wearable_catalog_slot($1::jsonb,$2::jsonb,'{}'::jsonb,$3) value",
          [JSON.stringify(attrs), JSON.stringify(variant), category])).rows[0]!.value;
        expect(actual, `${productType}/${variantType}`).toBe(expected);
      }
    }
  });
  it("enforces catalog ownership, rights, source version and immutable admission at database level", async () => {
    const h = await agentAppFixture(database);
    try {
      const storeId = randomUUID(), categoryId = randomUUID(), productId = randomUUID();
      await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Shop',$3,'merchant','active',clock_timestamp()+interval '1 day')", [storeId, h.foreign, storeId]);
      await database.query("insert into product_categories(id,name,slug) values($1,'首饰',$2)", [categoryId, categoryId]);
      await database.query(`insert into products(id,store_id,category_id,name,category,status,base_price,cover_url,catalog_attributes)
        values($1,$2,$3,'Ring','首饰','active',12,'https://catalog.synthetic.invalid/ring.png','{"product_type":"戒指"}'::jsonb)`, [productId, storeId, categoryId]);
      await database.query("insert into product_favorites(user_id,product_id) values($1,$2)", [h.userId, productId]);
      const resolved = await database.run(tx => resolveWearableSource(tx, h.userId, { source: "favorite", id: productId, slot: "hand" }));
      const library = createPostgresWearableSourceRepository(database);
      const listed = await library.list(h.userId, "favorite");
      expect(listed.items).toMatchObject([{ source: "favorite", id: productId, slot: "hand",
        contentPath: `/api/ai/wearable/sources/favorite/${productId}/content`, unavailableReason: null }]);
      expect(JSON.stringify(listed)).not.toMatch(/sha256|snapshotJson|catalog.synthetic.invalid/u);
      await expect(library.inspectView(h.foreign, "favorite", productId)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
      const admission = createPostgresWearableAdmissionRepository(database), taskId = randomUUID();
      const request = { idempotencyKey: taskId, expectedPriceVersion: h.policies.display.priceVersion,
        input: { mode: "wearable_v1", projectId: h.projectId, modelId: randomUUID(), scene: "自然光", view: "hand",
          overallGenerationId: null, items: [{ source: "favorite", id: productId, slot: "hand" }] } };
      const taskRepository = createPostgresAgentAppTaskRepository(database);
      const tasks = createWearableTaskService({ policy: h.policies.display, find: taskRepository.find, admit: admission.admit,
        readIntent: (user, id) => readWearableTaskSource(database, user, id), async preflight() {}, async assertModelAccess() {},
        async verifySources() { return [{ source: resolved.source, id: resolved.id, snapshotJson: resolved.snapshotJson }]; } });
      const blockedId = randomUUID();
      const unavailable = createWearableTaskService({ policy: h.policies.display, find: taskRepository.find, admit: admission.admit,
        readIntent: (user, id) => readWearableTaskSource(database, user, id), async preflight() { throw Error("capability unavailable"); }, async assertModelAccess() {},
        async verifySources() { throw Error("unexpected source read"); } });
      await expect(unavailable.create(h.userId, { ...request, idempotencyKey: blockedId })).rejects.toThrow("capability unavailable");
      expect((await database.query("select count(*)::int n from ai_credit_reservations where generation_id=$1", [blockedId])).rows[0]).toEqual({ n: 0 });
      const changedId = randomUUID();
      await expect(admission.admit(h.userId, { ...request, idempotencyKey: changedId }, h.policies.display,
        [{ source: resolved.source, id: resolved.id, snapshotJson: "stale-read-before-admission" }]))
        .rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
      expect((await database.query("select count(*)::int n from ai_credit_reservations where generation_id=$1", [changedId])).rows[0]).toEqual({ n: 0 });
      expect((await database.query("select count(*)::int n from ai_generation_jobs where id=$1", [changedId])).rows[0]).toEqual({ n: 0 });
      const admitted = await Promise.all([tasks.create(h.userId, request), tasks.create(h.userId, request)]);
      expect(admitted.map(value => value.replayed).sort()).toEqual([false, true]);
      expect(await tasks.source(h.userId, taskId)).toEqual({ id: taskId, intent: captureWearableIntent(request.input) });
      await expect(tasks.source(h.foreign, taskId)).rejects.toMatchObject({ code: "AI_AGENT_APP_TASK_NOT_FOUND" });
      expect((await database.query("select count(*)::int n from ai_credit_reservations where generation_id=$1", [taskId])).rows[0]).toEqual({ n: 1 });
      expect((await database.run(tx => assertWearableAdmission(tx, h.userId, taskId)))[0]!.snapshotJson).toBe(resolved.snapshotJson);
      await expect(database.query("update ai_wearable_items set slot='ear' where generation_id=$1", [taskId])).rejects.toThrow("AI_WEARABLE_SNAPSHOT_IMMUTABLE");
      await expect(admission.admit(h.userId, { ...request, input: { ...request.input, scene: "changed" } }, h.policies.display))
        .rejects.toMatchObject({ code: "AI_AGENT_APP_IDEMPOTENCY_CONFLICT" });
      const claimed = await createPostgresAgentAppTaskRepository(database).claim("display", h.policies.display.scopeHash, "wearable-test", 300);
      expect(claimed).not.toBeNull();
      const expiresAt = new Date(Date.now() + 60000).toISOString(), sourceSha = "b".repeat(64);
      const prep = createWearablePreparationService(createPostgresWearablePreparationSources(database), {
        async model() { return { url: "https://assets.example/person", sha256: "c".repeat(64), contentType: "image/png", expiresAt }; },
        async source() { return { url: "https://assets.example/ring", sha256: sourceSha, contentType: "image/png", expiresAt }; },
        async overall() { throw Error("unexpected overall read"); },
      });
      const intent = captureWearableIntent(request.input), prepared = await prep.prepare(h.userId, taskId, intent);
      const submission = createPostgresWearableSubmissionRepository(database), body = prepared.body;
      const command = { scopeHash: h.policies.display.scopeHash, idempotencyKey: taskId, intentJson: JSON.stringify(intent), requestBody: body,
        requestFingerprint: createHash("sha256").update(body).digest("hex"), designReferenceExpiresAt: prepared.designReferenceExpiresAt };
      expect((await submission.prepare(claimed!.fence, command)).state).toBe("prepared");
      const claims = await Promise.all([submission.claim(claimed!.fence, h.policies.display.scopeHash), submission.claim(claimed!.fence, h.policies.display.scopeHash)]);
      expect(claims.filter(value => value.dispatchToken)).toHaveLength(1);
      const tokenClaim = claims.find(value => value.dispatchToken)!;
      const bound = await submission.bind(h.userId, taskId, tokenClaim.dispatchToken!, randomUUID());
      expect(bound.state).toBe("bound");
      const wire = displayResultWire(bound), references = JSON.parse(body).wearable;
      const wearable = { view: "hand", subject_evidence_sufficient: true, subject_consistent: true,
        anchor_evidence_sufficient: true, anchor_consistent: true,
        items: [{ item_id: references.items[0].item_id, slot: "hand", present: true, correct_placement: true,
          evidence_sufficient: true, design_preserved: true, fidelity_score: 0.95 }] };
      const result = { ...wire.result, wearable: references, reviews: wire.result.reviews.map(review => ({ ...review, wearable })) };
      const publicationFor = (candidate: typeof result) => createDisplayAgentResultService({ submissions: submission,
        repository: createPostgresDisplayResultRepository(database), storage: h.object.storage, review: h.review,
        agent: { submissionScope: h.policies.display.scopeHash, async completedResult() { return { ...wire.snapshot, result: candidate }; } },
        artifacts: createDisplayAgentArtifactAdapter({ allowedOrigins: ["https://assets.example"], retentionMs: 60000, fetcher: wire.fetcher }) });
      const badWearable = { ...wearable, items: wearable.items.map(item => ({ ...item, design_preserved: false })) };
      await expect(publicationFor({ ...result, reviews: wire.result.reviews.map(review => ({ ...review, wearable: badWearable })) })
        .publish(claimed!.fence)).rejects.toThrow();
      expect(wire.fetcher).not.toHaveBeenCalled();
      expect((await database.query("select status from ai_credit_reservations where generation_id=$1", [taskId])).rows[0]).toEqual({ status: "reserved" });
      const publication = publicationFor(result);
      await publication.publish(claimed!.fence);
      const published = await createPostgresAgentAppTaskRepository(database).find(h.userId, taskId);
      expect(published).toMatchObject({ state: "completed", billing: { state: "charged" } });
      const badId = randomUUID();
      await expect(admission.admit(h.foreign, { ...request, idempotencyKey: badId }, h.policies.display)).rejects.toThrow();
      expect((await database.query("select count(*)::int n from ai_credit_reservations where generation_id=$1", [badId])).rows[0]).toEqual({ n: 0 });
      const shirtId = randomUUID(), detailId = randomUUID();
      await database.query(`insert into products(id,store_id,category_id,name,category,status,base_price,cover_url,catalog_attributes)
        values($1,$2,$3,'Shirt','服装','active',12,'https://catalog.synthetic.invalid/shirt.png','{"product_type":"shirt"}'::jsonb)`, [shirtId, storeId, categoryId]);
      await database.query("insert into product_favorites(user_id,product_id) values($1,$2)", [h.userId, shirtId]);
      await expect(admission.admit(h.userId, { ...request, idempotencyKey: detailId, input: { ...request.input,
        overallGenerationId: randomUUID(), items: [{ source: "favorite", id: shirtId, slot: "top" }, { source: "favorite", id: productId, slot: "hand" }] } }, h.policies.display)).rejects.toThrow();
      expect((await database.query("select count(*)::int n from ai_credit_reservations where generation_id=$1", [detailId])).rows[0]).toEqual({ n: 0 });
      await expect(database.run(tx => assertWearableAdmission(tx, h.userId, randomUUID())))
        .rejects.toMatchObject({ code: "AI_WEARABLE_ADMISSION_REQUIRED" });
      const valid = async (user = h.userId, snapshot = resolved.snapshotJson) => (await database.query<{ ok: boolean }>(
        "select wearable_item_authorized(row($1::uuid,$2::uuid,0,'favorite',$3::uuid,'hand',$4::uuid,$5)::ai_wearable_items) ok",
        [randomUUID(), user, productId, resolved.garmentKey, snapshot])).rows[0]!.ok;
      expect(await valid()).toBe(true);
      expect(await valid(h.foreign)).toBe(false);
      const grants = createPostgresWearableSourceGrantRepository(database), token = "a".repeat(64);
      const bytes = Buffer.from("synthetic wearable source bytes"), digest = createHash("sha256").update(bytes).digest("hex");
      const inspect = (user: string, source: "work" | "favorite" | "cart", id: string) =>
        database.run(tx => resolveWearableSource(tx, user, { source, id }));
      const sourceGrants = createSourceGrantService({ repository: grants, inspect, ttlMs: 60000,
        async readSource(user, source, id) {
          return { source: await inspect(user, source, id), bytes, sha256: digest, contentType: "image/png" as const,
            expiresAt: new Date(Date.now() + 60000).toISOString() };
        } });
      const issued = await sourceGrants.issue(h.userId, resolved, { sha256: digest, contentType: "image/png",
        expiresAt: new Date(Date.now() + 60000).toISOString() });
      expect((await sourceGrants.readGrant(issued.token, new AbortController().signal)).sha256).toBe(digest);
      await grants.create({ tokenSha256: token, ownerId: h.userId, source: "favorite", sourceId: productId,
        snapshotJson: resolved.snapshotJson, sha256: "b".repeat(64), contentType: "image/png",
        expiresAt: new Date(Date.now() + 60000).toISOString() });
      expect((await grants.authorize(token)).sourceId).toBe(productId);
      await expect(database.query("update ai_wearable_source_grants set sha256=$2 where token_sha256=$1", [token, "c".repeat(64)]))
        .rejects.toThrow("AI_WEARABLE_SOURCE_GRANT_IMMUTABLE");
      await expect(database.query(`insert into ai_wearable_items(generation_id,user_id,position,source,source_id,slot,garment_key,snapshot_json)
       values($1,$2,0,'favorite',$3,'hand',$4,$5)`, [randomUUID(), h.userId, productId, resolved.garmentKey, resolved.snapshotJson]))
        .rejects.toThrow("AI_WEARABLE_ADMISSION_AUTHORITY_INVALID");
      await database.query("update products set catalog_attributes=$2::jsonb where id=$1", [productId, JSON.stringify({ product_type: "项链" })]);
      expect(await valid()).toBe(false);
      await expect(grants.authorize(token)).rejects.toThrow();
      await expect(sourceGrants.readGrant(issued.token, new AbortController().signal)).rejects.toThrow();
      await database.query("update products set catalog_attributes=$2::jsonb,brand_rights_current=false where id=$1", [productId, JSON.stringify({ product_type: "戒指" })]);
      expect(await valid()).toBe(false);
    } finally { await h.close(); }
  });
  it("enforces confirmed work ownership and revocation for jewelry", async () => {
    const h = await agentAppFixture(database);
    try {
      const original = h.creative.createTask.getMockImplementation()!;
      h.creative.createTask.mockImplementation(async (user, input) => {
        const task = await original(user, input), result = task.result as { creative_agent: { design_brief: Record<string, unknown> } };
        const brief = result.creative_agent.design_brief, identity = brief.identity_fingerprint as Record<string, unknown>;
        brief.product_type = "戒指"; identity.specialist_skill_id = "category.jewelry.ring"; identity.product_form = "戒指";
        brief.category_capability = { family: "jewelry", subcategory: "ring", specialist_skill_id: "category.jewelry.ring" };
        return task;
      });
      const body = h.createInput(); await h.runtime().service.create(h.userId, "creative", body); await h.runtime().scheduler.runOnce();
      const task = await h.runtime().service.get(h.userId, body.idempotencyKey);
      expect(task.state).toBe("completed");
      expect((await h.request(`/api/ai/agent-tasks/${task.id}/confirm`, { ...task.design!, idempotencyKey: task.id })).status).toBe(200);
      const resolved = await database.run(tx => resolveWearableSource(tx, h.userId, { source: "work", id: task.id, slot: "hand" }));
      const valid = async (user = h.userId) => (await database.query<{ ok: boolean }>(
        "select wearable_item_authorized(row($1::uuid,$2::uuid,0,'work',$3::uuid,'hand',$4::uuid,$5)::ai_wearable_items) ok",
        [randomUUID(), user, task.id, resolved.garmentKey, resolved.snapshotJson])).rows[0]!.ok;
      expect(await valid()).toBe(true);
      expect(await valid(h.foreign)).toBe(false);
      await h.request(`/api/ai/private-results/${task.id}`, undefined, h.userId, "DELETE");
      expect(await valid()).toBe(false);
    } finally { await h.close(); }
  });
  it("publishes an overall outfit then binds a paid detail to that exact result", async () => {
    const h = await agentAppFixture(database);
    try {
      const storeId = randomUUID(), categoryId = randomUUID(), topId = randomUUID(), ringId = randomUUID(), modelId = randomUUID();
      await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Shop',$3,'merchant','active',clock_timestamp()+interval '1 day')", [storeId, h.foreign, storeId]);
      await database.query("insert into product_categories(id,name,slug) values($1,'商品',$2)", [categoryId, categoryId]);
      for (const [productId, type] of [[topId, "shirt"], [ringId, "戒指"]]) {
        await database.query(`insert into products(id,store_id,category_id,name,category,status,base_price,cover_url,catalog_attributes)
          values($1,$2,$3,$4,'商品','active',12,$5,$6::jsonb)`, [productId, storeId, categoryId, type, `https://catalog.synthetic.invalid/${productId}.png`, JSON.stringify({ product_type: type })]);
        await database.query("insert into product_favorites(user_id,product_id) values($1,$2)", [h.userId, productId]);
      }
      const base = { mode: "wearable_v1", projectId: h.projectId, modelId, scene: "自然光",
        items: [{ source: "favorite", id: topId, slot: "top" }, { source: "favorite", id: ringId, slot: "hand" }] };
      const admission = createPostgresWearableAdmissionRepository(database), tasks = createPostgresAgentAppTaskRepository(database);
      const submission = createPostgresWearableSubmissionRepository(database), sources = createPostgresWearablePreparationSources(database);
      async function generate(taskId: string, detail: boolean, parentId: string | null) {
        const intent = captureWearableIntent({ ...base, view: detail ? "hand" : "overall", overallGenerationId: parentId });
        await admission.admit(h.userId, { idempotencyKey: taskId, expectedPriceVersion: h.policies.display.priceVersion, input: intent }, h.policies.display);
        const claimed = await tasks.claim("display", h.policies.display.scopeHash, "wearable-flow", 300); expect(claimed?.job.id).toBe(taskId);
        const expiresAt = new Date(Date.now() + 60000).toISOString();
        const prep = createWearablePreparationService(sources, {
          async model() { return { url: "https://assets.example/person", sha256: "c".repeat(64), contentType: "image/png", expiresAt }; },
          async source(_user, item) { return { url: `https://assets.example/${item.slot}`, sha256: (item.slot === "top" ? "d" : "b").repeat(64), contentType: "image/png", expiresAt }; },
          async overall(_user, asset) { return { url: "https://assets.example/overall", sha256: asset.sha256, contentType: asset.contentType, expiresAt }; },
        });
        const prepared = await prep.prepare(h.userId, taskId, intent), body = prepared.body;
        const command = { scopeHash: h.policies.display.scopeHash, idempotencyKey: taskId, intentJson: JSON.stringify(intent), requestBody: body,
          requestFingerprint: createHash("sha256").update(body).digest("hex"), designReferenceExpiresAt: prepared.designReferenceExpiresAt };
        if (detail) {
          for (const target of ["person", "item"] as const) {
            const altered = JSON.parse(body);
            if (target === "person") altered.wearable.person.content_sha256 = "f".repeat(64);
            else altered.wearable.items[0].image.content_sha256 = "f".repeat(64);
            const forged = JSON.stringify(altered);
            await expect(database.query(`insert into ai_display_agent_submissions
              (generation_id,user_id,project_id,confirmation_id,scope_hash,idempotency_key,intent_json,request_body,request_fingerprint,design_reference_expires_at,state)
              values($1,$2,$3,null,$4,$1,$5,$6,$7,$8,'prepared')`,
            [taskId, h.userId, h.projectId, command.scopeHash, command.intentJson, forged,
              createHash("sha256").update(forged).digest("hex"), command.designReferenceExpiresAt]))
              .rejects.toThrow("AI_WEARABLE_DISPATCH_AUTHORITY_INVALID");
          }
        }
        await submission.prepare(claimed!.fence, command);
        const dispatched = await submission.claim(claimed!.fence, h.policies.display.scopeHash);
        const bound = await submission.bind(h.userId, taskId, dispatched.dispatchToken!, randomUUID());
        const wire = displayResultWire(bound), references = JSON.parse(body).wearable;
        const proof = { view: intent.view, subject_evidence_sufficient: true, subject_consistent: true,
          anchor_evidence_sufficient: true, anchor_consistent: true,
          items: references.items.filter((item: { slot: string }) => !detail || item.slot === "hand")
            .map((item: { item_id: string; slot: string }) => ({ item_id: item.item_id, slot: item.slot, present: true,
              correct_placement: true, evidence_sufficient: true, design_preserved: true, fidelity_score: 0.95 })) };
        const result = { ...wire.result, wearable: references, reviews: wire.result.reviews.map(review => ({ ...review, wearable: proof })) };
        const publication = createDisplayAgentResultService({ submissions: submission, repository: createPostgresDisplayResultRepository(database),
          storage: h.object.storage, review: h.review,
          agent: { submissionScope: h.policies.display.scopeHash, async completedResult() { return { ...wire.snapshot, result }; } },
          artifacts: createDisplayAgentArtifactAdapter({ allowedOrigins: ["https://assets.example"], retentionMs: 60000, fetcher: wire.fetcher }) });
        await publication.publish(claimed!.fence);
        return { intent, prepared };
      }
      const parentId = randomUUID(), overall = await generate(parentId, false, null);
      const parent = await database.run(tx => readWearableOverall(tx, h.userId, parentId));
      expect(parent.record.sourceSnapshotSha256).toBe(overall.prepared.sourceSnapshotSha256);
      const detailId = randomUUID(), detail = await generate(detailId, true, parentId);
      expect(JSON.parse(detail.prepared.body).wearable.overall_anchor.content_sha256).toBe(parent.asset.sha256);
      expect((await tasks.find(h.userId, detailId))?.billing.state).toBe("charged");
      const changedId = randomUUID();
      await database.query("update products set catalog_attributes=$2::jsonb where id=$1", [ringId, JSON.stringify({ product_type: "项链" })]);
      await expect(admission.admit(h.userId, { idempotencyKey: changedId, expectedPriceVersion: h.policies.display.priceVersion,
        input: { ...base, view: "hand", overallGenerationId: parentId } }, h.policies.display)).rejects.toThrow();
      expect((await database.query("select count(*)::int n from ai_credit_reservations where generation_id=$1", [changedId])).rows[0]).toEqual({ n: 0 });
    } finally { await h.close(); }
  }, 30000);
  it("keeps legacy try-on admission, dispatch and publication working with the new guards installed", async () => {
    const h = await agentAppFixture(database);
    try {
      const storeId = randomUUID(), categoryId = randomUUID(), productId = randomUUID(), taskId = randomUUID();
      await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Shop',$3,'merchant','active',clock_timestamp()+interval '1 day')", [storeId, h.foreign, storeId]);
      await database.query("insert into product_categories(id,name,slug) values($1,'服装',$2)", [categoryId, categoryId]);
      await database.query(`insert into products(id,store_id,category_id,name,category,status,base_price,cover_url,catalog_attributes)
        values($1,$2,$3,'Shirt','服装','active',12,'https://catalog.synthetic.invalid/shirt.png','{"product_type":"shirt"}'::jsonb)`, [productId, storeId, categoryId]);
      await database.query("insert into product_favorites(user_id,product_id) values($1,$2)", [h.userId, productId]);
      const intent = captureTryOnIntent({ mode: "try_on", projectId: h.projectId, modelId: randomUUID(), scene: "自然光",
        items: [{ source: "favorite", id: productId, slot: "top" }] });
      const tasks = createPostgresAgentAppTaskRepository(database), sources = createPostgresTryOnSourceRepository(database);
      const command = captureAgentAppCommand("display", { idempotencyKey: taskId, expectedPriceVersion: h.policies.display.priceVersion, input: intent });
      await tasks.admit(h.userId, command, h.policies.display);
      const claimed = await tasks.claim("display", h.policies.display.scopeHash, "legacy-flow", 300); expect(claimed?.job.id).toBe(taskId);
      const expiresAt = new Date(Date.now() + 60000).toISOString();
      const prep = createTryOnPreparationService(sources, {
        async resolveModel() { return { url: "https://assets.example/person", sha256: "c".repeat(64), contentType: "image/png", expiresAt }; },
        async materialize() { return { url: "https://assets.example/shirt", sha256: "d".repeat(64), contentType: "image/png", expiresAt }; },
      }, true);
      const prepared = await prep.prepare(h.userId, taskId, intent), body = prepared.body;
      const submission = createPostgresDisplaySubmissionRepository(database);
      await submission.prepare(claimed!.fence, { scopeHash: h.policies.display.scopeHash, idempotencyKey: taskId, intentJson: JSON.stringify(intent),
        requestBody: body, requestFingerprint: createHash("sha256").update(body).digest("hex"), designReferenceExpiresAt: prepared.designReferenceExpiresAt });
      const dispatched = await submission.claim(claimed!.fence, h.policies.display.scopeHash);
      const bound = await submission.bind(h.userId, taskId, dispatched.dispatchToken!, randomUUID());
      const wire = displayResultWire(bound), refs = JSON.parse(body).try_on;
      const result = { ...wire.result, try_on: refs, reviews: wire.result.reviews.map(review => ({ ...review, try_on: {
        person_count: 1, same_person: true, person_reference_sufficient: true, person_consistency_score: 0.95,
        head_fully_visible: true, feet_fully_visible: true,
        garments: refs.garments.map((item: { item_id: string; slot: string }) => ({ ...item, present: true,
          correct_slot: true, sufficiently_visible: true, design_preserved: true, fidelity_score: 0.95 })) } })) };
      await createDisplayAgentResultService({ submissions: submission, repository: createPostgresDisplayResultRepository(database),
        storage: h.object.storage, review: h.review,
        agent: { submissionScope: h.policies.display.scopeHash, async completedResult() { return { ...wire.snapshot, result }; } },
        artifacts: createDisplayAgentArtifactAdapter({ allowedOrigins: ["https://assets.example"], retentionMs: 60000, fetcher: wire.fetcher }) }).publish(claimed!.fence);
      expect((await tasks.find(h.userId, taskId))?.billing.state).toBe("charged");
    } finally { await h.close(); }
  }, 30000);
  it("requires the verified saved-work schema when retention is installed", async () => {
    await database.query(savedWorkRetentionSql);
    await database.query("insert into saved_work.schema_version values(1,$1)", [savedWorkRetentionChecksum]);
    const h = await agentAppFixture(database);
    try {
      const original = h.creative.createTask.getMockImplementation()!;
      h.creative.createTask.mockImplementation(async (user, input) => {
        const task = await original(user, input), result = task.result as { creative_agent: { design_brief: Record<string, unknown> } };
        const brief = result.creative_agent.design_brief, identity = brief.identity_fingerprint as Record<string, unknown>;
        brief.product_type = "项链"; identity.specialist_skill_id = "category.jewelry.necklace"; identity.product_form = "项链";
        brief.category_capability = { family: "jewelry", subcategory: "necklace", specialist_skill_id: "category.jewelry.necklace" };
        return task;
      });
      const body = h.createInput(); await h.runtime().service.create(h.userId, "creative", body); await h.runtime().scheduler.runOnce();
      const task = await h.runtime().service.get(h.userId, body.idempotencyKey);
      expect((await h.request(`/api/ai/agent-tasks/${task.id}/confirm`, { ...task.design!, idempotencyKey: task.id })).status).toBe(200);
      const resolved = await database.run(tx => resolveWearableSource(tx, h.userId, { source: "work", id: task.id, slot: "neck" }));
      const valid = async () => (await database.query<{ ok: boolean }>(
        "select wearable_item_authorized(row($1::uuid,$2::uuid,0,'work',$3::uuid,'neck',$4::uuid,$5)::ai_wearable_items) ok",
        [randomUUID(), h.userId, task.id, resolved.garmentKey, resolved.snapshotJson])).rows[0]!.ok;
      expect(await valid()).toBe(true);
      await database.query("update saved_work.schema_version set checksum='wrong'");
      expect(await valid()).toBe(false);
    } finally { await h.close(); }
  });
});
