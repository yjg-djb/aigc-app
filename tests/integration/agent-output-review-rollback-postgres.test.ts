// @vitest-environment node
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createAgentAppRuntime } from "../../server/candidates/agent-app-runtime.ts";
import { installOutputReviewSchema, verifyOutputReviewSchema } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { createPostgresOutputReviewRepository } from "../../server/storage/postgres/agent-output-review-repository.ts";
import { createPostgresSafetyReviewJournal } from "../../server/storage/postgres/agent-safety-review-repository.ts";
import { createAgentSafetyReviewService } from "../../server/orchestration/agent-safety-review-service.ts";
import { safetyHash, type SafetyDecision } from "../../server/context/agent-safety-review.ts";
import type { OutputReviewMetadata, OutputReviewDecision } from "../../server/context/agent-output-review.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app")
  throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
const OLD = "e382c2f7df88f05ac2df09741f7b5e6f9d98eccb";
const repo = fileURLToPath(new URL("../../", import.meta.url));
const upstreamSql = "ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql";
type Kind = "creative" | "display";
type Harness = Awaited<ReturnType<typeof agentAppFixture>>;
type OldRuntime = typeof import("../../server/candidates/agent-app-runtime.ts");
type OldTasks = typeof import("../../server/storage/postgres/agent-app-task-repository.ts");
type OldFailures = typeof import("../../server/storage/postgres/agent-app-failure-repository.ts");
type OldGate = typeof import("../../server/storage/postgres/runtime-schema-gate.ts");
type OldMigrations = typeof import("../../server/candidates/designer-order-intents-migrations.ts");
type OldGeneration = typeof import("../../server/storage/postgres/designer-generation-schema.ts");
type OldWorkspace = typeof import("../../server/storage/postgres/designer-workspace-schema.ts");
type OldSavedWork = typeof import("../../server/storage/postgres/saved-work-retention-schema.ts");

/** Real historical module graph: no checkout/reset, replacement of the worktree,
 * patched guards, network supplier, or test pretending current code is old. */
