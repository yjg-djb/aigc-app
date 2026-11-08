// @vitest-environment node
import { captureAgentAppCommand } from "../../server/context/agent-app-task.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { installDesignerWorkspaceSchema } from "../../server/storage/postgres/designer-workspace-schema.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { createDesignerSessionService } from "../../server/candidates/designer-session-service.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app") throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
const ref = (id: string) => createHash("md5").update(id).digest("hex").slice(0, 12);
type Report = { transactionReadOnly: string; counts: Record<string, number>; recentTasks: Record<string, unknown>[]; recentSessions: Record<string, unknown>[] };

describe.skipIf(!url).sequential("fixed flow evidence query against real isolated PostgreSQL", () => {
  let db: Database, admin: Database, sql: string;
  const name = "flow_" + randomUUID().replaceAll("-", "");
  const fixtures: Awaited<ReturnType<typeof agentAppFixture>>[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query("create database " + name);
    const connection = new URL(url!); connection.pathname = "/" + name;
    db = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(db, tryOnAppRuntimeMigrations);
    await installDesignerGenerationSchema(db); await installDesignerWorkspaceSchema(db);
    sql = await readFile(new URL("../../ops/designer-workspace/flow-records.sql", import.meta.url), "utf8");
  }, 60000);
  afterAll(async () => {
    for (const h of fixtures) await h.close();
    await db?.close();
    if (admin) { await admin.query("drop database if exists " + name); await admin.close(); }
  });
  async function report() {
    return db.run(async tx => {
      await tx.query("set transaction isolation level repeatable read read only");
      await tx.query("set local statement_timeout='8s'; set local lock_timeout='2s'; set local search_path=pg_catalog,public; set local timezone='UTC'");
      return (await tx.query<{ report: Report }>(sql)).rows[0]!.report;
    });
  }
  async function setup() { const h = await agentAppFixture(db); fixtures.push(h); return h; }
  async function creative(h: Awaited<ReturnType<typeof setup>>) {
    const input = h.createInput(); await h.runtime().service.create(h.userId, "creative", input);
    await h.runtime().scheduler.runOnce();
    return h.runtime().service.get(h.userId, input.idempotencyKey);
  }
  it("reports empty data as empty evidence, not a successful user flow", async () => {
    expect(await report()).toMatchObject({ transactionReadOnly: "on", recentTasks: [], recentSessions: [],
      counts: { sessions: 0, confirmedDistinctWorks: 0, storedDraftRows: 0 } });
  });
  it("database rejects a write inside the same read-only transaction", async () => {
    await expect(db.run(async tx => {
      await tx.query("set transaction read only");
      await tx.query("update designer_workspace.drafts set revision=revision");
    })).rejects.toMatchObject({ code: "25006" });
  });
  it("distinguishes generated, explicitly saved, correct display source and later source revocation", async () => {
    const h = await setup(), first = await creative(h), second = await creative(h);
    expect(first.state).toBe("completed"); expect(second.state).toBe("completed");
    const before = await report();
    expect(before.recentTasks.find(row => row.ref === ref(second.id))).toMatchObject({ explicitlyConfirmed: false, sourceImageUsableNow: true });
    const confirmation = await h.runtime().service.confirm(h.userId, second.id, { ...second.design!, idempotencyKey: randomUUID() });
    await h.runtime().service.confirm(h.userId, second.id, { ...second.design!, idempotencyKey: randomUUID() });
    expect((await report()).counts.confirmedDistinctWorks).toBe(before.counts.confirmedDistinctWorks! + 1);
    const input = { idempotencyKey: randomUUID(), expectedPriceVersion: h.policies.display.priceVersion,
      input: { projectId: h.projectId, modelId: randomUUID(), selection: { confirmationId: confirmation.confirmationId,
        sourceTaskId: second.design!.taskId, sourceTaskVersion: second.design!.taskVersion,
        identityFingerprintSha256: second.design!.identitySha256, outputs: ["model_display", "scene"], scene: "SECRET_SCENE_DO_NOT_PRINT" } } };
    await h.runtime().service.create(h.userId, "display", input);
    expect((await report()).recentTasks.find(row => row.ref === ref(input.idempotencyKey))).toMatchObject({
      status: "queued", firstStartDelaySeconds: null, startToTerminalSeconds: null,
      selectedSource: { ref: ref(second.id), confirmationFound: true, taskMatches: true, versionMatches: true, identityMatches: true, dispatchBriefMatches: null } });
    await h.runtime().scheduler.runOnce();
    const after = await report(), task = after.recentTasks.find(row => row.ref === ref(input.idempotencyKey));
    expect(task).toMatchObject({ status: "completed", publicationState: "published", publishedAssets: 2, unexpiredPublishedAssets: 2,
      firstStartDelaySeconds: expect.any(Number), startToTerminalSeconds: expect.any(Number),
      selectedSource: { ref: ref(second.id), dispatchBriefMatches: true, sourceUsableNow: true } });
    const encoded = JSON.stringify(after);
    for (const secret of [h.userId, h.projectId, second.id, first.id, "SECRET_SCENE_DO_NOT_PRINT", "https://", "objectKey", "design_brief"]) expect(encoded).not.toContain(secret);
    await createPostgresPrivateResultRepository(db).revoke(h.userId, second.id);
    const revoked = await report();
    expect(revoked.recentTasks.find(row => row.ref === ref(second.id))).toMatchObject({ explicitlyConfirmed: true, sourceImageUsableNow: false });
    expect(revoked.recentTasks.find(row => row.ref === ref(input.idempotencyKey))).toMatchObject({
      status: "completed", selectedSource: { sourceUsableNow: false, versionMatches: true } });
  });
  it("reports unadmitted draft text and a pending turn without leaking composer text", async () => {
    const h = await setup(), engine = { guideConfigured: true, guideProvider: "synthetic", guideModel: "readonly-test", guide: vi.fn(async () => designerGuide()) };
    const service = createDesignerSessionService(db, h.policies.creative, {
      engine, allowance: { id: randomUUID(), maximumCalls: 10, dailyUserLimit: 10, expiresAt: new Date(Date.now() + 3600000).toISOString() },
      generationEnabled: true, generationFlowEnabled: true });
    const { item: session } = await service.create(h.userId, { idempotencyKey: randomUUID(), template: { id: "necklace", title: "SECRET_TITLE", productType: "首饰" }, attributes: {} });
    const id = randomUUID();
    await service.saveDraft(h.userId, session.id, { idempotencyKey: randomUUID(), text: "SECRET_DRAFT", attributes: {}, expectedRevision: 0, pendingTurnId: id });
    const stored = await report();
    expect(stored.recentSessions.find(row => row.ref === ref(session.id))).toMatchObject({
      version: 1, storedDraftRow: true, hasNonblankText: true, pendingMarkerPresent: true, pendingMarkerAdmitted: false, latestTurn: null });
    await service.turn(h.userId, session.id, { idempotencyKey: id, expectedVersion: 1, message: "SECRET_DRAFT", attributes: {},
      generation: { expectedPriceVersion: h.policies.creative.priceVersion } });
    const admitted = await report();
    expect(admitted.recentSessions.find(row => row.ref === ref(session.id))).toMatchObject({
      pendingMarkerAdmitted: true, latestTurn: { ref: ref(id), state: "queued", expectedVersion: 1, startToTerminalSeconds: null } });
    expect(JSON.stringify(admitted)).not.toMatch(/SECRET_DRAFT|SECRET_TITLE/u);
    expect(engine.guide).not.toHaveBeenCalled(); expect(h.creative.createTask).not.toHaveBeenCalled();
  });
  it("reports pinned work snapshots for queued try-on without dispatching a model", async () => {
    const h = await setup(), original = h.creative.createTask.getMockImplementation()!;
    h.creative.createTask.mockImplementation(async (user, input) => {
      const task = await original(user, input);
      const result = task.result as { creative_agent: { design_brief: Record<string, unknown> } };
      result.creative_agent.design_brief.product_type = "shirt"; return task;
    });
    const work = await creative(h);
    await h.runtime().service.confirm(h.userId, work.id, { ...work.design!, idempotencyKey: randomUUID() });
    const id = randomUUID(), intent = { projectId: h.projectId, mode: "try_on", modelId: randomUUID(),
      scene: "SECRET_TRY_ON", items: [{ source: "work", id: work.id, slot: "top" }] };
    const command = captureAgentAppCommand("display", { idempotencyKey: id, expectedPriceVersion: h.policies.display.priceVersion, input: intent });
    await createPostgresAgentAppTaskRepository(db).admit(h.userId, command, h.policies.display);
    const data = await report();
    expect(data.recentTasks.find(row => row.ref === ref(id))).toMatchObject({
      status: "queued", displayMode: "try_on", selectedSource: null,
      tryOnItems: [{ position: 0, source: "work", ref: ref(work.id), slot: "top",
        workConfirmed: true, workImageMatchesSnapshot: true, workSourceUsableNow: true }] });
    expect(JSON.stringify(data)).not.toContain("SECRET_TRY_ON");
    expect(h.display.createTask).not.toHaveBeenCalled();
  });

});
