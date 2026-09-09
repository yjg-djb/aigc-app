import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { AppAgentKind, AgentUndeliveredPolicy } from "../../server/context/agent-app-task.ts";
import type { AgentFailureEvidence } from "../../server/context/agent-app-failure.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { confirmedDesignCandidateMigration } from "../../server/storage/postgres/confirmed-design-candidate.ts";
import { displayAgentSubmissionCandidateMigration } from "../../server/storage/postgres/display-agent-submission-candidate.ts";
import { displayAgentResultCandidateMigration } from "../../server/storage/postgres/display-agent-result-candidate.ts";
import { displayAgentCleanupCandidateMigration } from "../../server/storage/postgres/display-agent-cleanup-candidate.ts";
import { displayAgentReviewCandidateMigration } from "../../server/storage/postgres/display-agent-review-candidate.ts";
import { agentAppTaskCandidateMigration } from "../../server/storage/postgres/agent-app-task-candidate.ts";
import { agentAppTerminationCandidateMigration } from "../../server/storage/postgres/agent-app-termination-candidate.ts";
import { agentAppFailureCandidateMigration } from "../../server/storage/postgres/agent-app-failure-candidate.ts";
import { createPostgresAgentAppFailureRepository } from "../../server/storage/postgres/agent-app-failure-repository.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { createPostgresAgentSubmissionRepository } from "../../server/storage/postgres/creative-agent-submission-repository.ts";
import { failedAgentTask } from "../../server/context/agent-app-failure.ts";
import { privateStorageCandidateMigrations } from "../fixtures/ai-private-storage-migrations.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
type Harness = Awaited<ReturnType<typeof agentAppFixture>>;
describe.skipIf(!url).sequential("Agent App evidence-bound undelivered settlement", () => {
  let database: Database, admin: Database;
  const dbName = `agent_failure_${randomUUID().replaceAll("-", "")}`, fixtures: Harness[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${dbName}`);
    const connection = new URL(url!); connection.pathname = `/${dbName}`; database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, [...privateStorageCandidateMigrations, confirmedDesignCandidateMigration, displayAgentSubmissionCandidateMigration,
      displayAgentResultCandidateMigration, displayAgentCleanupCandidateMigration, displayAgentReviewCandidateMigration, agentAppTaskCandidateMigration,
      agentAppTerminationCandidateMigration, agentAppFailureCandidateMigration]);
  }, 30000);
  afterAll(async () => { for (const h of fixtures) await h.close(); await database?.close(); if (admin) { await admin.query(`drop database if exists ${dbName}`); await admin.close(); } });
  async function setup(policy: AgentUndeliveredPolicy = "release_undelivered_v1", db = database) {
    const h = await agentAppFixture(db, 300, policy); fixtures.push(h); return h;
  }
  async function create(h: Harness, kind: AppAgentKind = "creative") {
    if (kind === "creative") {
      const input = h.createInput(); expect((await h.request("/api/ai/agent-tasks/creative", input)).status).toBe(202); return input.idempotencyKey;
    }
    const source = await create(h); await h.runtime().scheduler.runOnce(); const task = await h.runtime().service.get(h.userId, source);
    const confirmation = await h.runtime().service.confirm(h.userId, source, { ...task.design!, idempotencyKey: randomUUID() });
    const idempotencyKey = randomUUID();
    expect((await h.request("/api/ai/agent-tasks/display", { idempotencyKey, expectedPriceVersion: h.policies.display.priceVersion,
      input: { projectId: h.projectId, modelId: randomUUID(), selection: { confirmationId: confirmation.confirmationId, sourceTaskId: task.design!.taskId,
        sourceTaskVersion: task.design!.taskVersion, identityFingerprintSha256: task.design!.identitySha256, outputs: ["model_display", "scene"], scene: "snow" } } })).status).toBe(202);
    return idempotencyKey;
  }
  async function assertReleased(h: Harness, id: string) {
    expect(await h.runtime().service.get(h.userId, id)).toMatchObject({ state: "failed", canCancel: false, assets: [], billing: { state: "released", undeliveredPolicy: "release_undelivered_v1" } });
    expect((await database.query("select status,provider_invoked,final_status from ai_credit_reservations where generation_id=$1::uuid", [id])).rows).toEqual([{ status: "released", provider_invoked: true, final_status: "failed" }]);
    expect((await database.query("select status,provider_invoked from ai_generation_cost_events where generation_id=$1::uuid", [id])).rows).toEqual([{ status: "failed", provider_invoked: true }]);
    expect((await h.generations.findJob(h.userId, id))!.retryable).toBe(false);
  }
  it.each([["creative", "failed"], ["display", "failed"], ["creative", "block"], ["display", "block"], ["display", "partial"]] as const)(
    "releases %s %s once without discarding provider cost evidence or delivering rejected assets", async (kind, outcome) => {
      const h = await setup(), id = await create(h, kind), chargedBefore = (await h.credit())!.lifetime_charged_credits;
      h.controls.status = outcome === "failed" ? "failed" : "completed"; h.controls.block = outcome === "block";
      h.controls.partial = outcome === "partial"; h.controls.validPartial = true;
      await h.runtime().scheduler.runOnce(); await assertReleased(h, id);
      const balance = await h.credit(); expect(balance).toMatchObject({ reserved_credits: 0, lifetime_charged_credits: chargedBefore });
      const receipt = (await database.query("select * from ai_agent_app_failures where generation_id=$1::uuid", [id])).rows[0]!;
      expect(receipt.reason).toBe(outcome === "failed" ? "upstream_failed" : outcome === "block" ? "content_rejected" : "partial_result");
      expect(receipt.credits).toBe(h.policies[kind].credits); expect(receipt.evidence_sha256).toMatch(/^[a-f0-9]{64}$/u);
      const exposed = await (await h.request(`/api/ai/agent-tasks/${id}`)).text(); expect(exposed).not.toMatch(/proof_json|evidence_sha256|scope_hash|https:|request_fingerprint/u);
      h.controls.status = "completed"; h.controls.block = false; h.controls.partial = false; h.restart(); await h.due(); await h.runtime().scheduler.runOnce();
      expect(await h.credit()).toEqual(balance); expect(h[kind].createTask).toHaveBeenCalledOnce(); await assertReleased(h, id);
      expect((await h.request(`/api/ai/agent-tasks/${id}/cancel`, { idempotencyKey: randomUUID() })).status).toBe(409);
      expect((await h.request(`/api/ai/agent-tasks/${id}`, undefined, h.foreign)).status).toBe(404);
    });
  it.each(["creative", "display"] as const)("does not release %s for pending moderation or a digest mismatch", async kind => {
    for (const decision of ["review", "mismatch"] as const) {
      const h = await setup(), id = await create(h, kind);
      h.review.review.mockImplementation(async meta => ({ decision: decision === "review" ? "review" : "block", sha256: decision === "review" ? meta.sha256 : "f".repeat(64), reviewId: randomUUID(), policyVersion: "test" }));
      await expect(h.runtime().scheduler.runOnce()).rejects.toThrow();
      expect((await h.runtime().service.get(h.userId, id)).billing.state).toBe("reserved");
      expect((await database.query("select generation_id from ai_agent_app_failures where generation_id=$1::uuid", [id])).rows).toEqual([]);
    }
  });
  it("does not treat an incomplete or malformed partial-result envelope as billing evidence", async () => {
    const h = await setup(), id = await create(h, "display"); h.controls.partial = true;
    await expect(h.runtime().scheduler.runOnce()).rejects.toThrow();
    expect((await h.runtime().service.get(h.userId, id)).billing.state).toBe("reserved");
    expect((await database.query("select generation_id from ai_agent_app_failures where generation_id=$1::uuid", [id])).rows).toEqual([]);
  });
  it.each(["creative", "display"] as const)("retains %s unknown receipts and processing tasks", async kind => {
    const h = await setup(), id = await create(h, kind);
    h.controls.creativeLost = kind === "creative"; h.controls.displayLost = kind === "display"; h.controls.notFound = true;
    await expect(h.runtime().scheduler.runOnce()).rejects.toThrow(); await h.due(); await h.runtime().scheduler.runOnce();
    expect((await h.runtime().service.get(h.userId, id)).billing.state).toBe("reserved");
    expect((await database.query("select generation_id from ai_agent_app_failures where generation_id=$1::uuid", [id])).rows).toEqual([]);
    expect(h[kind].createTask).toHaveBeenCalledOnce();
  });
  it("pins the admitted policy and rejects silently changing fees under the same price version", async () => {
    const h = await setup("hold_for_review_v1"), id = await create(h);
    h.policies.creative.undeliveredPolicy = "release_undelivered_v1"; h.restart();
    expect((await h.request("/api/ai/agent-tasks/creative", h.createInput())).status).toBe(409);
    h.policies.creative.priceVersion = "synthetic-creative-v2"; h.restart();
    h.controls.status = "failed"; await h.runtime().scheduler.runOnce();
    expect(await h.runtime().service.get(h.userId, id)).toMatchObject({ state: "needs_review", billing: { state: "reserved", undeliveredPolicy: "hold_for_review_v1" } });
    const next = await create(h); await h.runtime().scheduler.runOnce(); await assertReleased(h, next);
    expect((await h.credit())!.reserved_credits).toBe(1);
    await expect(database.query("update ai_agent_app_tasks set undelivered_policy='release_undelivered_v1' where generation_id=$1::uuid", [id])).rejects.toThrow("AI_AGENT_FAILURE_POLICY_IMMUTABLE");
    await expect(database.query("update ai_agent_app_prices set credits=10 where scope_hash=$1", [h.policies.creative.scopeHash])).rejects.toThrow("AI_AGENT_PRICE_IMMUTABLE");
  });
  it("rolls back the failure receipt and all money effects together, then recovers the original task", async () => {
    let inject = false;
    const failing: Database = { query: (sql, p) => database.query(sql, p), health: () => database.health(), close: async () => {},
      run: fn => database.run(tx => fn({ async query<Row extends object>(sql: string, p?: readonly unknown[]) {
        const result = await tx.query<Row>(sql, p); if (inject && sql.startsWith("insert into ai_agent_app_failures")) throw Error("synthetic failure settlement interruption"); return result;
      } })) };
    const h = await setup("release_undelivered_v1", failing), id = await create(h), before = await h.credit(); h.controls.status = "failed"; inject = true;
    await expect(h.runtime().scheduler.runOnce()).rejects.toThrow(); expect(await h.credit()).toEqual(before);
    expect((await database.query("select generation_id from ai_agent_app_failures where generation_id=$1::uuid", [id])).rows).toEqual([]);
    expect((await h.generations.findJob(h.userId, id))!.status).toBe("processing");
    inject = false; await h.due(); await h.runtime().scheduler.runOnce(); await assertReleased(h, id); expect(h.creative.createTask).toHaveBeenCalledOnce();
  });
  it("replays immutable evidence but rejects changed evidence, revival and ledger rewrites", async () => {
    const h = await setup(), id = await create(h); h.controls.status = "failed"; await h.runtime().scheduler.runOnce();
    const row = (await database.query<{ task_id: string; task_version: number; scope_hash: string; request_fingerprint: string; reason: AgentFailureEvidence["reason"]; proof_json: string; worker_id: string }>("select * from ai_agent_app_failures where generation_id=$1::uuid", [id])).rows[0]!;
    const evidence: AgentFailureEvidence = { taskId: row.task_id, taskVersion: row.task_version, scopeHash: row.scope_hash, requestFingerprint: row.request_fingerprint, reason: row.reason, proofJson: row.proof_json };
    const fence = { generationId: id, userId: h.userId, attemptCount: 1, workerId: row.worker_id }, repo = createPostgresAgentAppFailureRepository(database), before = await h.credit();
    await Promise.all([repo.record(fence, evidence), repo.record(fence, evidence)]); expect(await h.credit()).toEqual(before);
    await expect(repo.record(fence, { ...evidence, taskVersion: 99 })).rejects.toThrow();
    await expect(database.query("delete from ai_agent_app_failures where generation_id=$1::uuid", [id])).rejects.toThrow("AI_AGENT_FAILURE_IMMUTABLE");
    await expect(database.query("update ai_generation_jobs set status='queued',retryable=true,error_code=null,error_message=null,completed_at=null where id=$1::uuid", [id])).rejects.toThrow("AI_AGENT_FAILURE_IMMUTABLE");
    await expect(database.query("update ai_credit_reservations set status='reserved',settled_at=null where generation_id=$1::uuid", [id])).rejects.toThrow("AI_AGENT_FAILURE_SETTLEMENT_INCOMPLETE");
    expect(await h.credit()).toEqual(before);
  });
  it("keeps the original object recovery path when a private publication already exists", async () => {
    const h = await setup(), id = await create(h);
    h.object.controls.before = async operation => { if (operation === "get") throw Error("synthetic missing stored object"); };
    await expect(h.runtime().scheduler.runOnce()).rejects.toThrow(); h.controls.status = "failed"; await h.due();
    await expect(h.runtime().scheduler.runOnce()).rejects.toThrow();
    expect((await h.runtime().service.get(h.userId, id)).billing.state).toBe("reserved");
    expect((await database.query("select generation_id from ai_agent_app_failures where generation_id=$1::uuid", [id])).rows).toEqual([]);
    expect(h.creative.createTask).toHaveBeenCalledOnce();
  });
  it("rejects stale workers, foreign owners and failure without a terminal creative observation", async () => {
    const h = await setup(), id = await create(h); h.controls.status = "processing"; await h.runtime().scheduler.runOnce();
    const job = (await h.generations.findJob(h.userId, id))!, submission = (await createPostgresAgentSubmissionRepository(database).find(h.userId, id))!;
    const evidence = failedAgentTask(submission, { taskId: submission.taskId!, taskVersion: 3, status: "failed" });
    const repository = createPostgresAgentAppFailureRepository(database), stale = { generationId: id, userId: h.userId, attemptCount: 1, workerId: job.lease_owner! }, before = await h.credit();
    await expect(repository.record(stale, evidence)).rejects.toThrow("AI_AGENT_FAILURE_AUTHORITY_INVALID");
    await h.due(); const fresh = (await createPostgresAgentAppTaskRepository(database).claim("creative", h.policies.creative.scopeHash, "failure-fence-proof", 300))!;
    await expect(repository.record(stale, evidence)).rejects.toThrow("AI_AGENT_FAILURE_AUTHORITY_INVALID");
    await expect(repository.record({ ...fresh.fence, userId: h.foreign }, evidence)).rejects.toThrow("AI_AGENT_FAILURE_AUTHORITY_INVALID");
    await expect(repository.record(fresh.fence, evidence)).rejects.toThrow("AI_AGENT_FAILURE_OBSERVATION_REQUIRED");
    expect(await h.credit()).toEqual(before); expect((await database.query("select generation_id from ai_agent_app_failures where generation_id=$1::uuid", [id])).rows).toEqual([]);
  });
});
