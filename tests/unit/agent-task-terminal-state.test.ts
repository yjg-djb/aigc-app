// @vitest-environment node
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { verifyAgentProcessLogin } from "../../server/candidates/agent-scheduler-binding.ts";
import { createAgentAppProgressService } from "../../server/orchestration/agent-app-progress-service.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";

const id = randomUUID(), user = randomUUID(), project = randomUUID();
const at = new Date("2026-12-14T10:19:35Z");

// A dispatch can be closed without an upstream task ID or a bound failure receipt.
async function repository(overrides: Record<string, unknown> = {}) {
  const row = {
    generation_id: id, user_id: user, project_id: project, agent: "display", status: "failed",
    failure_reason: null, review_reason: null, reason: null, submission_state: "outcome_unknown",
    runtime_task_id: null, task_version: null, usable: false, publication: false, can_cancel: false,
    billing_state: "released", estimated_credits: 1, funding_source: "daily",
    billing_price_version: "test", undelivered_policy: "release_undelivered_v1",
    created_at: at, updated_at: at, observed_at: at, ...overrides,
  };
  const database: Database = {
    async query<T extends object>(sql: string) {
      let rows: object[];
      if (sql.includes("session_user=current_user")) rows = [{ ok: true }];
      else if (sql.includes("set_config('app.account_id'")) rows = [];
      else if (sql.includes("ido_designer_web.task_read(")) rows = [row];
      else throw Error("Unexpected task query");
      return { rows: rows as T[], rowCount: rows.length };
    },
    run<T>(fn: (tx: QueryExecutor) => Promise<T>) { return fn(database); },
    async health() { throw Error("Unexpected health check"); },
    async close() {},
  };
  await verifyAgentProcessLogin(database, { mode: "external", database: "test", role: "worker", release: "a".repeat(40) });
  return createPostgresAgentAppTaskRepository(database);
}

describe("agent task terminal state", () => {
  it("returns the same unbound failure in detail, progress and display recovery history", async () => {
    const repo = await repository();
    const item = await repo.find(user, id);
    const history = await repo.history(user, { creative: "confirmed" });
    const progress = await createAgentAppProgressService(repo).get(user, id, new AbortController().signal);
    expect(item).toMatchObject({ id, state: "failed", reason: null, submissionState: "outcome_unknown",
      assets: [], canCancel: false, billing: { state: "released", funding: { source: "daily", chargedCredits: 0, reservedCredits: 0 } } });
    expect(history.items).toEqual([item]);
    expect(progress).toMatchObject({ task: { state: "failed", submissionState: "outcome_unknown" },
      delivery: { state: "not_delivered", authorizedAssetCount: 0 }, billingState: "released", runtime: { availability: "not_bound" } });
  });

  it.each([
    [{ status: "processing", billing_state: "reserved", reason: "AI_AGENT_RECEIPT_PENDING" }, "processing", "AI_AGENT_RECEIPT_PENDING"],
    [{ status: "processing", billing_state: "reserved", failure_reason: "upstream_failed" }, "needs_review", "AI_AGENT_UPSTREAM_FAILED"],
    [{ status: "processing", billing_state: "reserved", publication: true }, "delivering", null],
    [{ status: "queued", billing_state: "reserved", submission_state: null }, "queued", null],
    [{ status: "cancelled", termination_reason: "user_cancelled" }, "cancelled", "user_cancelled"],
    [{ status: "cancelled", termination_reason: "input_unavailable" }, "failed", "AI_DESIGNER_REFERENCE_UNAVAILABLE"],
    [{ status: "failed", failure_reason: "partial_result" }, "failed", "AI_DISPLAY_PARTIAL_RESULT_REQUIRES_REVIEW"],
    [{ status: "failed", agent: "creative", review_reason: "AI_AGENT_CONTENT_REVIEW_REQUIRED" }, "failed", "AI_AGENT_CONTENT_REVIEW_REQUIRED"],
    [{ status: "completed", usable: true, billing_state: "charged", submission_state: "bound" }, "completed", null],
  ] as const)("maps %j to %s", async (overrides, state, reason) => {
    const repo = await repository(overrides);
    expect(await repo.find(user, id)).toMatchObject({ state, reason });
  });
});
