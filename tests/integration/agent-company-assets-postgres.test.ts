// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { installManagedCompanyAssets, verifyManagedCompanyAssets } from "../../server/storage/postgres/managed-company-assets-candidate.ts";
import { createAgentCompanyAssetOperations, captureCompanyModelImport } from "../../server/candidates/agent-company-model-import.ts";
import { createPostgresCompanyAssetRepository } from "../../server/storage/postgres/agent-company-asset-repository.ts";
import { createPostgresAgentMediaRepository } from "../../server/storage/postgres/agent-app-media-repository.ts";
import { createAgentMediaService } from "../../server/orchestration/agent-app-media-service.ts";
import { createAgentSafetyReviewService } from "../../server/orchestration/agent-safety-review-service.ts";
import { createPostgresSafetyReviewJournal } from "../../server/storage/postgres/agent-safety-review-repository.ts";
import { createTencentImageSafetyProvider } from "../../server/integrations/tencent-image-safety.ts";
import { loadTencentSafetyConfiguration as loadAgentSafetyConfiguration } from "../../server/candidates/agent-safety-configuration.ts";
import { captureCompanyAsset } from "../../server/context/agent-company-asset.ts";
import { safetyHash } from "../../server/context/agent-safety-review.ts";
import { safetyEnvironment, safetyPng, safetyTransport } from "../fixtures/agent-safety-review.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
const signal = () => new AbortController().signal;
const mediaConfig = { origin: "https://media.synthetic.invalid", ttlMs: 60000, timeoutMs: 1000 };
const tokenOf = (link: { url: string }) => new URL(link.url).searchParams.get("access_token")!;

