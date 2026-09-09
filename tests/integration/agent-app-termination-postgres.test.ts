import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { AppAgentKind } from "../../server/context/agent-app-task.ts";
import { assessGenerationSafety } from "../../server/context/ai-generation.ts";
import { captureAgentSubmission } from "../../server/context/creative-agent-submission.ts";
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
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { createPostgresAgentAppTerminationRepository } from "../../server/storage/postgres/agent-app-termination-repository.ts";
import { createPostgresAgentSubmissionRepository } from "../../server/storage/postgres/creative-agent-submission-repository.ts";
import { privateStorageCandidateMigrations } from "../fixtures/ai-private-storage-migrations.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
type Harness = Awaited<ReturnType<typeof agentAppFixture>>;
const gate = () => {
  let enter!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; }), released = new Promise<void>(resolve => { release = resolve; });
  return { entered, release, async pause() { enter(); await released; } };
};
describe.skipIf(!url).sequential("Agent App cancellation and undispatched expiry", () => {
  let database: Database, admin: Database;
  const dbName = `agent_cancel_${randomUUID().replaceAll("-", "")}`, fixtures: Harness[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${dbName}`);
    const connection = new URL(url!); connection.pathname = `/${dbName}`;
    database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, [...privateStorageCandidateMigrations, confirmedDesignCandidateMigration, displayAgentSubmissionCandidateMigration,
      displayAgentResultCandidateMigration, displayAgentCleanupCandidateMigration, displayAgentReviewCandidateMigration, agentAppTaskCandidateMigration, agentAppTerminationCandidateMigration, agentAppFailureCandidateMigration]);
  }, 30000);
  afterAll(async () => { for (const h of fixtures) await h.close(); await database?.close(); if (admin) { await admin.query(`drop database if exists ${dbName}`); await admin.close(); } });
  async function setup(ttl = 300) { const h = await agentAppFixture(database, ttl); fixtures.push(h); return h; }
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
  const cancel = (h: Harness, id: string, key = randomUUID(), actor = h.userId) => h.request(`/api/ai/agent-tasks/${id}/cancel`, { idempotencyKey: key }, actor);
  async function assertReleased(h: Harness, id: string, reason = "user_cancelled") {
    expect(await h.runtime().service.get(h.userId, id)).toMatchObject({ state: "cancelled", reason, canCancel: false, assets: [], billing: { state: "released" } });
    expect((await database.query("select status,provider_invoked,final_status from ai_credit_reservations where generation_id=$1::uuid", [id])).rows).toEqual([{ status: "released", provider_invoked: false, final_status: "cancelled" }]);
  }
  it.each(["creative", "display"] as const)("cancels queued %s once across retries, concurrent callers and restart", async kind => {
    const h = await setup(), id = await create(h, kind), key = randomUUID(), before = (await h.credit())!;
    expect((await h.runtime().service.get(h.userId, id)).canCancel).toBe(true);
    const responses = await Promise.all([cancel(h, id, key), cancel(h, id, key)]);
    expect(responses.map(r => r.status)).toEqual([200, 200]);
    const bodies = await Promise.all(responses.map(r => r.json())); expect(bodies.map(r => r.replayed).sort()).toEqual([false, true]);
    expect(bodies[0].resolution).toEqual(bodies[1].resolution); expect(bodies[0].resolution.releasedCredits).toBe(kind === "creative" ? 1 : 2);
    await assertReleased(h, id); const after = (await h.credit())!;
    expect(after).toMatchObject({ reserved_credits: 0, available_credits: Number(before.available_credits) + h.policies[kind].credits, lifetime_charged_credits: before.lifetime_charged_credits });
    h.restart(); expect((await (await cancel(h, id, key)).json()).replayed).toBe(true);
    expect((await cancel(h, id)).status).toBe(409); await h.runtime().scheduler.runOnce(); expect(await h.credit()).toEqual(after);
    expect(h[kind].createTask).not.toHaveBeenCalled();
  });
  it.each(["creative", "display"] as const)("cancellation wins while %s is prepared; resumed worker cannot dispatch", async kind => {
    const h = await setup(), id = await create(h, kind), waiting = gate();
    if (kind === "display") h.display.preflightSubmission.mockResolvedValueOnce(undefined).mockImplementationOnce(waiting.pause);
    else h.creative.preflightSubmission.mockImplementationOnce(waiting.pause);
    const run = h.runtime().scheduler.runOnce();
    try {
      await waiting.entered;
      expect((await database.query(`select state from ${kind === "creative" ? "ai_agent_submissions" : "ai_display_agent_submissions"} where generation_id=$1::uuid`, [id])).rows).toEqual([{ state: "prepared" }]);
      expect((await cancel(h, id)).status).toBe(200);
    } finally { waiting.release(); }
    await run; await assertReleased(h, id);
    expect((await database.query("select status,provider_invoked from ai_generation_cost_events where generation_id=$1::uuid", [id])).rows).toEqual([{ status: "cancelled", provider_invoked: false }]);
    expect(h[kind].createTask).not.toHaveBeenCalled();
  });
  it.each(["creative", "display"] as const)("dispatch wins for %s; loss and original-key 404 cannot release credits", async kind => {
    const h = await setup(), id = await create(h, kind), waiting = gate();
    h[kind].createTask.mockImplementationOnce(async () => { await waiting.pause(); throw Error("synthetic lost dispatch receipt"); });
    const run = h.runtime().scheduler.runOnce(); const rejected = expect(run).rejects.toThrow();
    try {
      await waiting.entered; const before = await h.credit();
      expect((await cancel(h, id)).status).toBe(409); expect((await h.runtime().service.get(h.userId, id)).canCancel).toBe(false);
      expect(await h.credit()).toEqual(before);
    } finally { waiting.release(); }
    await rejected; h.controls.notFound = true; h.restart(); await h.due(); await h.runtime().scheduler.runOnce();
    expect((await cancel(h, id)).status).toBe(409); expect((await h.runtime().service.get(h.userId, id)).reason).toBe("AI_AGENT_RECEIPT_PENDING");
    expect(h[kind].createTask).toHaveBeenCalledOnce(); expect((await h.credit())!.reserved_credits).toBe(h.policies[kind].credits);
  });
  it.each([
    ["creative", "failed"], ["display", "failed"], ["display", "partial"], ["display", "block"], ["creative", "block"], ["creative", "completed"], ["display", "completed"],
  ] as const)("retains existing settlement for %s %s after dispatch", async (kind, state) => {
    const h = await setup(), id = await create(h, kind);
    h.controls.status = state === "failed" ? "failed" : "completed"; h.controls.partial = state === "partial"; h.controls.block = state === "block";
    if (state === "partial" || state === "block") await expect(h.runtime().scheduler.runOnce()).rejects.toThrow(); else await h.runtime().scheduler.runOnce();
    const before = await h.credit(); expect((await cancel(h, id)).status).toBe(409); expect(await h.credit()).toEqual(before);
    expect((await h.runtime().service.get(h.userId, id)).canCancel).toBe(false);
  });
  it("enforces ownership, active account, strict body and per-user cancellation keys", async () => {
    const h = await setup(), first = await create(h), second = await create(h), key = randomUUID();
    expect((await cancel(h, first, key, h.foreign)).status).toBe(404);
    expect((await h.request(`/api/ai/agent-tasks/${first}/cancel`, { idempotencyKey: key }, null)).status).toBe(401);
    expect((await h.request(`/api/ai/agent-tasks/${first}/cancel`, { idempotencyKey: key, credits: 100 })).status).toBe(400);
    expect((await cancel(h, first, key)).status).toBe(200); expect((await cancel(h, second, key)).status).toBe(409);
    await database.query("update profiles set account_status='deleted' where id=$1::uuid", [h.userId]);
    expect((await cancel(h, second)).status).toBe(404); expect((await cancel(h, first, key)).status).toBe(404);
  });
  it("replays the original create key as cancelled without another reservation", async () => {
    const h = await setup(), input = h.createInput(); await h.request("/api/ai/agent-tasks/creative", input);
    await cancel(h, input.idempotencyKey); const before = await h.credit();
    expect(await (await h.request("/api/ai/agent-tasks/creative", input)).json()).toMatchObject({ replayed: true, item: { state: "cancelled" } });
    expect(await h.credit()).toEqual(before);
  });
  it("rolls back receipt, job, cost and account together when the acknowledgement fails before commit", async () => {
    const h = await setup(), id = await create(h), before = await h.credit();
    const repository = createPostgresAgentAppTaskRepository(database); await repository.claim("creative", h.policies.creative.scopeHash, "cancel-rollback", 300);
    const failing: Database = { query: (sql, p) => database.query(sql, p), health: () => database.health(), close: async () => {},
      run: fn => database.run(tx => fn({ async query<Row extends object>(sql: string, p?: readonly unknown[]) { const result = await tx.query<Row>(sql, p);
        if (sql.startsWith("insert into ai_agent_app_terminations")) throw Error("synthetic cancellation write fault"); return result; } })) };
    await expect(createPostgresAgentAppTerminationRepository(failing).cancel(h.userId, id, randomUUID())).rejects.toThrow("synthetic cancellation write fault");
    expect(await h.credit()).toEqual(before); expect((await h.generations.findJob(h.userId, id))!.status).toBe("processing");
    expect((await database.query("select * from ai_agent_app_terminations where generation_id=$1::uuid", [id])).rows).toEqual([]);
    expect((await database.query("select status from ai_generation_cost_events where generation_id=$1::uuid", [id])).rows).toEqual([{ status: "started" }]);
    expect((await cancel(h, id)).status).toBe(200);
  });
  it("rejects database terminal bypass, altered deadline, incomplete release and resurrection", async () => {
    const h = await setup(), id = await create(h), before = await h.credit();
    await expect(database.query("update ai_generation_jobs set status='cancelled',retryable=false,cancel_requested_at=clock_timestamp(),completed_at=clock_timestamp() where id=$1::uuid", [id])).rejects.toThrow("AI_AGENT_TERMINAL_AUTHORITY_REQUIRED");
    await expect(database.query("update ai_agent_app_tasks set dispatch_expires_at=clock_timestamp() where generation_id=$1::uuid", [id])).rejects.toThrow("AI_AGENT_DEADLINE_IMMUTABLE");
    await expect(database.run(async tx => {
      await tx.query("insert into ai_agent_app_terminations(generation_id,user_id,idempotency_key,reason) values($1::uuid,$2::uuid,$3::uuid,'user_cancelled')", [id, h.userId, randomUUID()]);
      await tx.query("update ai_credit_reservations set status='reserved',settled_at=null where generation_id=$1::uuid", [id]);
    })).rejects.toThrow("AI_AGENT_TERMINATION_INCOMPLETE");
    expect(await h.credit()).toEqual(before); expect((await h.generations.findJob(h.userId, id))!.status).toBe("queued");
    await cancel(h, id);
    await expect(database.query("update ai_generation_jobs set status='queued',retryable=true,cancel_requested_at=null,completed_at=null where id=$1::uuid", [id])).rejects.toThrow("AI_AGENT_TERMINATION_IMMUTABLE");
    await expect(database.query("delete from ai_agent_app_terminations where generation_id=$1::uuid", [id])).rejects.toThrow("AI_AGENT_TERMINATION_IMMUTABLE");
  });
  it("requires invocation and dispatch claim in the same commit for the App creative lane", async () => {
    const h = await setup(), id = await create(h), claim = (await createPostgresAgentAppTaskRepository(database).claim("creative", h.policies.creative.scopeHash, "atomic-invocation", 300))!;
    const legacy = createPostgresAgentSubmissionRepository(database), command = captureAgentSubmission(h.policies.creative.scopeHash, h.userId, claim.job.input.creative_agent as Record<string, unknown>);
    await legacy.prepare(claim.fence, command);
    await expect(legacy.claim(claim.fence, claim.scopeHash)).rejects.toThrow("AI_AGENT_DISPATCH_INVOCATION_REQUIRED");
    expect((await legacy.find(h.userId, id))!.state).toBe("prepared"); expect((await cancel(h, id)).status).toBe(200);
    await expect(legacy.claim(claim.fence, claim.scopeHash)).rejects.toThrow();
  });
  it("preserves generic cancellation receipts and rejects their bypass after installing the candidate", async () => {
    const h = await setup();
    async function admit() {
      const id = randomUUID(); await h.generations.admit(h.userId, { id, kind: "product", prompt: "blue coat", input: { text: "blue coat" },
        fingerprint: "a".repeat(64), priceVersion: "synthetic-v1", estimatedCredits: 1, provider: "synthetic", model: "synthetic", mode: "live", safety: assessGenerationSafety({ text: "blue coat" }) });
      return id;
    }
    const queued = await admit();
    await expect(database.query("update ai_generation_jobs set status='cancelled',retryable=false,cancel_requested_at=clock_timestamp(),completed_at=clock_timestamp() where id=$1::uuid", [queued])).rejects.toThrow("AI_GENERATION_CANCEL_RECEIPT_REQUIRED");
    expect((await h.generations.requestCancellation(h.userId, queued, "queued", 0, randomUUID(), "b".repeat(64))).job.status).toBe("cancelled");
    const processing = await admit(); await h.runtime().genericGenerations.claimNext("generic-cancel-proof", 300);
    expect((await h.generations.requestCancellation(h.userId, processing, "processing", 1, randomUUID(), "c".repeat(64))).job.status).toBe("cancel_requested");
    expect((await h.credit())!.reserved_credits).toBe(1);
  });
  it("expires only undispatched work at the real database deadline, including inactive owners and prepared workers", async () => {
    const queued = await setup(60), queuedId = await create(queued), prepared = await setup(60), preparedId = await create(prepared, "display");
    const unknown = await setup(60), unknownId = await create(unknown), inactive = await setup(60), inactiveId = await create(inactive);
    const late = await setup(60), lateId = await create(late), lateWaiting = gate();
    late.creative.preflightSubmission.mockImplementationOnce(lateWaiting.pause);
    const lateRun = late.runtime().scheduler.runOnce(), lateRejected = expect(lateRun).rejects.toThrow(); await lateWaiting.entered;
    const waiting = gate(); prepared.display.preflightSubmission.mockResolvedValueOnce(undefined).mockImplementationOnce(waiting.pause);
    const run = prepared.runtime().scheduler.runOnce(); await waiting.entered;
    unknown.controls.creativeLost = true; unknown.controls.notFound = true; await expect(unknown.runtime().scheduler.runOnce()).rejects.toThrow();
    await database.query("update profiles set account_status='deleted' where id=$1::uuid", [inactive.userId]);
    const expiry = createPostgresAgentAppTerminationRepository(database), signal = new AbortController().signal;
    try {
      expect(await expiry.expireDue("creative", queued.policies.creative.scopeHash, signal)).toBe(0);
      await expect(database.query("insert into ai_agent_app_terminations(generation_id,user_id,idempotency_key,reason) values($1::uuid,$2::uuid,$1::uuid,'dispatch_expired')", [queuedId, queued.userId])).rejects.toThrow("AI_AGENT_DISPATCH_NOT_EXPIRED");
      const deadline = (await database.query<{ deadline: Date }>("select max(dispatch_expires_at) deadline from ai_agent_app_tasks where generation_id=any($1::uuid[])", [[queuedId, preparedId, unknownId, inactiveId, lateId]])).rows[0]!.deadline.getTime();
      await new Promise<void>(resolve => setTimeout(resolve, deadline - Date.now() + 1000));
      // This worker returns from preflight after expiry, before any expiry sweep cancelled it.
      lateWaiting.release(); await lateRejected; expect(late.creative.createTask).not.toHaveBeenCalled();
      expect((await late.generations.findJob(late.userId, lateId))!.provider_invoked).toBe(false);
      await late.runtime().scheduler.runOnce(); await assertReleased(late, lateId, "dispatch_expired");
      await Promise.all([queued.runtime().scheduler.runOnce(), expiry.expireDue("display", prepared.policies.display.scopeHash, signal), inactive.runtime().scheduler.runOnce()]);
      await assertReleased(queued, queuedId, "dispatch_expired"); await assertReleased(prepared, preparedId, "dispatch_expired");
      expect((await inactive.generations.findJob(inactive.userId, inactiveId))!.status).toBe("cancelled"); expect((await inactive.credit())!.reserved_credits).toBe(0);
      await unknown.due(); await unknown.runtime().scheduler.runOnce();
      expect((await unknown.runtime().service.get(unknown.userId, unknownId)).reason).toBe("AI_AGENT_RECEIPT_PENDING"); expect((await unknown.credit())!.reserved_credits).toBe(1);
      expect(await expiry.expireDue("creative", queued.policies.creative.scopeHash, signal)).toBe(0);
    } finally { waiting.release(); lateWaiting.release(); await Promise.allSettled([run, lateRun]); }
    await run; expect(prepared.display.createTask).not.toHaveBeenCalled(); expect(queued.creative.createTask).not.toHaveBeenCalled();
  }, 75000);
});