describe.skipIf(!url).sequential("e382 runtime rollback retains new output-review settlement", () => {
  let db: Database, admin: Database, snapshot = "";
  let oldRuntime: OldRuntime, oldTasks: OldTasks, oldFailures: OldFailures, oldGate: OldGate;
  let oldMigrations: OldMigrations, oldGeneration: OldGeneration, oldWorkspace: OldWorkspace, oldSavedWork: OldSavedWork;
  const name = "review_rollback_" + randomUUID().replaceAll("-", ""), fixtures: Harness[] = [];
  let baseline: readonly object[];
  beforeAll(async () => {
    const git = (args: string[]) => execFileSync("git", args, { cwd: repo, maxBuffer: 20 * 1024 * 1024 });
    expect(git(["rev-parse", "--verify", OLD + "^{commit}"]).toString().trim()).toBe(OLD);
    const paths = ["server", upstreamSql, "package.json"];
    for (const entry of git(["ls-tree", "-r", OLD, "--", ...paths]).toString().trim().split("\n")) {
      const match = /^100644 blob [a-f0-9]{40}\t(.+)$/u.exec(entry);
      if (!match || !(match[1]!.startsWith("server/") || paths.slice(1).includes(match[1]!))
        || match[1]!.split("/").some(part => part === "..") || isAbsolute(match[1]!)) throw Error("OLD_FIXTURE_PATH_INVALID");
    }
    await mkdir(join(repo, ".tmp"), { recursive: true });
    snapshot = await mkdtemp(join(repo, ".tmp", "output-review-rollback-"));
    const archive = join(snapshot, "source.tar");
    git(["archive", "--format=tar", "--output=" + archive, OLD, "--", ...paths]);
    // Relative to the snapshot: GNU tar reads "C:\..." as a remote host on Windows; both GNU and bsdtar accept this form.
    execFileSync("tar", ["-xf", "source.tar"], { cwd: snapshot, timeout: 20000 });
    const load = (path: string) => import(/* @vite-ignore */ pathToFileURL(join(snapshot, path)).href);
    [oldRuntime, oldTasks, oldFailures, oldGate, oldMigrations, oldGeneration, oldWorkspace, oldSavedWork] = await Promise.all([
      load("server/candidates/agent-app-runtime.ts"), load("server/storage/postgres/agent-app-task-repository.ts"),
      load("server/storage/postgres/agent-app-failure-repository.ts"), load("server/storage/postgres/runtime-schema-gate.ts"),
      load("server/candidates/designer-order-intents-migrations.ts"), load("server/storage/postgres/designer-generation-schema.ts"),
      load("server/storage/postgres/designer-workspace-schema.ts"), load("server/storage/postgres/saved-work-retention-schema.ts"),
    ]);
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query("create database " + name);
    const connection = new URL(url!); connection.pathname = "/" + name;
    db = createPostgresDatabase({ connectionString: connection.toString() });
    await db.query(await readFile(join(snapshot, upstreamSql), "utf8"));
    const migrations = await load("server/storage/postgres/migrations.ts") as typeof import("../../server/storage/postgres/migrations.ts");
    await migrations.applyPostgresMigrations(db, oldMigrations.designerOrderIntentsMigrations);
    await oldGeneration.installDesignerGenerationSchema(db);
    await oldWorkspace.installDesignerWorkspaceSchema(db);
    await oldSavedWork.installSavedWorkRetentionSchema(db);
    baseline = (await db.query("select id,checksum from app_schema_migrations order by id")).rows;
    await installOutputReviewSchema(db);
  }, 90000);
  afterAll(async () => {
    for (const h of fixtures) await h.close();
    await db?.close();
    if (admin) { await admin.query("drop database if exists " + name); await admin.close(); }
    if (snapshot) {
      const root = await realpath(join(repo, ".tmp")), target = await realpath(snapshot), child = relative(root, target);
      if (!child || child === ".." || child.startsWith(".." + sep) || isAbsolute(child)) throw Error("OLD_FIXTURE_CLEANUP_PATH_INVALID");
      await rm(target, { recursive: true, force: true });
    }
  });
  async function oldSchemaReady() {
    await db.run(async tx => {
      await tx.query("set transaction read only");
      expect(await oldGate.readPostgresSchemaGate(tx, oldMigrations.designerOrderIntentsMigrations, "0138_designer_order_intents"))
        .toEqual({ compatible: true, status: "ready", databaseSchemaVersion: "0138_designer_order_intents" });
      await oldGeneration.verifyDesignerGenerationSchema(tx); await oldWorkspace.verifyDesignerWorkspaceSchema(tx);
      await oldSavedWork.verifySavedWorkRetentionSchema(tx);
      expect(await oldSavedWork.savedWorkReadTable(tx)).toBe("saved_work.private_results");
      expect((await tx.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(baseline);
    });
    await verifyOutputReviewSchema(db);
  }
  it("the exact old 0138 ledger and all three additive verifiers accept retained output_review", async () => {
    expect(oldGeneration.designerGenerationChecksum).toBe("cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd");
    expect(oldWorkspace.designerWorkspaceChecksum).toBe("1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3");
    expect(oldSavedWork.savedWorkRetentionChecksum).toBe("56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57");
    await oldSchemaReady(); await installOutputReviewSchema(db); await oldSchemaReady();
  });
  async function setup() {
    const h = await agentAppFixture(db, 300, "release_undelivered_v1"); fixtures.push(h);
    const control = { decision: "allow" as SafetyDecision["decision"] }, policyVersion = "synthetic-rollback-review-v1";
    const supplier = vi.fn(async (_id: string, bytes: Uint8Array): Promise<SafetyDecision> => ({
      decision: control.decision, sha256: safetyHash(bytes), reviewId: randomUUID(), policyVersion,
    }));
    const provider = { scopeHash: safetyHash(h.userId), policyVersion, review: supplier }, journal = createPostgresSafetyReviewJournal(db);
    const pixels = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=", "base64");
    const probe = await createAgentSafetyReviewService(journal, provider, { maxCalls: 100, acceptanceId: randomUUID() })
      .probe(randomUUID(), pixels, "image/png", new AbortController().signal);
    const review = createAgentSafetyReviewService(journal, provider, { maxCalls: 100, acceptanceId: probe.dataId });
    const receipts = new Map<string, { metadata: OutputReviewMetadata; decision: OutputReviewDecision }>();
    h.review.review.mockImplementation(async (metadata, bytes, signal) => {
      const decision = await review.review(metadata, bytes, signal); receipts.set(metadata.generationId, { metadata, decision }); return decision;
    });
    const before = oldRuntime.createAgentAppRuntime(h.runtimeOptions());
    const after = createAgentAppRuntime({ ...h.runtimeOptions(), outputReviewResolutionEnabled: true });
    return { h, control, supplier, receipts, before, after };
  }
  async function create(t: Awaited<ReturnType<typeof setup>>, kind: Kind) {
    const input = t.h.createInput(); await t.before.service.create(t.h.userId, "creative", input);
    if (kind === "creative") return { id: input.idempotencyKey, body: input };
    await t.before.scheduler.runOnce();
    const source = await t.before.service.get(t.h.userId, input.idempotencyKey);
    const saved = await t.before.service.confirm(t.h.userId, source.id, { ...source.design!, idempotencyKey: randomUUID() });
    const body = { idempotencyKey: randomUUID(), expectedPriceVersion: t.h.policies.display.priceVersion,
      input: { projectId: t.h.projectId, modelId: randomUUID(), selection: { confirmationId: saved.confirmationId, sourceTaskId: source.design!.taskId,
        sourceTaskVersion: source.design!.taskVersion, identityFingerprintSha256: source.design!.identitySha256,
        outputs: ["model_display", "scene"], scene: "snow" } } };
    await t.before.service.create(t.h.userId, "display", body); return { id: body.idempotencyKey, body };
  }
  async function ledger(h: Harness, id: string) {
    return { balance: await h.credit(), rows: (await db.query(
      "select j.status,j.retryable,j.attempt_count,r.status reservation,r.final_status,c.status cost," +
      "(select count(*)::int from ai_agent_app_failures f where f.generation_id=j.id) failures," +
      "(select count(*)::int from ai_credit_reservations x where x.generation_id=j.id) reservations," +
      "(select count(*)::int from ai_generation_cost_events x where x.generation_id=j.id) cost_events," +
      "(select count(*)::int from ai_private_results x where x.generation_id=j.id) results," +
      "(select count(*)::int from ai_private_publications x where x.generation_id=j.id) publications," +
      "(select reason from ai_agent_app_failures f where f.generation_id=j.id) failure_reason " +
      "from ai_generation_jobs j join ai_credit_reservations r on r.generation_id=j.id " +
      "join ai_generation_cost_events c on c.generation_id=j.id where j.id=$1::uuid", [id])).rows };
  }
  it.each([
    ["creative", "new-runtime"], ["display", "new-runtime"], ["creative", "operator-recovery"], ["display", "operator-recovery"],
  ] as const)("old %s reader and workers keep %s settlement final without new dispatch or credit release", async (kind, mode) => {
    const t = await setup(), request = await create(t, kind), reserved = await t.h.credit();
    t.control.decision = "review";
    if (mode === "new-runtime") await t.after.scheduler.runOnce();
    else {
      // Reproduce the actual old code's held review, then settle its exact durable receipt.
      await expect(t.before.scheduler.runOnce()).rejects.toThrow();
      expect((await t.before.service.get(t.h.userId, request.id)).billing.state).toBe("reserved");
      const command = { ...t.receipts.get(request.id)!, taskVersion: 3, idempotencyKey: randomUUID(), authorizationRef: "synthetic rollback recovery" };
      expect((await createPostgresOutputReviewRepository(db).recover(command)).replayed).toBe(false);
      expect((await createPostgresOutputReviewRepository(db).recover(command)).replayed).toBe(true);
    }
    const completed = await ledger(t.h, request.id);
    expect(completed.rows).toEqual([{ status: "failed", retryable: false, attempt_count: 1, reservation: "released", final_status: "failed",
      cost: "failed", failures: 1, reservations: 1, cost_events: 1, results: 0, publications: 0, failure_reason: "review_unavailable" }]);
    expect(completed.balance).toMatchObject({ reserved_credits: 0, available_credits: Number(reserved!.available_credits) + t.h.policies[kind].credits,
      lifetime_charged_credits: reserved!.lifetime_charged_credits });
    const old = oldRuntime.createAgentAppRuntime(t.h.runtimeOptions()), repository = oldTasks.createPostgresAgentAppTaskRepository(db);
    const view = { id: request.id, state: "failed", reason: kind === "creative" ? "AI_AGENT_CONTENT_REVIEW_REQUIRED" : "AI_DISPLAY_CONTENT_REVIEW_REQUIRED",
      canCancel: false, assets: [], billing: { state: "released" } };
    expect(await old.service.get(t.h.userId, request.id)).toMatchObject(view);
    expect((await old.service.list(t.h.userId, t.h.projectId)).items.find(item => item.id === request.id)).toMatchObject(view);
    expect((await old.service.history(t.h.userId, { projectId: t.h.projectId })).items.find(item => item.id === request.id)).toMatchObject(view);
    expect((await repository.observe(t.h.userId, request.id))?.item).toMatchObject(view);
    const calls = [t.h.creative.createTask.mock.calls.length, t.h.display.createTask.mock.calls.length, t.supplier.mock.calls.length];
    for (const result of await Promise.all([old.service.create(t.h.userId, kind, request.body), old.service.create(t.h.userId, kind, request.body)]))
      expect(result).toMatchObject({ replayed: true, item: view });
    await t.h.due();
    expect(await Promise.all([repository.claim(kind, t.h.policies[kind].scopeHash, "rollback-a", 120),
      repository.claim(kind, t.h.policies[kind].scopeHash, "rollback-b", 120)])).toEqual([null, null]);
    await old.scheduler.runOnce(); await t.h.due(); await old.scheduler.runOnce();
    await expect(old.service.cancel(t.h.userId, request.id, { idempotencyKey: randomUUID() })).rejects.toMatchObject({ statusCode: 409 });
    // Old failure parser cannot reinterpret an unknown reason into a second settlement.
    const failure = (await db.query<{ user_id: string; worker_id: string; task_id: string; task_version: number; scope_hash: string; request_fingerprint: string; proof_json: string }>(
      "select * from ai_agent_app_failures where generation_id=$1::uuid", [request.id])).rows[0]!;
    await expect(oldFailures.createPostgresAgentAppFailureRepository(db).record({
      generationId: request.id, userId: failure.user_id, attemptCount: 1, workerId: failure.worker_id,
    }, { reason: "review_unavailable", taskId: failure.task_id, taskVersion: failure.task_version, scopeHash: failure.scope_hash,
      requestFingerprint: failure.request_fingerprint, proofJson: failure.proof_json })).rejects.toThrow();
    expect([t.h.creative.createTask.mock.calls.length, t.h.display.createTask.mock.calls.length, t.supplier.mock.calls.length]).toEqual(calls);
    expect(await ledger(t.h, request.id)).toEqual(completed); await oldSchemaReady();
  });
});
