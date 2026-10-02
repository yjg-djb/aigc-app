// @vitest-environment node
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createDesignerSessionService } from "../../server/candidates/designer-session-service.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { designerWorkspaceChecksum, installDesignerWorkspaceSchema } from "../../server/storage/postgres/designer-workspace-schema.ts";
import { createDesignerSessionRoutes } from "../../server/api/routes/designer-session-routes.ts";
import { sendError } from "../../server/api/http.mjs";
import { createPostgresTryOnSourceRepository } from "../../server/storage/postgres/display-try-on-repository.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createDesignerWorkspaceClient } from "../../apps/mobile/src/shared/ai/designerWorkspaceClient.ts";
const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app") throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("designer workspace persistence and account filters", () => {
  let database: Database, admin: Database, connectionString: string;
  const name = `workspace_${randomUUID().replaceAll("-", "")}`, cleanups: (() => Promise<void>)[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const connection = new URL(url!); connection.pathname = `/${name}`; connectionString = connection.toString(); database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, designerAppRuntimeMigrations);
  }, 60000);
  afterAll(async () => { for (const close of cleanups.reverse()) await close(); await database?.close(); if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); } });
  async function setup(generationFlowEnabled = false) {
    const h = await agentAppFixture(database); cleanups.push(h.close);
    const engine = { guideConfigured: true, guideProvider: "synthetic", guideModel: "draft-test", guide: vi.fn(async () => designerGuide()) };
    const allowance = { id: randomUUID(), maximumCalls: 20, dailyUserLimit: 10, expiresAt: new Date(Date.now() + 3600000).toISOString() };
    const make = () => createDesignerSessionService(database, h.policies.creative, { engine, allowance, generationEnabled: true, generationFlowEnabled });
    const service = make(), template = { id: "necklace", title: "水滴项链", productType: "首饰" };
    const create = () => service.create(h.userId, { idempotencyKey: randomUUID(), template, attributes: {} });
    const draft = (text = "换成银色", expectedRevision = 0) => ({ idempotencyKey: randomUUID(), text, expectedRevision, attributes: { tone: "银" } });
    return { h, service, make, create, draft, engine };
  }
  async function workspaceClient(t: Awaited<ReturnType<typeof setup>>) {
    const route = createDesignerSessionRoutes({ service: t.make(), authenticate: async req => {
      if (req.headers.authorization !== `Bearer ${t.h.userId}`) throw Object.assign(Error("sign in"), { statusCode: 401 });
      return { accountId: t.h.userId };
    } });
    const server = createServer((req, res) => { void route({ req, res, url: new URL(req.url!, "http://127.0.0.1") }).then(handled => {
      if (!handled) { res.statusCode = 404; res.end(); }
    }).catch(error => sendError(res, error)); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>(resolve => server.close(() => resolve())));
    const transport = createMobileApiClient({ configuration: { status: "configured", baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, timeoutMs: 5000 },
      metadata: { platform: "ios", version: "integration" }, sessionProvider: {
        readAccessSession: async () => ({ accessToken: t.h.userId, sessionBinding: t.h.userId }), recoverAccessSession: async () => null,
      } });
    return createDesignerWorkspaceClient(transport);
  }
  it("fails visibly before installation and installs additively/idempotently without changing the historical ledger", async () => {
    const t = await setup(), before = (await database.query("select * from app_schema_migrations order by id")).rows;
    await expect(t.service.drafts(t.h.userId, null)).rejects.toMatchObject({ code: "AI_DESIGNER_DRAFT_SCHEMA_REQUIRED" });
    const script = fileURLToPath(new URL("../../ops/designer-workspace/schema-operation.mjs", import.meta.url));
    const execute = (args: string[]) => promisify(execFile)(process.execPath, [script, ...args], {
      env: { ...process.env, DATABASE_URL: connectionString }, timeout: 10000,
    });
    const bound = ["--database-name", name, "--expected-checksum", designerWorkspaceChecksum];
    await expect(execute(["--database-name", "wrong_target", "--expected-checksum", designerWorkspaceChecksum])).rejects.toMatchObject({ code: 1 });
    await expect(execute(["--database-name", name, "--expected-checksum", "0".repeat(64)])).rejects.toMatchObject({ code: 1 });
    await expect(execute([...bound, "--operation", "install"])).rejects.toMatchObject({ code: 1 });
    expect(JSON.parse((await execute(bound)).stdout)).toMatchObject({ status: "schema-not-installed", paidCalls: 0, runtimeSwitched: false });
    expect((await database.query("select to_regnamespace('designer_workspace') is null absent")).rows[0]?.absent).toBe(true);
    expect(JSON.parse((await execute([...bound, "--operation", "install", "--apply"])).stdout)).toMatchObject({ status: "schema-installed-verified" });
    expect(JSON.parse((await execute(bound)).stdout)).toMatchObject({ status: "schema-verified", alreadyPresent: true });
    await installDesignerWorkspaceSchema(database);
    expect((await database.query("select * from app_schema_migrations order by id")).rows).toEqual(before);
  });
  it("preserves separate drafts across service restart, rejects foreign owners and concurrent stale writes, and replays lost receipts", async () => {
    const t = await setup(), first = await t.create(), second = await t.create(), command = t.draft();
    const saves = await Promise.all([t.service.saveDraft(t.h.userId, first.item.id, command), t.service.saveDraft(t.h.userId, first.item.id, command)]);
    expect(saves[0]).toEqual(saves[1]); expect(saves[0].item.revision).toBe(1);
    await t.service.saveDraft(t.h.userId, second.item.id, t.draft("玫瑰金"));
    const restarted = t.make(); expect((await restarted.drafts(t.h.userId, null)).items.map(item => item.sessionId).sort()).toEqual([first.item.id, second.item.id].sort());
    expect((await restarted.readDraft(t.h.userId, first.item.id)).item?.text).toBe("换成银色");
    expect((await restarted.drafts(t.h.foreign, null)).items).toEqual([]);
    await expect(restarted.readDraft(t.h.foreign, first.item.id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(restarted.saveDraft(t.h.foreign, first.item.id, t.draft())).rejects.toMatchObject({ statusCode: 404 });
    await expect(restarted.saveDraft(t.h.userId, first.item.id, t.draft("stale"))).rejects.toMatchObject({ code: "AI_DESIGNER_DRAFT_CONFLICT" });
    const competing = await Promise.allSettled([restarted.saveDraft(t.h.userId, first.item.id, t.draft("A", 1)), restarted.saveDraft(t.h.userId, first.item.id, t.draft("B", 1))]);
    expect(competing.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(t.engine.guide).not.toHaveBeenCalled(); expect(t.h.creative.createTask).not.toHaveBeenCalled();
  });
  it.each([" ", "\t\r\n", "\u3000\u00a0", "", "  保留山形图案\n只改颜色  "])("restores whitespace-bearing drafts through the mobile client without blocking other drafts: %j", async text => {
    const t = await setup(); await installDesignerWorkspaceSchema(database);
    const { item: session } = await t.create(), other = await t.create(), client = await workspaceClient(t);
    const command = { ...t.draft(text), attributes: { tone: "银色" } };
    // Seed via the real API service first: an accepted draft must remain readable even on a fresh client.
    const saved = await t.service.saveDraft(t.h.userId, session.id, command);
    await t.service.saveDraft(t.h.userId, other.item.id, t.draft("另一件未完成的作品"));
    const responses = await Promise.allSettled([client.saveDraft(session.id, command), client.readDraft(session.id), client.drafts()]);
    expect(responses.map(response => response.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
    expect(await client.readDraft(session.id)).toEqual(saved.item);
    const page = await client.drafts();
    expect(page.items.map(item => item.sessionId).sort()).toEqual([session.id, other.item.id].sort());
    expect(page.items.find(item => item.sessionId === session.id)?.summary).toBe(text);
    // Resume editing after recovery, while preserving optimistic concurrency against another device.
    const next = await client.saveDraft(session.id, { ...t.draft("恢复后继续创作", saved.item.revision), attributes: command.attributes });
    expect(next).toMatchObject({ text: "恢复后继续创作", revision: saved.item.revision + 1 });
    await expect(client.saveDraft(session.id, { ...t.draft("其他设备的旧输入", saved.item.revision), attributes: command.attributes })).rejects.toMatchObject({ code: "AI_DESIGNER_DRAFT_CONFLICT" });
    expect((await client.readDraft(session.id))?.text).toBe("恢复后继续创作");
    expect(t.engine.guide).not.toHaveBeenCalled(); expect(t.h.creative.createTask).not.toHaveBeenCalled();
  });
  it("resolves a pending send against the original turn before returning its composer text", async () => {
    const t = await setup(), { item: session } = await t.create(), turnId = randomUUID();
    await t.service.saveDraft(t.h.userId, session.id, { ...t.draft("改成银色"), pendingTurnId: turnId });
    expect((await t.service.readDraft(t.h.userId, session.id)).item).toMatchObject({ text: "改成银色", pendingTurnId: turnId });
    await t.service.turn(t.h.userId, session.id, { idempotencyKey: turnId, expectedVersion: 1, message: "改成银色", attributes: {} });
    expect((await t.service.readDraft(t.h.userId, session.id)).item).toMatchObject({ text: "", pendingTurnId: null });
    await t.service.saveDraft(t.h.userId, session.id, { ...t.draft("下一条未发送的内容", 1), pendingTurnId: turnId });
    expect((await t.service.readDraft(t.h.userId, session.id)).item).toMatchObject({ text: "下一条未发送的内容", pendingTurnId: null });
    expect(t.h.creative.createTask).not.toHaveBeenCalled();
  });
  it("removes only confirmed versions from drafts and retains a later unsubmitted edit", async () => {
    const t = await setup(), { item: session } = await t.create(), other = await t.create();
    await t.service.saveDraft(t.h.userId, session.id, { ...t.draft(""), attributes: {} }); await t.service.saveDraft(t.h.userId, other.item.id, t.draft());
    await t.service.turn(t.h.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: 1, message: "将项链改成银色", attributes: {} }); await t.service.runOnce();
    const key = randomUUID(); await t.service.generate(t.h.userId, session.id, { idempotencyKey: key, expectedVersion: 2, expectedPriceVersion: t.h.policies.creative.priceVersion }); await t.h.runtime().scheduler.runOnce();
    const task = await t.h.runtime().service.get(t.h.userId, key);
    const sources = createPostgresTryOnSourceRepository(database), client = await workspaceClient(t);
    expect((await client.drafts()).items.map(item => item.sessionId).sort()).toEqual([session.id, other.item.id].sort());
    expect((await sources.list(t.h.userId, "work")).items).toEqual([]);
    expect((await t.h.request(`/api/ai/private-results/${key}/content`)).status).toBe(200);
    const confirmed = await t.h.request(`/api/ai/agent-tasks/${key}/confirm`, { ...task.design!, idempotencyKey: key }); expect(confirmed.status).toBe(200);
    expect((await t.service.drafts(t.h.userId, null)).items.map(item => item.sessionId)).toEqual([other.item.id]);
    expect((await client.drafts()).items.map(item => item.sessionId)).toEqual([other.item.id]);
    expect((await sources.list(t.h.userId, "work")).items.map(item => item.id)).toEqual([key]);
    await t.service.saveDraft(t.h.userId, session.id, t.draft("新修改", 1));
    expect((await t.service.drafts(t.h.userId, null)).items).toHaveLength(2);
    expect((await client.drafts()).items).toHaveLength(2);
    expect((await sources.list(t.h.userId, "work")).items.map(item => item.id)).toEqual([key]);
  });
  it.each(["empty-flush", "cleared-text", "reverted-attributes"] as const)("keeps a confirmed work out of drafts after %s without losing real later edits", async kind => {
    const t = await setup(); await installDesignerWorkspaceSchema(database);
    const { item: session } = await t.create(), client = await workspaceClient(t);
    await client.saveDraft(session.id, { ...t.draft(""), attributes: {} });
    await t.service.turn(t.h.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: 1, message: "将项链改成银色", attributes: {} });
    await t.service.runOnce();
    const generationId = randomUUID();
    await t.service.generate(t.h.userId, session.id, { idempotencyKey: generationId, expectedVersion: 2, expectedPriceVersion: t.h.policies.creative.priceVersion });
    await t.h.runtime().scheduler.runOnce();
    const task = await t.h.runtime().service.get(t.h.userId, generationId);
    expect(task.state).toBe("completed");
    const confirm = () => t.h.request(`/api/ai/agent-tasks/${generationId}/confirm`, { ...task.design!, idempotencyKey: generationId });
    expect((await confirm()).status).toBe(200);
    expect((await client.drafts()).items).toEqual([]);
    const finished = await t.service.get(t.h.userId, session.id);
    const attributes = finished.attributes;
    let revision = 1;
    if (kind !== "empty-flush") {
      const unsent = kind === "cleared-text" ? { text: "再加一颗珍珠", attributes } : { text: "", attributes: { ...attributes, tone: "玫瑰金" } };
      const changed = await client.saveDraft(session.id, { ...t.draft(unsent.text, revision), attributes: unsent.attributes });
      revision = changed.revision;
      expect((await client.drafts()).items.map(item => item.sessionId)).toEqual([session.id]);
    }
    // A delayed empty save or undo restores exactly the already-confirmed state.
    await client.saveDraft(session.id, { ...t.draft("", revision), attributes });
    expect(await client.readDraft(session.id)).toMatchObject({ text: "", attributes });
    expect((await client.drafts()).items).toEqual([]);
    const replay = await confirm(); expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ replayed: true });
    expect((await database.query("select count(*)::int count from ai_confirmed_design_sources where generation_id=$1::uuid", [generationId])).rows[0]?.count).toBe(1);
    expect(t.h.creative.createTask).toHaveBeenCalledTimes(1);
    if (kind === "empty-flush") {
      // A new admitted turn must remain a draft, even before its session version advances.
      await t.service.turn(t.h.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: finished.version, message: "再加一颗珍珠", attributes });
      expect((await client.drafts()).items.map(item => item.sessionId)).toEqual([session.id]);
      await t.service.runOnce();
      expect((await client.drafts()).items.map(item => item.sessionId)).toEqual([session.id]);
      expect(t.h.creative.createTask).toHaveBeenCalledTimes(1);
    }
  });
  it.each([
    ["queued", false], ["running", false], ["failed", false], ["outcome_unknown", false],
    ["queued", true], ["running", true], ["failed", true], ["outcome_unknown", true],
  ] as const)("retains the newer %s turn when saving an older generation (already saved: %s)", async (state, alreadySaved) => {
    const t = await setup(); await installDesignerWorkspaceSchema(database);
    const { item: session } = await t.create(), client = await workspaceClient(t);
    await t.service.turn(t.h.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: 1, message: "将项链改成银色", attributes: {} });
    await t.service.runOnce();
    const generationId = randomUUID();
    await t.service.generate(t.h.userId, session.id, { idempotencyKey: generationId, expectedVersion: 2, expectedPriceVersion: t.h.policies.creative.priceVersion });
    await t.h.runtime().scheduler.runOnce();
    const task = await t.h.runtime().service.get(t.h.userId, generationId);
    expect(task.state).toBe("completed");
    const confirm = () => t.h.request(`/api/ai/agent-tasks/${generationId}/confirm`, { ...task.design!, idempotencyKey: randomUUID() });
    if (alreadySaved) expect((await confirm()).status).toBe(200);
    const turnId = randomUUID(), message = "再加一颗珍珠";
    await client.saveDraft(session.id, { ...t.draft(message), attributes: {}, pendingTurnId: turnId });
    await t.service.turn(t.h.userId, session.id, { idempotencyKey: turnId, expectedVersion: 2, message, attributes: {} });
    // A resolved send clears the composer, but its new conversation still belongs in drafts.
    expect(await client.readDraft(session.id)).toMatchObject({ text: "", pendingTurnId: null });
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; }), blocked = new Promise<void>(resolve => { release = resolve; });
    let worker: Promise<boolean> | undefined;
    if (state !== "queued") {
      t.engine.guide.mockImplementationOnce(async () => {
        entered(); await blocked;
        if (state === "failed") throw Object.assign(Error("synthetic invalid response"), { code: "AI_PROVIDER_INVALID_RESPONSE" });
        if (state === "outcome_unknown") throw Error("synthetic lost response");
        return designerGuide();
      });
      worker = t.service.runOnce(); await started;
      if (state !== "running") { release(); await worker; }
    }
    try {
      expect((await database.query("select state from ai_designer_turns where id=$1::uuid", [turnId])).rows[0]?.state).toBe(state);
      const creditBefore = await t.h.credit();
      expect((await confirm()).status).toBe(200);
      expect((await client.drafts()).items.map(item => item.sessionId)).toEqual([session.id]);
      expect((await client.drafts()).items[0]?.summary).toBe(message);
      const restarted = t.make();
      expect((await restarted.drafts(t.h.userId, null)).items.map(item => item.sessionId)).toEqual([session.id]);
      const restored = await restarted.get(t.h.userId, session.id);
      expect(restored.status).toBe(state);
      expect(restored.messages.at(-1)).toMatchObject({ id: turnId, role: "user", content: message });
      expect((await restarted.drafts(t.h.foreign, null)).items).toEqual([]);
      const sources = createPostgresTryOnSourceRepository(database);
      expect((await sources.list(t.h.userId, "work")).items.map(item => item.id)).toEqual([generationId]);
      expect(await t.h.credit()).toEqual(creditBefore);
      expect(t.h.creative.createTask).toHaveBeenCalledTimes(1);
      expect(t.h.display.createTask).not.toHaveBeenCalled();
    } finally { release(); if (worker) await worker; }
    if (state === "queued") await t.service.runOnce();
    expect((await client.drafts()).items.map(item => item.sessionId)).toEqual([session.id]);
    if (state === "queued" || state === "running") {
      // Only explicitly saving the newly generated version may remove the draft.
      const secondId = randomUUID();
      await t.service.generate(t.h.userId, session.id, { idempotencyKey: secondId, expectedVersion: 3, expectedPriceVersion: t.h.policies.creative.priceVersion });
      await t.h.runtime().scheduler.runOnce();
      const second = await t.h.runtime().service.get(t.h.userId, secondId);
      expect((await sourcesForUser()).items.map(item => item.id)).toEqual([generationId]);
      expect((await t.h.request(`/api/ai/agent-tasks/${secondId}/confirm`, { ...second.design!, idempotencyKey: secondId })).status).toBe(200);
      expect((await client.drafts()).items).toEqual([]);
      expect((await sourcesForUser()).items.map(item => item.id)).toEqual([secondId, generationId]);
    }
    function sourcesForUser() { return createPostgresTryOnSourceRepository(database).list(t.h.userId, "work"); }
  });
  it("keeps an automatically continued revision recoverable after saving the prior work", async () => {
    const t = await setup(true); await installDesignerWorkspaceSchema(database); await installDesignerGenerationSchema(database);
    const { item: session } = await t.create(), client = await workspaceClient(t), firstId = randomUUID(), secondId = randomUUID();
    const generation = { expectedPriceVersion: t.h.policies.creative.priceVersion };
    await t.service.turn(t.h.userId, session.id, { idempotencyKey: firstId, expectedVersion: 1, message: "将项链改成银色", attributes: {}, generation });
    await t.service.runOnce(); await t.h.runtime().scheduler.runOnce();
    const first = await t.h.runtime().service.get(t.h.userId, firstId);
    expect(first.state).toBe("completed");
    const message = "再加一颗珍珠";
    await client.saveDraft(session.id, { ...t.draft(message), attributes: {}, pendingTurnId: secondId });
    await t.service.turn(t.h.userId, session.id, { idempotencyKey: secondId, expectedVersion: 2, message, attributes: {}, generation });
    const confirm = (id: string, design: typeof first.design) => t.h.request(`/api/ai/agent-tasks/${id}/confirm`, { ...design!, idempotencyKey: randomUUID() });
    expect((await confirm(firstId, first.design)).status).toBe(200);
    expect((await client.drafts()).items.map(item => item.sessionId)).toEqual([session.id]);
    const restarted = t.make(); t.h.restart();
    expect(await restarted.get(t.h.userId, session.id)).toMatchObject({ status: "queued", generationIntent: { id: secondId, state: "pending" } });
    await restarted.runOnce(); await t.h.runtime().scheduler.runOnce();
    expect(await restarted.get(t.h.userId, session.id)).toMatchObject({ version: 3, generationIntent: { id: secondId, state: "admitted", taskId: secondId } });
    const second = await t.h.runtime().service.get(t.h.userId, secondId), sources = createPostgresTryOnSourceRepository(database);
    expect(second.state).toBe("completed");
    expect((await confirm(firstId, first.design)).status).toBe(200);
    expect((await client.drafts()).items.map(item => item.sessionId)).toEqual([session.id]);
    expect((await sources.list(t.h.userId, "work")).items.map(item => item.id)).toEqual([firstId]);
    expect((await t.h.request(`/api/ai/agent-tasks/${secondId}/confirmation`)).status).toBe(404);
    expect((await confirm(secondId, second.design)).status).toBe(200);
    expect((await client.drafts()).items).toEqual([]);
    expect((await sources.list(t.h.userId, "work")).items.map(item => item.id)).toEqual([secondId, firstId]);
    expect((await t.h.request(`/api/ai/agent-tasks/${secondId}/confirmation`)).status).toBe(200);
    await restarted.runOnce(); await t.h.runtime().scheduler.runOnce();
    expect(t.engine.guide).toHaveBeenCalledTimes(2); expect(t.h.creative.createTask).toHaveBeenCalledTimes(2);
    expect(t.h.display.createTask).not.toHaveBeenCalled();
    expect(await t.h.credit()).toMatchObject({ reserved_credits: 0, lifetime_charged_credits: 2 });
  });
  it.each(["admitted", "padded", "new-text", "new-attributes", "unresolved-empty", "foreign-turn", "other-session", "no-marker"] as const)("reconciles pending sends consistently after confirmation: %s", async kind => {
    const t = await setup(); await installDesignerWorkspaceSchema(database);
    const { item: session } = await t.create(), client = await workspaceClient(t), turnId = randomUUID(), generationId = randomUUID();
    const message = "改成银色";
    await t.service.turn(t.h.userId, session.id, { idempotencyKey: turnId, expectedVersion: 1, message, attributes: {} });
    await t.service.runOnce();
    await t.service.generate(t.h.userId, session.id, { idempotencyKey: generationId, expectedVersion: 2, expectedPriceVersion: t.h.policies.creative.priceVersion });
    await t.h.runtime().scheduler.runOnce();
    const task = await t.h.runtime().service.get(t.h.userId, generationId);
    expect(task.state).toBe("completed");
    const confirm = () => t.h.request(`/api/ai/agent-tasks/${generationId}/confirm`, { ...task.design!, idempotencyKey: generationId });
    expect((await confirm()).status).toBe(200);
    let pendingTurnId: string | null = kind === "no-marker" ? null : turnId;
    if (["unresolved-empty", "foreign-turn", "other-session"].includes(kind)) {
      pendingTurnId = randomUUID();
      if (kind !== "unresolved-empty") {
        const owner = kind === "foreign-turn" ? t.h.foreign : t.h.userId;
        const other = await t.service.create(owner, { idempotencyKey: randomUUID(), template: { id: session.template.id, title: session.template.title, productType: session.template.productType }, attributes: {} });
        await t.service.turn(owner, other.item.id, { idempotencyKey: pendingTurnId, expectedVersion: 1, message, attributes: {} });
      }
    }
    const unresolved = ["unresolved-empty", "foreign-turn", "other-session"].includes(kind);
    const text = unresolved ? "" : kind === "new-text" ? "加一颗珍珠" : kind === "padded" ? `\t\r\n\u00a0\u1680\u2000\u2028\u2029\u202f\u205f\u3000\ufeff${message}\t\u3000` : message;
    const attributes: Record<string, string> = kind === "new-attributes" ? { tone: "玫瑰金" } : {};
    const command = { ...t.draft(text), attributes, pendingTurnId };
    const receipt = await client.saveDraft(session.id, command);
    const persisted = (await database.query("select * from designer_workspace.drafts where session_id=$1::uuid", [session.id])).rows;
    const recovered = await client.readDraft(session.id);
    expect(recovered).toMatchObject({ text: unresolved || kind === "new-text" || kind === "no-marker" ? text : "", attributes,
      pendingTurnId: unresolved ? pendingTurnId : null, revision: receipt.revision });
    const expectedDraft = kind !== "admitted" && kind !== "padded";
    expect((await client.drafts()).items.some(item => item.sessionId === session.id)).toBe(expectedDraft);
    // Read reconciliation must not rewrite a saved idempotency receipt or another device's edits.
    expect((await database.query("select * from designer_workspace.drafts where session_id=$1::uuid", [session.id])).rows).toEqual(persisted);
    expect(await client.saveDraft(session.id, command)).toEqual(receipt);
    expect((await confirm()).status).toBe(200);
    expect((await database.query("select count(*)::int count from ai_confirmed_design_sources where generation_id=$1::uuid", [generationId])).rows[0]?.count).toBe(1);
    expect(t.engine.guide).toHaveBeenCalledTimes(1); expect(t.h.creative.createTask).toHaveBeenCalledTimes(1);
  });
  it("filters live templates by store-owner follow, product favorite and literal search; expires credits honestly", async () => {
    const t = await setup(), store = randomUUID(), product = randomUUID(), category = randomUUID();
    await database.query("insert into product_categories(id,name,slug) values($1::uuid,'首饰',$2)", [category, category]);
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'微光首饰',$3,'merchant','active',clock_timestamp()+interval '1 day')", [store, t.h.foreign, store]);
    await database.query("insert into products(id,store_id,category_id,name,category,base_price,status,customizable,cover_url) values($1::uuid,$2::uuid,$3::uuid,'水滴银项链','首饰',10,'active',true,'https://synthetic.invalid/necklace.png')", [product, store, category]);
    const query = (mode: string, q = "") => new URLSearchParams({ mode, q });
    expect((await t.service.templates(null, query("recommended", "水滴"))).items.map(item => item.id)).toContain(product);
    expect((await t.service.templates(t.h.userId, query("saved"))).items).toEqual([]);
    await database.query("insert into product_favorites(user_id,product_id) values($1::uuid,$2::uuid)", [t.h.userId, product]);
    await database.query("insert into content_follows(follower_id,creator_id) values($1::uuid,$2::uuid)", [t.h.userId, t.h.foreign]);
    expect((await t.service.templates(t.h.userId, query("saved"))).items.map(item => item.id)).toEqual([product]);
    expect((await t.service.templates(t.h.userId, query("following", "微光"))).items.map(item => item.id)).toEqual([product]);
    expect((await t.service.templates(t.h.foreign, query("saved"))).items).toEqual([]);
    expect((await t.service.templates(null, query("recommended", "%"))).items).toEqual([]);
    await expect(t.service.templates(null, query("saved"))).rejects.toMatchObject({ statusCode: 401 });
    await database.query("update products set status='inactive' where id=$1::uuid", [product]);
    expect((await t.service.templates(t.h.userId, query("saved"))).items).toEqual([]);
    expect(await t.service.credits(t.h.userId)).toEqual({ availableCredits: null });
    await database.query("insert into ai_credit_accounts(user_id,available_credits) values($1::uuid,42)", [t.h.userId]);
    expect((await t.service.credits(t.h.userId)).availableCredits).toBe(42);
    await database.query("update ai_credit_accounts set available_credits=0 where user_id=$1::uuid", [t.h.userId]);
    expect((await t.service.credits(t.h.userId)).availableCredits).toBe(0);
    await database.query("update ai_credit_accounts set cycle_ends_at=clock_timestamp()-interval '1 second' where user_id=$1::uuid", [t.h.userId]);
    expect(await t.service.credits(t.h.userId)).toEqual({ availableCredits: null });
  });
  it("paginates drafts and templates without losing entries that share timestamp precision", async () => {
    const t = await setup(), ids: string[] = [];
    for (let n = 0; n < 23; n++) {
      const { item } = await t.create(); ids.push(item.id);
      await t.service.saveDraft(t.h.userId, item.id, t.draft(`草稿 ${n}`));
    }
    await database.query("update ai_designer_sessions set updated_at='2026-09-30T10:00:00.123451Z' where user_id=$1::uuid", [t.h.userId]);
    await database.query("update designer_workspace.drafts set updated_at='2026-09-30T10:00:00.123450Z' where user_id=$1::uuid", [t.h.userId]);
    const first = await t.service.drafts(t.h.userId, null), next = await t.service.drafts(t.h.userId, first.nextCursor);
    expect(first.items).toHaveLength(20); expect(next.items).toHaveLength(3); expect(next.nextCursor).toBeNull();
    expect([...first.items, ...next.items].map(item => item.sessionId).sort()).toEqual(ids.sort());
    const store = randomUUID(), category = randomUUID(), products = Array.from({ length: 23 }, () => randomUUID());
    await database.query("insert into product_categories(id,name,slug) values($1::uuid,'首饰',$2)", [category, category]);
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'分页店铺',$3,'merchant','active',clock_timestamp()+interval '1 day')", [store, t.h.foreign, store]);
    for (const product of products) {
      await database.query("insert into products(id,store_id,category_id,name,category,base_price,status,customizable,cover_url,created_at) values($1::uuid,$2::uuid,$3::uuid,'分页项链','首饰',10,'active',true,'https://synthetic.invalid/necklace.png','2026-09-30T10:00:00.123451Z')", [product, store, category]);
      await database.query("insert into product_favorites(user_id,product_id) values($1::uuid,$2::uuid)", [t.h.userId, product]);
    }
    const page1 = await t.service.templates(t.h.userId, new URLSearchParams({ mode: "saved" }));
    const page2 = await t.service.templates(t.h.userId, new URLSearchParams({ mode: "saved", after: page1.nextCursor! }));
    expect(page1.items).toHaveLength(20); expect(page2.items).toHaveLength(3); expect(page2.nextCursor).toBeNull();
    expect([...page1.items, ...page2.items].map(item => item.id).sort()).toEqual(products.sort());
    await expect(t.service.drafts(t.h.userId, "not_a_cursor")).rejects.toMatchObject({ statusCode: 400 });
  });
  it("routes public recommendations anonymously while draft and personal tabs require authentication with no-store", async () => {
    const t = await setup(), route = createDesignerSessionRoutes({ service: t.service, authenticate: async req => {
      if (req.headers.authorization !== `Bearer ${t.h.userId}`) throw Object.assign(Error("sign in"), { statusCode: 401 }); return { accountId: t.h.userId };
    } });
    const server = createServer((req, res) => { void route({ req, res, url: new URL(req.url!, "http://127.0.0.1") }).then(handled => { if (!handled) { res.statusCode = 404; res.end(); } }).catch(error => sendError(res, error)); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); cleanups.push(() => new Promise<void>(resolve => server.close(() => resolve())));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/designer/sessions`;
    expect((await fetch(`${base}/templates?mode=recommended`)).status).toBe(200);
    for (const path of ["drafts", "credits", "templates?mode=saved", "templates?mode=following"]) expect((await fetch(`${base}/${path}`)).status).toBe(401);
    const read = await fetch(`${base}/drafts`, { headers: { Authorization: `Bearer ${t.h.userId}` } }); expect(read.status).toBe(200); expect(read.headers.get("cache-control")).toContain("no-store");
  });
});