describe.skipIf(!url).sequential("Independent company photos, atomic catalog import and revoked private media", () => {
  let database: Database, admin: Database;
  const dbName = `agent_company_${randomUUID().replaceAll("-", "")}`, fixtures: Awaited<ReturnType<typeof agentAppFixture>>[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${dbName}`);
    const parsed = new URL(url!); parsed.pathname = `/${dbName}`; database = createPostgresDatabase({ connectionString: parsed.toString() });
    await database.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", "utf8"));
    await applyPostgresMigrations(database, designerOrderIntentsMigrations);
    await installManagedCompanyAssets(database);
  }, 30000);
  afterEach(async () => { for (const h of fixtures.splice(0)) {
    await database.query("update ai_agent_company_assets set cleanup_after=clock_timestamp()+interval '1 day' where user_id=$1", [h.userId]); await h.close();
  } });
  afterAll(async () => { await database?.close(); if (admin) { await admin.query(`drop database if exists ${dbName}`); await admin.close(); } });
  async function setup(maxCalls = 10, managed = false) {
    const h = await agentAppFixture(database); fixtures.push(h);
    const transport = safetyTransport(), config = loadAgentSafetyConfiguration({ ...safetyEnvironment(), AGENT_APP_REVIEW_APPROVAL_REF: randomUUID(), AGENT_APP_REVIEW_MAX_CALLS: String(maxCalls) });
    const journal = createPostgresSafetyReviewJournal(database), provider = createTencentImageSafetyProvider(config, transport.fetcher);
    const probe = await createAgentSafetyReviewService(journal, provider, config).probe(randomUUID(), safetyPng, "image/png", signal());
    const review = createAgentSafetyReviewService(journal, provider, { ...config, acceptanceId: probe.dataId });
    const ops = createAgentCompanyAssetOperations(database, h.object.storage, review), assets = createPostgresCompanyAssetRepository(database);
    const source = captureCompanyAsset({ assetId: randomUUID(), userId: h.userId, rightsRef: "synthetic-company-reuse", sha256: safetyHash(safetyPng),
      byteLength: safetyPng.length, contentType: "image/png", storageIdentity: h.object.storage.storageIdentity!,
      expiresAt: managed ? null : new Date(Date.now() + 3600000).toISOString(), ...(managed ? { retention: "until_revoked" as const } : {}) });
    const manifest = { version: 1, batchId: randomUUID(), ownerId: h.userId, models: [{ id: randomUUID(), title: "Company model fixture", approvalRef: source.rightsRef, assetId: source.assetId, sha256: source.sha256 }] };
    const repository = createPostgresAgentMediaRepository(database), media = createAgentMediaService(repository, h.object.storage, mediaConfig);
    async function imported() {
      await ops.ingest(source, safetyPng, signal()); const plan = await ops.prepareImport(manifest, signal());
      await ops.executeImport(manifest, plan.planSha256, signal()); return plan;
    }
    return { h, transport, config, journal, provider, probe, review, ops, assets, source, manifest, repository, media, imported };
  }
  it("imports an independently reviewed photo without an AI job, generated result or credit charge, and retries exactly", async () => {
    const f = await setup(), { h, ops, source, manifest, media, transport } = f;
    const creditBefore = (await database.query("select * from ai_credit_accounts where user_id=$1", [h.userId])).rows;
    await ops.ingest(source, safetyPng, signal());
    expect((await media.listModels(h.foreign))).not.toContainEqual(expect.objectContaining({ id: manifest.models[0]!.id }));
    const before = h.object.calls.length, plan = await ops.prepareImport(manifest, signal());
    expect(h.object.calls.slice(before).some(call => ["put", "delete"].includes(call.operation))).toBe(false);
    expect((await database.query("select 1 from ai_agent_company_imports where batch_id=$1", [manifest.batchId])).rows).toHaveLength(0);
    expect(await ops.executeImport(manifest, plan.planSha256, signal())).toMatchObject({ modelCount: 1 });
    await createAgentCompanyAssetOperations(database, h.object.storage, f.review).ingest(source, safetyPng, signal());
    expect(await ops.executeImport(manifest, plan.planSha256, signal())).toMatchObject({ modelCount: 1 });
    expect(h.object.calls.filter(call => call.operation === "put")).toHaveLength(1); expect(transport.fetcher).toHaveBeenCalledTimes(2);
    expect(source.objectKey).toMatch(/^company-private-assets\//u);
    const id = manifest.models[0]!.id, link = await media.models.resolve(h.foreign, id);
    expect(safetyHash((await media.read(tokenOf(link!), signal())).bytes)).toBe(source.sha256);
    expect(safetyHash((await media.readModel(h.foreign, id, signal())).bytes)).toBe(source.sha256);
    const row = (await database.query("select generation_id,company_asset_id from ai_agent_system_models where id=$1", [id])).rows[0];
    expect(row).toEqual({ generation_id: null, company_asset_id: source.assetId });
    for (const table of ["ai_generation_jobs", "ai_private_results"]) expect((await database.query(`select 1 from ${table} where user_id=$1`, [h.userId])).rows).toHaveLength(0);
    expect((await database.query("select * from ai_credit_accounts where user_id=$1", [h.userId])).rows).toEqual(creditBefore);
  });
  it("keeps managed company models until explicit revocation while access links still expire", async () => {
    const f = await setup(10, true); await f.imported();
    const modelId = f.manifest.models[0]!.id;
    expect((await database.query("select expires_at,source_json from ai_agent_company_assets where id=$1", [f.source.assetId])).rows[0]?.expires_at).toBeNull();
    expect(await f.ops.cleanupNext(signal())).toBe(false);
    const link = await f.media.models.resolve(f.h.foreign, modelId);
    expect(Date.parse(link!.expiresAt) - Date.now()).toBeGreaterThan(0);
    expect(Date.parse(link!.expiresAt) - Date.now()).toBeLessThanOrEqual(60000);
    expect(safetyHash((await f.media.read(tokenOf(link!), signal())).bytes)).toBe(f.source.sha256);
    expect(safetyHash((await f.media.readModel(f.h.foreign, modelId, signal())).bytes)).toBe(f.source.sha256);
    await f.ops.revoke(f.h.userId, f.source.assetId);
    expect(await f.media.models.resolve(f.h.foreign, modelId)).toBeNull();
    await expect(f.media.read(tokenOf(link!), signal())).rejects.toThrow();
    expect(await f.ops.cleanupNext(signal())).toBe(true);
  });
  it("keeps the full 0138 business ledger and verifies the separately versioned media extension", async () => {
    const before = (await database.query("select id,checksum from app_schema_migrations order by id")).rows;
    await installManagedCompanyAssets(database); await verifyManagedCompanyAssets(database);
    expect((await database.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(before);
    expect(before.at(-1)?.id).toBe("0138_designer_order_intents");
    await database.run(async tx => {
      await tx.query("update company_asset_lifecycle.schema_version set checksum=$1", ["0".repeat(64)]);
      await expect(verifyManagedCompanyAssets(tx)).rejects.toThrow("COMPANY_ASSET_SCHEMA_REQUIRED");
      throw Error("ROLLBACK_FIXTURE_ONLY");
    }).catch(error => { expect(error.message).toBe("ROLLBACK_FIXTURE_ONLY"); });
    await verifyManagedCompanyAssets(database);
  });
  it("rejects unintentional null dates and never changes an old asset into a managed asset", async () => {
    const f = await setup(); await f.imported();
    expect(() => captureCompanyAsset({ ...f.source, expiresAt: null })).toThrow();
    expect(() => captureCompanyAsset({ ...f.source, retention: "until_revoked" })).toThrow();
    await expect(f.ops.ingest({ ...f.source, expiresAt: null, retention: "until_revoked" }, safetyPng, signal())).rejects.toThrow();
    await expect(database.query("update ai_agent_company_assets set expires_at=null where id=$1", [f.source.assetId])).rejects.toThrow();
    expect((await f.assets.authorize(f.h.userId, f.source.assetId)).expiresAt).toBe(f.source.expiresAt);
  });
  it.each(["Review", "Block"])("keeps a %s safety result private and never uploads or repeats its paid review", async suggestion => {
    const { ops, source, transport, h } = await setup(); transport.controls.suggestion = suggestion;
    for (let i = 0; i < 2; i++) await expect(ops.ingest(source, safetyPng, signal())).rejects.toMatchObject({ code: "AI_COMPANY_ASSET_REVIEW_REQUIRED" });
    expect(transport.fetcher).toHaveBeenCalledTimes(2); expect(h.object.calls).toHaveLength(0);
  });
  it("never resubmits unknown safety replies and shares the finite probe allowance", async () => {
    const { ops, source, transport, h } = await setup(2); transport.controls.loseResponse = true;
    await expect(ops.ingest(source, safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_RESPONSE_UNKNOWN" });
    transport.controls.loseResponse = false;
    await expect(ops.ingest(source, safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_RESPONSE_UNKNOWN" });
    await expect(ops.ingest({ ...source, assetId: randomUUID() }, safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_BUDGET_EXHAUSTED" });
    expect(transport.fetcher).toHaveBeenCalledTimes(2); expect(h.object.calls).toHaveLength(0);
  });
  it("recovers a lost storage receipt by reading the existing object without another review or PUT", async () => {
    const { ops, source, h, transport, review } = await setup();
    h.object.controls.before = async operation => { if (operation === "get") throw Error("synthetic lost readback"); };
    await expect(ops.ingest(source, safetyPng, signal())).rejects.toThrow();
    h.object.controls.before = async () => {};
    expect(await createAgentCompanyAssetOperations(database, h.object.storage, review).ingest(source, safetyPng, signal())).toEqual(source);
    expect(h.object.calls.filter(call => call.operation === "put")).toHaveLength(1); expect(transport.fetcher).toHaveBeenCalledTimes(2);
  });
  it("does not redispatch a persisted write intent with no object after a crash", async () => {
    const { assets, review, source, ops, h, transport } = await setup();
    await assets.prepare(source); const receipt = await review.reviewCompany(source, safetyPng, signal()); await assets.beginWrite(source, receipt.dataId);
    await expect(ops.ingest(source, safetyPng, signal())).rejects.toThrow();
    expect(h.object.calls.some(call => call.operation === "put")).toBe(false); expect(transport.fetcher).toHaveBeenCalledTimes(2);
  });
  it("concurrent imports of the same asset issue at most one review and one PUT", async () => {
    const { ops, source, h, transport } = await setup();
    const results = await Promise.allSettled([ops.ingest(source, safetyPng, signal()), ops.ingest(source, safetyPng, signal())]);
    expect(results.some(result => result.status === "fulfilled")).toBe(true); await ops.ingest(source, safetyPng, signal());
    expect(h.object.calls.filter(call => call.operation === "put")).toHaveLength(1); expect(transport.fetcher).toHaveBeenCalledTimes(2);
  });
  it("rejects changed identity, destination, bytes and revoked assets without extra remote calls", async () => {
    const { ops, source, h, transport } = await setup(); await ops.ingest(source, safetyPng, signal());
    const putCount = h.object.calls.filter(call => call.operation === "put").length;
    for (const patch of [{ rightsRef: "changed" }, { userId: h.foreign }, { sha256: "a".repeat(64) }, { storageIdentity: `s3-v1:${"b".repeat(64)}` }])
      await expect(ops.ingest({ ...source, ...patch }, safetyPng, signal())).rejects.toThrow();
    await ops.revoke(h.userId, source.assetId); await expect(ops.ingest(source, safetyPng, signal())).rejects.toThrow();
    expect(h.object.calls.filter(call => call.operation === "put")).toHaveLength(putCount); expect(transport.fetcher).toHaveBeenCalledTimes(2);
  });
  it.each(["asset", "owner", "viewer", "model"] as const)("rechecks %s revocation after reading bytes and denies existing grants", async kind => {
    const { h, ops, source, imported, manifest, repository, media } = await setup(); await imported();
    const id = manifest.models[0]!.id, link = await media.models.resolve(h.foreign, id);
    const interrupted = createAgentMediaService(repository, { storageIdentity: h.object.storage.storageIdentity, async read(key, options) {
      const bytes = await h.object.storage.read(key, options);
      if (kind === "asset") await ops.revoke(h.userId, source.assetId);
      if (kind === "owner" || kind === "viewer") await database.query("update profiles set account_status='deleted' where id=$1", [kind === "owner" ? h.userId : h.foreign]);
      if (kind === "model") await repository.revokeModel(id); return bytes;
    } }, mediaConfig);
    await expect(interrupted.read(tokenOf(link!), signal())).rejects.toMatchObject({ statusCode: 404 });
    await expect(media.readModel(h.foreign, id, signal())).rejects.toMatchObject({ statusCode: 404 });
  });
  it("does not let a probe or another photo's safety receipt publish a company photo", async () => {
    const { assets, source, review, probe } = await setup(); await assets.prepare(source);
    await expect(assets.beginWrite(source, probe.dataId)).rejects.toThrow();
    const other = captureCompanyAsset({ ...source, assetId: randomUUID() });
    const receipt = await review.reviewCompany(other, safetyPng, signal());
    await expect(assets.beginWrite(source, receipt.dataId)).rejects.toThrow();
    await expect(database.query("update ai_agent_company_assets set source_json='{}' where id=$1", [source.assetId])).rejects.toThrow();
    await expect(database.query("delete from ai_agent_company_assets where id=$1", [source.assetId])).rejects.toThrow();
  });
  it("rolls back an entire catalog batch on a late conflict and rejects changed plans or foreign ownership", async () => {
    const f = await setup(), { ops, source, manifest, imported, h } = f; await imported();
    const second = captureCompanyAsset({ ...source, assetId: randomUUID() }); await ops.ingest(second, safetyPng, signal());
    const model = { ...manifest.models[0]!, id: "00000000-0000-4000-8000-000000000001", assetId: second.assetId };
    const batch = { ...manifest, batchId: randomUUID(), models: [model, { ...manifest.models[0]!, title: "Conflicting last row" }] };
    const plan = await ops.prepareImport(batch, signal());
    await expect(ops.executeImport(batch, plan.planSha256, signal())).rejects.toMatchObject({ code: "AI_COMPANY_IMPORT_CONFLICT" });
    expect((await database.query("select 1 from ai_agent_system_models where id=$1", [model.id])).rows).toHaveLength(0);
    expect((await database.query("select 1 from ai_agent_company_imports where batch_id=$1", [batch.batchId])).rows).toHaveLength(0);
    await expect(ops.executeImport(manifest, "0".repeat(64), signal())).rejects.toThrow();
    await expect(ops.prepareImport({ ...manifest, ownerId: h.foreign }, signal())).rejects.toThrow();
    await expect(ops.prepareImport({ ...manifest, models: [{ ...manifest.models[0], approvalRef: "unbound-rights" }] }, signal())).rejects.toThrow();
  });
  it("handles concurrent exact catalog commits and never revives a revoked entry", async () => {
    const { ops, source, manifest, repository } = await setup(); await ops.ingest(source, safetyPng, signal());
    const plan = await ops.prepareImport(manifest, signal());
    await Promise.all([ops.executeImport(manifest, plan.planSha256, signal()), ops.executeImport(manifest, plan.planSha256, signal())]);
    expect((await database.query("select 1 from ai_agent_company_imports where batch_id=$1", [manifest.batchId])).rows).toHaveLength(1);
    await repository.revokeModel(manifest.models[0]!.id);
    await expect(ops.executeImport(manifest, plan.planSha256, signal())).rejects.toThrow();
  });
  it("keeps denied access during uncertain cleanup and repeats absence observations for a late PUT", async () => {
    const { ops, source, h, assets } = await setup(); await ops.ingest(source, safetyPng, signal()); await ops.revoke(h.userId, source.assetId);
    h.object.controls.retainOnDelete = true; await expect(ops.cleanupNext(signal())).rejects.toThrow();
    expect((await database.query("select last_absence_at from ai_agent_company_assets where id=$1", [source.assetId])).rows[0]?.last_absence_at).toBeNull();
    h.object.controls.retainOnDelete = false;
    await database.query("update ai_agent_company_assets set cleanup_after=clock_timestamp() where id=$1", [source.assetId]);
    expect(await ops.cleanupNext(signal())).toBe(true); await expect(assets.authorize(h.userId, source.assetId)).rejects.toThrow();
    // Simulates a previously dispatched, remote PUT arriving after the first absence observation.
    await h.object.storage.writeCompanyAsset(source, safetyPng, { signal: signal() });
    await expect(assets.authorize(h.userId, source.assetId)).rejects.toThrow();
    await database.query("update ai_agent_company_assets set cleanup_after=clock_timestamp() where id=$1", [source.assetId]);
    expect(await ops.cleanupNext(signal())).toBe(true); expect(h.object.objects.size).toBe(0);
  });
  it("settles a revoked asset after a second absence observation instead of re-checking it forever", async () => {
    const { ops, source, h } = await setup(); await ops.ingest(source, safetyPng, signal()); await ops.revoke(h.userId, source.assetId);
    const after = async () => (await database.query<{ c: string }>("select cleanup_after::text c from ai_agent_company_assets where id=$1", [source.assetId])).rows[0]!.c;
    expect(await ops.cleanupNext(signal())).toBe(true); expect(await after()).not.toBe("infinity");
    // A second observation within four minutes keeps re-observing (late-PUT window).
    await database.query("update ai_agent_company_assets set cleanup_after=clock_timestamp() where id=$1", [source.assetId]);
    expect(await ops.cleanupNext(signal())).toBe(true); expect(await after()).not.toBe("infinity");
    // Once the previous absence is older than four minutes, the next observation settles it for good.
    await database.query("update ai_agent_company_assets set cleanup_after=clock_timestamp(),last_absence_at=clock_timestamp()-interval '5 minutes' where id=$1", [source.assetId]);
    expect(await ops.cleanupNext(signal())).toBe(true); expect(h.object.objects.size).toBe(0);
    expect(await after()).toBe("infinity"); expect(await ops.cleanupNext(signal())).toBe(false);
  });
  it("refuses publication if the owner revokes the asset while the PUT is in flight", async () => {
    const { ops, source, h, assets } = await setup();
    h.object.controls.before = async operation => { if (operation === "put") await ops.revoke(h.userId, source.assetId); };
    await expect(ops.ingest(source, safetyPng, signal())).rejects.toThrow(); await expect(assets.authorize(h.userId, source.assetId)).rejects.toThrow();
    h.object.controls.before = async () => {}; expect(await ops.cleanupNext(signal())).toBe(true); expect(h.object.objects.size).toBe(0);
  });
  it("rejects expired photos and aborted operations without publishing", async () => {
    const { ops, source, transport, h } = await setup();
    await expect(ops.ingest({ ...source, expiresAt: new Date(Date.now() - 1000).toISOString() }, safetyPng, signal())).rejects.toThrow();
    const stopped = new AbortController(); stopped.abort(); await expect(ops.ingest(source, safetyPng, stopped.signal)).rejects.toThrow();
    expect(transport.fetcher).toHaveBeenCalledTimes(1); expect(h.object.calls).toHaveLength(0);
  });
  it("expires an imported photo, denies its old preview and grant, and schedules object cleanup", async () => {
    const { ops, source, manifest, media, assets, h } = await setup();
    const short = captureCompanyAsset({ ...source, expiresAt: new Date(Date.now() + 2000).toISOString() });
    await ops.ingest(short, safetyPng, signal()); const plan = await ops.prepareImport(manifest, signal());
    await ops.executeImport(manifest, plan.planSha256, signal()); const id = manifest.models[0]!.id;
    const link = await media.models.resolve(h.foreign, id); expect(link).not.toBeNull();
    await expect.poll(async () => { try { await assets.authorize(h.userId, short.assetId); return true; } catch { return false; } }, { timeout: 4000 }).toBe(false);
    const before = h.object.calls.length;
    await expect(media.read(tokenOf(link!), signal())).rejects.toThrow(); await expect(media.readModel(h.foreign, id, signal())).rejects.toThrow();
    expect(h.object.calls).toHaveLength(before); expect(await ops.cleanupNext(signal())).toBe(true); expect(h.object.objects.size).toBe(0);
  });
  it("rejects invalid image signatures before a paid review or private upload", async () => {
    const { ops, source, transport, h } = await setup(); const invalid = Buffer.alloc(safetyPng.length, 1);
    await expect(ops.ingest({ ...source, sha256: safetyHash(invalid) }, invalid, signal())).rejects.toMatchObject({ code: "AI_SAFETY_IMAGE_INVALID" });
    expect(transport.fetcher).toHaveBeenCalledTimes(1); expect(h.object.calls).toHaveLength(0);
  });
  it("rejects unbounded manifests, source URLs, duplicate IDs and missing reuse rights", () => {
    const model = { id: randomUUID(), title: "Model", approvalRef: "synthetic-rights", assetId: randomUUID(), sha256: "a".repeat(64) };
    const manifest = { version: 1, batchId: randomUUID(), ownerId: randomUUID(), models: [model] };
    const captured = captureCompanyModelImport(manifest); manifest.models[0]!.title = "Changed"; expect(captured.models[0]?.title).toBe("Model");
    for (const invalid of [null, { ...manifest, models: [] }, { ...manifest, models: Array(51).fill(model) }, { ...manifest, models: [model, model] },
      { ...manifest, models: [{ ...model, approvalRef: "" }] }, { ...manifest, models: [{ ...model, sourceUrl: "https://untrusted.invalid" }] }]) expect(() => captureCompanyModelImport(invalid)).toThrow();
  });
});
