// @vitest-environment node
import { randomUUID } from "node:crypto";
import { runOutputReviewOperator } from "../fixtures/output-review-operator.ts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { agentAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createAgentAppRuntime } from "../../server/candidates/agent-app-runtime.ts";
import { installOutputReviewSchema, verifyOutputReviewSchema } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { createPostgresOutputReviewRepository } from "../../server/storage/postgres/agent-output-review-repository.ts";
import { createPostgresAgentAppFailureRepository } from "../../server/storage/postgres/agent-app-failure-repository.ts";
import { createPostgresSafetyReviewJournal } from "../../server/storage/postgres/agent-safety-review-repository.ts";
import { createAgentSafetyReviewService } from "../../server/orchestration/agent-safety-review-service.ts";
import { safetyHash, type SafetyDecision } from "../../server/context/agent-safety-review.ts";
import type { OutputReviewMetadata, OutputReviewDecision } from "../../server/context/agent-output-review.ts";
import type { AgentFailureEvidence } from "../../server/context/agent-app-failure.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
type Kind = "creative" | "display";
describe.skipIf(!url).sequential("Output review closes through exact durable evidence without paid retry", () => {
  let database: Database, admin: Database;
  const dbName = `output_review_${randomUUID().replaceAll("-", "")}`, fixtures: Awaited<ReturnType<typeof agentAppFixture>>[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${dbName}`);
    const connection = new URL(url!); connection.pathname = `/${dbName}`;
    database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, agentAppRuntimeMigrations);
    await installOutputReviewSchema(database);
  }, 30000);
  afterAll(async () => {
    for (const h of fixtures) await h.close();
    await database?.close();
    if (admin) { await admin.query(`drop database if exists ${dbName}`); await admin.close(); }
  });
  async function setup(db = database) {
    const h = await agentAppFixture(db, 300, "release_undelivered_v1"); fixtures.push(h);
    const scopeHash = safetyHash(h.userId), policyVersion = "synthetic-output-review-v1";
    const control = { decision: "allow" as SafetyDecision["decision"], lose: false };
    const supplier = vi.fn(async (_id: string, bytes: Uint8Array): Promise<SafetyDecision> => {
      if (control.lose) throw Error("synthetic lost review response");
      return { decision: control.decision, sha256: safetyHash(bytes), reviewId: randomUUID(), policyVersion };
    });
    const provider = { scopeHash, policyVersion, review: supplier }, journal = createPostgresSafetyReviewJournal(db);
    const pixels = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=", "base64");
    const probe = await createAgentSafetyReviewService(journal, provider, { maxCalls: 100, acceptanceId: randomUUID() }).probe(randomUUID(), pixels, "image/png", new AbortController().signal);
    const review = createAgentSafetyReviewService(journal, provider, { maxCalls: 100, acceptanceId: probe.dataId });
    const records = new Map<string, { metadata: OutputReviewMetadata; decision: OutputReviewDecision }>();
    h.review.review.mockImplementation(async (metadata, bytes, signal) => {
      const decision = await review.review(metadata, bytes, signal); records.set(metadata.generationId, { metadata, decision }); return decision;
    });
    const runtime = () => createAgentAppRuntime({ ...h.runtimeOptions(), outputReviewResolutionEnabled: true });
    return { h, control, supplier, records, runtime };
  }
  async function create(t: Awaited<ReturnType<typeof setup>>, kind: Kind) {
    const input = t.h.createInput(); expect((await t.h.request("/api/ai/agent-tasks/creative", input)).status).toBe(202);
    if (kind === "creative") return input.idempotencyKey;
    await t.runtime().scheduler.runOnce();
    const source = await t.h.runtime().service.get(t.h.userId, input.idempotencyKey);
    const confirmed = await t.h.runtime().service.confirm(t.h.userId, source.id, { ...source.design!, idempotencyKey: randomUUID() });
    const id = randomUUID();
    expect((await t.h.request("/api/ai/agent-tasks/display", { idempotencyKey: id, expectedPriceVersion: t.h.policies.display.priceVersion,
      input: { projectId: t.h.projectId, modelId: randomUUID(), selection: { confirmationId: confirmed.confirmationId, sourceTaskId: source.design!.taskId,
        sourceTaskVersion: source.design!.taskVersion, identityFingerprintSha256: source.design!.identitySha256, outputs: ["model_display", "scene"], scene: "snow" } } })).status).toBe(202);
    return id;
  }
  async function assertClosed(t: Awaited<ReturnType<typeof setup>>, id: string) {
    expect(await t.h.runtime().service.get(t.h.userId, id)).toMatchObject({ state: "failed", reason: "AI_AGENT_OUTPUT_REVIEW_UNAVAILABLE",
      canCancel: false, assets: [], billing: { state: "released" } });
    const state = (await database.query(`select j.status,j.retryable,c.status cost,r.status reservation,r.final_status from ai_generation_jobs j
      join ai_credit_reservations r on r.generation_id=j.id join ai_generation_cost_events c on c.generation_id=j.id where j.id=$1::uuid`, [id])).rows;
    expect(state).toEqual([{ status: "failed", retryable: false, cost: "failed", reservation: "released", final_status: "failed" }]);
    expect((await database.query("select 1 from ai_private_publications where generation_id=$1::uuid", [id])).rows).toEqual([]);
    expect((await database.query("select 1 from ai_private_results where generation_id=$1::uuid", [id])).rows).toEqual([]);
  }
  it("installs transactionally, replays unchanged, and detects replaced guard implementations", async () => {
    await installOutputReviewSchema(database); await verifyOutputReviewSchema(database);
    await expect(database.run(async tx => {
      await tx.query("create or replace function output_review.immutable() returns trigger language plpgsql as $$begin return NEW; end$$");
      await verifyOutputReviewSchema(tx);
    })).rejects.toMatchObject({ code: "AI_OUTPUT_REVIEW_SCHEMA_REQUIRED" });
    await expect(database.run(async tx => {
      await tx.query("alter table ai_agent_app_failures drop constraint ai_agent_app_failures_reason_check; alter table ai_agent_app_failures add constraint ai_agent_app_failures_reason_check check(reason<>'synthetic-forbidden' or reason='review_unavailable')");
      await verifyOutputReviewSchema(tx);
    })).rejects.toMatchObject({ code: "AI_OUTPUT_REVIEW_SCHEMA_REQUIRED" });
    await verifyOutputReviewSchema(database);
  });
  it.each(["creative", "display"] as const)("ends a completed %s review once and permits a genuinely new request", async kind => {
    const t = await setup(), id = await create(t, kind), before = await t.h.credit();
    t.control.decision = "review";
    await t.runtime().scheduler.runOnce(); await assertClosed(t, id);
    const calls = t.supplier.mock.calls.length, balance = await t.h.credit();
    expect(balance!.reserved_credits).toBe(0); expect(balance!.lifetime_charged_credits).toBe(before!.lifetime_charged_credits);
    expect(balance!.available_credits).toBe(Number(before!.available_credits) + t.h.policies[kind].credits);
    expect((await database.query("select decision,state from ai_agent_safety_reviews where review_id=$1", [t.records.get(id)!.decision.reviewId])).rows).toEqual([{ decision: "review", state: "completed" }]);
    await t.h.due(); await t.runtime().scheduler.runOnce(); expect(t.supplier).toHaveBeenCalledTimes(calls); expect(await t.h.credit()).toEqual(balance);
    expect((await t.h.request(`/api/ai/agent-tasks/${id}/cancel`, { idempotencyKey: randomUUID() })).status).toBe(409);
    t.control.decision = "allow"; const next = await create(t, "creative"); await t.runtime().scheduler.runOnce();
    expect((await t.h.runtime().service.get(t.h.userId, next)).state).toBe("completed");
    expect((await t.h.runtime().service.get(t.h.userId, id)).assets).toEqual([]);
  });
  it.each(["creative", "display"] as const)("keeps explicit %s block distinct from unavailable review", async kind => {
    const t = await setup(), id = await create(t, kind); t.control.decision = "block"; await t.runtime().scheduler.runOnce();
    expect((await database.query("select reason from ai_agent_app_failures where generation_id=$1::uuid", [id])).rows).toEqual([{ reason: "content_rejected" }]);
    expect((await t.h.runtime().service.get(t.h.userId, id)).state).toBe("failed");
  });
  it.each(["creative", "display"] as const)("does not settle or re-review %s with an unknown supplier response", async kind => {
    const t = await setup(), id = await create(t, kind); t.control.lose = true;
    await expect(t.runtime().scheduler.runOnce()).rejects.toThrow(); const calls = t.supplier.mock.calls.length;
    t.control.lose = false; await t.h.due(); await expect(t.runtime().scheduler.runOnce()).rejects.toThrow();
    expect(t.supplier).toHaveBeenCalledTimes(calls);
    expect((await t.h.runtime().service.get(t.h.userId, id)).billing.state).toBe("reserved");
    expect((await database.query("select 1 from ai_agent_app_failures where generation_id=$1::uuid", [id])).rows).toEqual([]);
  });
  it.each(["creative", "display"] as const)("requires matching persisted evidence for %s review; returned words alone are insufficient", async kind => {
    const t = await setup(), id = await create(t, kind);
    t.h.review.review.mockImplementation(async meta => ({ decision: "review", sha256: meta.sha256, reviewId: randomUUID(), policyVersion: "unrecorded" }));
    await expect(t.runtime().scheduler.runOnce()).rejects.toThrow();
    expect((await t.h.runtime().service.get(t.h.userId, id)).billing.state).toBe("reserved");
    expect((await database.query("select 1 from ai_agent_app_failures where generation_id=$1::uuid", [id])).rows).toEqual([]);
  });
  it.each(["creative", "display"] as const)("recovers one historical %s review with exact evidence, concurrently and idempotently", async kind => {
    const t = await setup(), id = await create(t, kind); t.control.decision = "review";
    // Old runtime intentionally retains its historical behavior; operator does not regenerate.
    await expect(t.h.runtime().scheduler.runOnce()).rejects.toThrow();
    expect((await t.h.runtime().service.get(t.h.userId, id)).state).toBe("needs_review");
    const calls = t.supplier.mock.calls.length, data = t.records.get(id)!, repository = createPostgresOutputReviewRepository(database);
    const command = { ...data, taskVersion: 3, idempotencyKey: randomUUID(), authorizationRef: "synthetic exact task recovery" };
    await expect(repository.recover({ ...command, metadata: { ...data.metadata, artifactId: randomUUID() } })).rejects.toMatchObject({ code: "AI_OUTPUT_REVIEW_RECEIPT_REQUIRED" });
    const results = await Promise.all([repository.recover(command), repository.recover(command)]);
    expect(results.filter(r => !r.replayed)).toHaveLength(1); expect(results.filter(r => r.replayed)).toHaveLength(1);
    await assertClosed(t, id); const balance = await t.h.credit();
    expect(await repository.recover(command)).toMatchObject({ replayed: true }); expect(await t.h.credit()).toEqual(balance);
    const operator = await runOutputReviewOperator(database, dbName, { operation: "recover", apply: true }, command);
    expect(operator).toMatchObject({ code: 0, stderr: "" });
    expect(JSON.parse(operator.stdout)).toMatchObject({ status: "output-review-task-settled", replayed: true, taskCount: 1, paidCalls: 0 });
    expect(await t.h.credit()).toEqual(balance);
    await expect(repository.recover({ ...command, idempotencyKey: randomUUID() })).rejects.toMatchObject({ code: "AI_OUTPUT_REVIEW_RECOVERY_CONFLICT" });
    expect(t.supplier).toHaveBeenCalledTimes(calls);
    if (kind === "display") expect((await database.query("select state from ai_display_result_reviews where generation_id=$1::uuid", [id])).rows).toEqual([{ state: "needs_review" }]);
    await expect(database.query("delete from output_review.recoveries where generation_id=$1::uuid", [id])).rejects.toThrow("AI_OUTPUT_REVIEW_IMMUTABLE");
  });
  it("rolls back all settlement effects and retries only the persisted review receipt after interruption", async () => {
    let inject = true;
    const failing: Database = { query: (sql, p) => database.query(sql, p), health: () => database.health(), close: async () => {},
      run: fn => database.run(tx => fn({ async query<Row extends object>(sql: string, p?: readonly unknown[]) {
        const result = await tx.query<Row>(sql, p); if (inject && sql.startsWith("insert into ai_agent_app_failures")) throw Error("synthetic failure after receipt");
        return result;
      } })) };
    const t = await setup(failing), id = await create(t, "creative"), before = await t.h.credit(); t.control.decision = "review";
    await expect(t.runtime().scheduler.runOnce()).rejects.toThrow(); expect(await t.h.credit()).toEqual(before);
    expect((await database.query("select 1 from ai_agent_app_failures where generation_id=$1::uuid", [id])).rows).toEqual([]);
    const calls = t.supplier.mock.calls.length; inject = false; await t.h.due(); await t.runtime().scheduler.runOnce();
    await assertClosed(t, id); expect(t.supplier).toHaveBeenCalledTimes(calls); expect(t.h.creative.createTask).toHaveBeenCalledOnce();
  });
  it("preserves immutable failure evidence and rejects a foreign owner or altered receipt", async () => {
    const t = await setup(), id = await create(t, "creative"); t.control.decision = "review"; await t.runtime().scheduler.runOnce();
    const row = (await database.query<{ user_id: string; worker_id: string; task_id: string; task_version: number; scope_hash: string; request_fingerprint: string; proof_json: string }>("select * from ai_agent_app_failures where generation_id=$1::uuid", [id])).rows[0]!;
    const evidence: AgentFailureEvidence = { reason: "review_unavailable", taskId: row.task_id, taskVersion: row.task_version, scopeHash: row.scope_hash, requestFingerprint: row.request_fingerprint, proofJson: row.proof_json };
    const fence = { generationId: id, userId: row.user_id, attemptCount: 1, workerId: row.worker_id }, repo = createPostgresAgentAppFailureRepository(database), before = await t.h.credit();
    await Promise.all([repo.record(fence, evidence), repo.record(fence, evidence)]);
    await expect(repo.record({ ...fence, userId: t.h.foreign }, evidence)).rejects.toThrow();
    await expect(repo.record(fence, { ...evidence, proofJson: "{}" })).rejects.toThrow();
    expect(await t.h.credit()).toEqual(before);
    await expect(database.query("update ai_generation_jobs set status='queued',retryable=true where id=$1::uuid", [id])).rejects.toThrow();
  });
});
