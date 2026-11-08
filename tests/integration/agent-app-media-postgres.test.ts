// @vitest-environment node
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { agentAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { startAgentAppHost } from "../../server/candidates/agent-app-host.ts";
import { createPostgresAgentMediaRepository } from "../../server/storage/postgres/agent-app-media-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createAgentMediaService } from "../../server/orchestration/agent-app-media-service.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { agentAppHostEnvironment } from "../fixtures/agent-app-host.ts";
import { captureAgentModelImport, prepareAgentModelImport } from "../../server/candidates/agent-system-model-import.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
const config = { origin: "https://media.synthetic.invalid", ttlMs: 60000, timeoutMs: 5000 };
const tokenOf = (link: { url: string }) => new URL(link.url).searchParams.get("access_token")!;
const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const signal = () => new AbortController().signal;

describe.skipIf(!url).sequential("Persisted Agent reference capabilities and approved model catalog", () => {
  let database: Database, admin: Database;
  const dbName = `agent_media_${randomUUID().replaceAll("-", "")}`;
  const fixtures: Awaited<ReturnType<typeof agentAppFixture>>[] = [], hosts: Awaited<ReturnType<typeof startAgentAppHost>>[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${dbName}`);
    const parsed = new URL(url!); parsed.pathname = `/${dbName}`;
    database = createPostgresDatabase({ connectionString: parsed.toString() }); await applyPostgresMigrations(database, agentAppRuntimeMigrations);
  }, 30000);
  afterEach(async () => { for (const host of hosts.splice(0)) await host.shutdown(); for (const h of fixtures.splice(0)) await h.close(); });
  afterAll(async () => { await database?.close(); if (admin) { await admin.query(`drop database if exists ${dbName}`); await admin.close(); } });
  async function setup() {
    const h = await agentAppFixture(database); fixtures.push(h);
    const input = h.createInput(); expect((await h.request("/api/ai/agent-tasks/creative", input)).status).toBe(202);
    await h.runtime().scheduler.runOnce();
    const repository = createPostgresAgentMediaRepository(database), source = await repository.source(h.userId, input.idempotencyKey);
    const media = createAgentMediaService(repository, h.object.storage, config);
    const approval = { id: randomUUID(), title: "Synthetic model", approvalRef: "synthetic-reuse-approval", source };
    const approve = () => repository.approveModel(approval);
    const revoke = () => createPostgresPrivateResultRepository(database).revoke(h.userId, source.generationId);
    return { h, repository, media, source, approval, approve, revoke };
  }
  it("prepares a company model manifest from verified private bytes without changing catalog approval", async () => {
    const { h, source, approve, approval } = await setup();
    const manifest = { version: 1, batchId: randomUUID(), ownerId: h.userId, models: [{ id: approval.id, title: approval.title, approvalRef: approval.approvalRef, generationId: source.generationId, sha256: source.sha256 }] };
    const before = h.object.calls.length, plan = await prepareAgentModelImport(database, h.object.storage, manifest, signal());
    expect(plan.models[0]).toMatchObject({ catalogState: "not_registered", source }); expect(plan.planSha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(h.object.calls.slice(before).some(call => call.request.method === "PUT" || call.request.method === "DELETE")).toBe(false);
    expect((await database.query("select 1 from ai_agent_system_models where id=$1", [approval.id])).rows).toHaveLength(0);
    expect((await prepareAgentModelImport(database, h.object.storage, manifest, signal())).planSha256).toBe(plan.planSha256);
    await approve(); expect((await prepareAgentModelImport(database, h.object.storage, manifest, signal())).models[0]?.catalogState).toBe("already_registered");
    await expect(prepareAgentModelImport(database, h.object.storage, { ...manifest, models: [{ ...manifest.models[0], title: "Changed title" }] }, signal())).rejects.toMatchObject({ code: "AI_MODEL_IMPORT_CATALOG_CONFLICT" });
  });
  it("rejects foreign, changed and revoked import sources", async () => {
    const { h, source, approval, revoke } = await setup();
    const model = { id: approval.id, title: approval.title, approvalRef: approval.approvalRef, generationId: source.generationId, sha256: source.sha256 };
    const manifest = { version: 1, batchId: randomUUID(), ownerId: h.userId, models: [model] };
    await expect(prepareAgentModelImport(database, h.object.storage, { ...manifest, ownerId: h.foreign }, signal())).rejects.toThrow();
    await expect(prepareAgentModelImport(database, h.object.storage, { ...manifest, models: [{ ...model, sha256: "b".repeat(64) }] }, signal())).rejects.toMatchObject({ code: "AI_MODEL_IMPORT_SOURCE_CONFLICT" });
    await revoke(); await expect(prepareAgentModelImport(database, h.object.storage, manifest, signal())).rejects.toThrow();
  });
  it("captures a bounded manifest and rejects URL substitutions, missing rights references and duplicate identities", () => {
    const model = { id: randomUUID(), title: "Company model", approvalRef: "rights-record", generationId: randomUUID(), sha256: "a".repeat(64) };
    const manifest = { version: 1, batchId: randomUUID(), ownerId: randomUUID(), models: [model] };
    const captured = captureAgentModelImport(manifest); manifest.models[0]!.title = "Mutated"; expect(captured.models[0]?.title).toBe("Company model");
    for (const invalid of [null, { ...manifest, version: 2 }, { ...manifest, url: "https://untrusted.invalid/model" },
      { ...manifest, models: [] }, { ...manifest, models: [model, model] }, { ...manifest, models: [{ ...model, approvalRef: "" }] },
      { ...manifest, models: [{ ...model, sourceUrl: "https://untrusted.invalid/model" }] }]) expect(() => captureAgentModelImport(invalid)).toThrow();
  });
  it("stores only a token digest, binds exact private bytes and reads the same grant after service reconstruction", async () => {
    const { h, repository, media, source } = await setup(), link = await media.issuer.issue(source), token = tokenOf(link);
    expect(link.url).not.toContain(source.objectKey); expect(link.url).not.toContain(source.userId);
    const row = (await database.query("select * from ai_agent_media_grants where token_sha256=$1", [digest(token)])).rows[0];
    expect(JSON.stringify(row)).not.toContain(token); expect(row?.source_user_id).toBe(h.userId);
    expect(Date.parse(link.expiresAt)).toBeLessThanOrEqual(Date.parse(source.expiresAt));
    const restarted = createAgentMediaService(repository, h.object.storage, config), result = await restarted.read(token, signal());
    expect(digest(result.bytes)).toBe(source.sha256); expect(result.expiresAt).toBe(link.expiresAt);
  });
  it("rejects stale descriptors and the wrong storage destination before issuing a grant", async () => {
    const { h, media, source, repository } = await setup();
    await expect(media.issuer.issue({ ...source, byteLength: source.byteLength + 1 })).rejects.toThrow();
    const wrong = createAgentMediaService(repository, { ...h.object.storage, storageIdentity: `s3-v1:${"b".repeat(64)}` }, config);
    await expect(wrong.issuer.issue(source)).rejects.toThrow();
    expect((await database.query("select 1 from ai_agent_media_grants where viewer_id=$1", [h.userId])).rows).toHaveLength(0);
  });
  it("requires explicit approval and never lets an arbitrary client model ID become a reference", async () => {
    const { h, media, approval, approve, repository } = await setup();
    expect(await media.models.resolve(h.foreign, approval.id)).toBeNull();
    await approve(); await approve();
    expect(await media.listModels(h.foreign)).toContainEqual({ id: approval.id, title: approval.title });
    const reference = await media.models.resolve(h.foreign, approval.id); expect(reference).not.toBeNull();
    expect(digest((await media.read(tokenOf(reference!), signal())).bytes)).toBe(approval.source.sha256);
    await expect(repository.approveModel({ ...approval, title: "Changed" })).rejects.toMatchObject({ statusCode: 409 });
    await expect(database.query("update ai_agent_system_models set approval_ref='changed' where id=$1", [approval.id])).rejects.toThrow();
    await repository.revokeModel(approval.id);
    expect(await media.models.resolve(h.foreign, approval.id)).toBeNull();
    await expect(media.read(tokenOf(reference!), signal())).rejects.toMatchObject({ statusCode: 404 });
    await expect(approve()).rejects.toMatchObject({ statusCode: 409 });
  });
  it.each(["source", "viewer", "model"] as const)("rejects %s revocation during the byte read before returning any bytes", async kind => {
    const { h, repository, media, approve, approval, revoke } = await setup(); await approve();
    const link = await media.models.resolve(h.foreign, approval.id);
    const interrupted = createAgentMediaService(repository, { storageIdentity: h.object.storage.storageIdentity, async read(key, options) {
      const bytes = await h.object.storage.read(key, options);
      if (kind === "source") await revoke();
      if (kind === "viewer") await database.query("update profiles set account_status='deleted' where id=$1", [h.foreign]);
      if (kind === "model") await repository.revokeModel(approval.id);
      return bytes;
    } }, config);
    await expect(interrupted.read(tokenOf(link!), signal())).rejects.toMatchObject({ statusCode: 404 });
  });
  it("rejects invalid, expired or revoked links before storage IO and prunes only expired grants", async () => {
    const { h, repository, source, revoke } = await setup(), read = vi.fn(h.object.storage.read);
    const media = createAgentMediaService(repository, { storageIdentity: h.object.storage.storageIdentity, read }, config), link = await media.issuer.issue(source);
    const token = randomBytes(32).toString("base64url");
    const grant = { viewerId: h.userId, source, modelId: null, expiresAt: new Date(Date.now() + 350).toISOString() };
    await repository.saveGrant(digest(token), grant);
    for (const invalid of ["", "bad", `${tokenOf(link)}=`, randomBytes(32).toString("base64url")]) await expect(media.read(invalid, signal())).rejects.toMatchObject({ statusCode: 404 });
    await expect.poll(async () => { try { await repository.authorizeGrant(digest(token)); return true; } catch { return false; } }, { timeout: 3000 }).toBe(false);
    await expect(media.read(token, signal())).rejects.toMatchObject({ statusCode: 404 }); expect(read).not.toHaveBeenCalled();
    expect(await repository.pruneExpiredGrants()).toBeGreaterThanOrEqual(1);
    expect((await database.query("select 1 from ai_agent_media_grants where token_sha256=$1", [digest(token)])).rows).toHaveLength(0);
    expect((await database.query("select 1 from ai_agent_media_grants where token_sha256=$1", [digest(tokenOf(link))])).rows).toHaveLength(1);
    await expect(database.query("update ai_agent_media_grants set expires_at=clock_timestamp()+interval '1 hour' where token_sha256=$1", [digest(tokenOf(link))])).rejects.toThrow();
    await expect(database.query("delete from ai_agent_media_grants where token_sha256=$1", [digest(tokenOf(link))])).rejects.toThrow();
    await expect(repository.saveGrant(digest(randomBytes(32)), { ...grant, expiresAt: new Date(Date.now() + 7200000).toISOString() })).rejects.toThrow();
    await revoke(); await expect(media.read(tokenOf(link), signal())).rejects.toMatchObject({ statusCode: 404 }); expect(read).not.toHaveBeenCalled();
  });
  it("serves a model card as the same authorized read, thumbnailed once per exact source bytes", async () => {
    // 2026-10-19: a 1.84 MB system model image kept its App card spinning.
    const { h, repository, source, approval, approve } = await setup(); await approve();
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), thumbnail = vi.fn(async () => jpeg);
    const media = createAgentMediaService(repository, h.object.storage, config, { thumbnail });
    for (let i = 0; i < 2; i++) {
      const card = await media.readModelCard(h.foreign, approval.id, signal());
      expect([card.bytes, card.contentType]).toEqual([jpeg, "image/jpeg"]);
    }
    expect(thumbnail).toHaveBeenCalledOnce();
    expect(digest(Buffer.from(thumbnail.mock.calls[0]![0] as Uint8Array))).toBe(source.sha256);
    // An unavailable thumbnailer still shows the card: the same authorized original.
    const fallback = createAgentMediaService(repository, h.object.storage, config, { thumbnail: async () => { throw Object.assign(Error("x"), { code: "AI_AGENT_MEDIA_THUMBNAIL_UNAVAILABLE" }); } });
    expect(digest(Buffer.from((await fallback.readModelCard(h.foreign, approval.id, signal())).bytes))).toBe(source.sha256);
    // A cached card never outlives the model's approval.
    await repository.revokeModel(approval.id);
    await expect(media.readModelCard(h.foreign, approval.id, signal())).rejects.toMatchObject({ statusCode: 404 });
  });
  it("rejects changed storage bytes and an aborted request", async () => {
    const { h, repository, media, source } = await setup(), link = await media.issuer.issue(source);
    const reader = { storageIdentity: h.object.storage.storageIdentity, read: vi.fn(async () => new Uint8Array(source.byteLength).fill(1)) };
    const changed = createAgentMediaService(repository, reader, config);
    await expect(changed.read(tokenOf(link), signal())).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_CONTENT_INVALID" });
    reader.read.mockClear(); const controller = new AbortController(); controller.abort();
    await expect(changed.read(tokenOf(link), controller.signal)).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STOPPED" }); expect(reader.read).not.toHaveBeenCalled();
  });
  it("serves the actual candidate routes with private headers, rejects extra parameters and keeps tokens out of logs", async () => {
    const { h, repository, media, source, approve, approval } = await setup(); await approve();
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const host = await startAgentAppHost({ environment: agentAppHostEnvironment(h.policies), logger, async openResources() {
      return { ...h.runtimeOptions(), issuer: media.issuer, models: media.models, media, preflight: media.preflight, async close() {} };
    } }); hosts.push(host);
    const base = `http://127.0.0.1:${host.address.port}`, link = await media.issuer.issue(source), parsed = new URL(link.url), token = tokenOf(link);
    const path = parsed.pathname + parsed.search, response = await fetch(base + path);
    expect(response.status).toBe(200); expect(digest(Buffer.from(await response.arrayBuffer()))).toBe(source.sha256);
    expect(response.headers.get("cache-control")).toBe("private, no-store"); expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect((await fetch(`${base}${path}&access_token=${token}`)).status).toBe(404);
    expect((await fetch(`${base}${path}&generation_id=${randomUUID()}`)).status).toBe(404);
    expect((await fetch(`${base}/api/ai/system-models`)).status).toBe(401);
    const catalog = await fetch(`${base}/api/ai/system-models`, { headers: { Authorization: `Bearer ${h.foreign}` } });
    const previewPath = `/api/ai/system-models/${approval.id}/content`;
    expect(catalog.status).toBe(200); const body = await catalog.json(); expect(body.models).toContainEqual({ id: approval.id, title: approval.title, contentPath: previewPath });
    expect((await fetch(base + previewPath)).status).toBe(401);
    const preview = await fetch(base + previewPath, { headers: { Authorization: `Bearer ${h.foreign}` } });
    expect(preview.status).toBe(200); expect(digest(Buffer.from(await preview.arrayBuffer()))).toBe(source.sha256);
    await repository.revokeModel(approval.id);
    expect((await fetch(base + previewPath, { headers: { Authorization: `Bearer ${h.foreign}` } })).status).toBe(404);
    expect(JSON.stringify(body)).not.toMatch(/source|objectKey|approval_ref|access_token/u);
    expect(JSON.stringify([logger.info.mock.calls, logger.warn.mock.calls, logger.error.mock.calls])).not.toContain(token);
  });
});
