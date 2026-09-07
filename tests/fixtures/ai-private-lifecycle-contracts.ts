import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { creativeAgentSubmissionCandidateMigration } from "../../server/storage/postgres/creative-agent-submission-candidate.ts";
import { creativeAgentObservationCandidateMigration } from "../../server/storage/postgres/creative-agent-observation-candidate.ts";
import { aiPrivateResultCandidateMigration } from "../../server/storage/postgres/ai-private-result-candidate.ts";
import { aiPrivatePublicationCandidateMigration } from "../../server/storage/postgres/ai-private-publication-candidate.ts";
import { creativeAgentPrivateResultCandidateMigration } from "../../server/storage/postgres/creative-agent-private-result-candidate.ts";
import { aiPrivateCleanupCandidateMigration } from "../../server/storage/postgres/ai-private-cleanup-candidate.ts";
import { aiPrivateRecoveryCandidateMigration } from "../../server/storage/postgres/ai-private-recovery-candidate.ts";
import { aiPrivateOperationsCandidateMigration } from "../../server/storage/postgres/ai-private-operations-candidate.ts";
import { privateLifecycle } from "./ai-private-lifecycle.ts";

export function registerAiPrivateLifecycleContracts() {
  const url = process.env.TEST_DATABASE_URL;
  (url ? describe : describe.skip).sequential("complete private AI lifecycle candidate", () => {
    let database: Database;
    beforeAll(async () => {
      database = createPostgresDatabase({ connectionString: url! });
      await applyPostgresMigrations(database, [...postgresSchemaMigrations, creativeAgentSubmissionCandidateMigration, creativeAgentObservationCandidateMigration,
        aiPrivateResultCandidateMigration, aiPrivatePublicationCandidateMigration, creativeAgentPrivateResultCandidateMigration,
        aiPrivateCleanupCandidateMigration, aiPrivateRecoveryCandidateMigration, aiPrivateOperationsCandidateMigration]);
    });
    afterAll(async () => { await database?.close(); });
    const signal = () => new AbortController().signal;
    const publish = async (s: Awaited<ReturnType<typeof privateLifecycle>>) => {
      await s.expire();
      await expect(s.fresh().scheduler.runOnce()).resolves.toMatchObject({ recovery: { status: "completed", generationId: s.generationId } });
    };
    it("runs original creation, mobile preview, lost review/revocation receipts, physical cleanup and audit without resurrection", async () => {
      const s = await privateLifecycle(database);
      try {
        await publish(s);
        const mobile = s.mobile().controller; await mobile.load();
        expect(mobile.getState()).toEqual({ phase: "ready", dataUri: `data:image/png;base64,${s.bytes.toString("base64")}` });
        const page = await s.adminClient.list(null, signal()); expect(page.items.map(item => item.snapshot.generationId)).toEqual([s.generationId]);
        const before = await s.adminClient.read(s.generationId, signal());
        expect(before.snapshot).toMatchObject({ reason: "completed", hasTask: true, hasPublication: true, hasReviewReceipt: true, objectPresence: "not_checked" });
        const command = { generationId: s.generationId, key: randomUUID(), revision: before.revision, note: "核对原任务与私有发布结果已完成" };
        s.controls.loseReview = true; await expect(s.adminClient.review(command, signal())).rejects.toThrow();
        await s.adminClient.review(command, signal());
        const writes = s.requests.filter(request => request.method === "POST"); expect(writes).toHaveLength(2); expect(writes[0]).toEqual(writes[1]);
        mobile.askRemoval(); expect(mobile.getState().dataUri).toBeNull(); s.controls.loseRevocation = true; await mobile.remove();
        expect(mobile.getState().phase).toBe("unknown"); await mobile.load(); expect(mobile.getState().phase).toBe("unknown");
        await mobile.remove(); expect(mobile.getState()).toEqual({ phase: "revoked", dataUri: null });
        expect(s.requests.filter(request => request.method === "DELETE")).toHaveLength(2);
        expect((await s.adminClient.read(s.generationId, signal())).snapshot).toMatchObject({ reason: "revoked", reviewCount: 1, absenceObservedAt: null });
        await expect(s.fresh().scheduler.runOnce()).resolves.toMatchObject({ cleanup: { status: "idle" } }); expect(s.object.objects.size).toBe(1);
        // Observe the actual 60-second grace; no queue timestamp or trigger is rewritten.
        await s.waitDue("ai_private_cleanup_sources");
        await expect(s.fresh().scheduler.runOnce()).resolves.toMatchObject({ recovery: { status: "idle" }, cleanup: { status: "absence_observed" } });
        expect(s.object.objects.size).toBe(0);
        const after = await s.adminClient.read(s.generationId, signal());
        expect(after.snapshot).toMatchObject({ reason: "revoked", reviewCount: 1, objectPresence: "not_checked", absenceObservedAt: expect.any(String) });
        const freshMobile = s.mobile().controller; await freshMobile.load(); expect(freshMobile.getState()).toEqual({ phase: "unavailable", dataUri: null });
        expect(await s.state()).toMatchObject({ job: { status: "completed", attempt_count: 1 }, result: { state: "revoked" }, credits: { lifetime_charged_credits: 1, reserved_credits: 0 } });
        expect(s.agentCalls.filter(call => call.startsWith("POST"))).toHaveLength(1); expect(s.artifacts.read).toHaveBeenCalledTimes(1); expect(s.review.review).toHaveBeenCalledTimes(1);
        expect(s.object.calls.filter(call => call.operation === "put")).toHaveLength(1); expect(s.object.calls.filter(call => call.operation === "delete")).toHaveLength(1);
      } finally { await s.close(); }
    }, 90000);
    it("withholds an uncommitted output then restores the original object into mobile preview after a fresh worker starts", async () => {
      const s = await privateLifecycle(database);
      try {
        s.controls.failCompletion = true; await s.expire(); await expect(s.fresh().scheduler.runOnce()).rejects.toThrow();
        const mobile = s.mobile().controller; await mobile.load(); expect(mobile.getState().phase).toBe("unavailable");
        expect((await s.adminClient.read(s.generationId, signal())).snapshot).toMatchObject({ reason: "retry_wait", hasPublication: true, hasReviewReceipt: true });
        expect(await s.state()).toMatchObject({ credits: { lifetime_charged_credits: 0, reserved_credits: 1 } });
        const reads = s.agentCalls.length; s.controls.failCompletion = false;
        await s.waitDue("ai_private_recovery_jobs"); await expect(s.fresh().scheduler.runOnce()).resolves.toMatchObject({ recovery: { status: "completed" } });
        await mobile.load(); expect(mobile.getState().phase).toBe("ready");
        expect(s.agentCalls).toHaveLength(reads); expect(s.artifacts.read).toHaveBeenCalledTimes(1); expect(s.review.review).toHaveBeenCalledTimes(1);
        expect(s.object.calls.filter(call => call.operation === "put")).toHaveLength(1);
        expect(await s.state()).toMatchObject({ job: { attempt_count: 1 }, credits: { lifetime_charged_credits: 1, reserved_credits: 0 } });
      } finally { await s.close(); }
    }, 90000);
    it("keeps rejected output unavailable after an administrator note instead of treating the note as safety approval", async () => {
      const s = await privateLifecycle(database);
      try {
        s.review.review.mockResolvedValue({ decision: "block", sha256: s.artifact.sha256, reviewId: "blocked", policyVersion: "synthetic-v1" });
        await s.expire(); await expect(s.fresh().scheduler.runOnce()).rejects.toThrow();
        const before = await s.adminClient.read(s.generationId, signal()); expect(before.snapshot.reason).toBe("manual_review_required");
        await s.adminClient.review({ generationId: s.generationId, key: randomUUID(), revision: before.revision, note: "拒绝输出已核对，等待正式内容处置" }, signal());
        const mobile = s.mobile().controller; await mobile.load(); expect(mobile.getState().phase).toBe("unavailable");
        expect((await s.adminClient.read(s.generationId, signal())).snapshot).toMatchObject({ reason: "manual_review_required", reviewCount: 1, hasPublication: false });
        expect(s.object.objects.size).toBe(0); expect((await s.state()).credits).toEqual({ lifetime_charged_credits: 0, reserved_credits: 1 });
      } finally { await s.close(); }
    });
    it("rejects another account before object IO and preserves the owner's published result", async () => {
      const s = await privateLifecycle(database);
      try {
        await publish(s); const io = s.object.calls.length, foreign = s.mobile(s.foreign);
        await foreign.controller.load(); expect(foreign.controller.getState().phase).toBe("unavailable");
        await expect(foreign.api.request(`/api/ai/private-results/${s.generationId}`, { method: "DELETE", auth: "required", replayPolicy: "never" })).rejects.toMatchObject({ status: 404 });
        expect(s.object.calls).toHaveLength(io); expect((await s.state()).result?.state).toBe("active");
        const owner = s.mobile().controller; await owner.load(); expect(owner.getState().phase).toBe("ready");
      } finally { await s.close(); }
    });
    it("rejects stale administrator authority through the real HTTP client after the database role is revoked", async () => {
      const s = await privateLifecycle(database);
      try {
        await publish(s); const before = await s.adminClient.read(s.generationId, signal());
        await database.query("update account_roles set active=false where user_id=$1::uuid and role='admin'", [s.admin.accountId]);
        await expect(s.adminClient.list(null, signal())).rejects.toMatchObject({ status: 403 });
        await expect(s.adminClient.review({ generationId: s.generationId, key: randomUUID(), revision: before.revision, note: "角色失效后不能写入复核记录" }, signal())).rejects.toMatchObject({ status: 403 });
        expect((await database.query("select id from ai_private_recovery_reviews where generation_id=$1::uuid", [s.generationId])).rows).toHaveLength(0);
      } finally { await s.close(); }
    });
    it("rejects a pre-publication snapshot and accepts a new explicit review of the completed task", async () => {
      const s = await privateLifecycle(database);
      try {
        const before = await s.adminClient.read(s.generationId, signal()); await publish(s);
        await expect(s.adminClient.review({ generationId: s.generationId, key: randomUUID(), revision: before.revision, note: "旧任务状态不能冒充发布后核验" }, signal())).rejects.toMatchObject({ status: 409, code: "AI_PRIVATE_REVIEW_SNAPSHOT_CHANGED" });
        const after = await s.adminClient.read(s.generationId, signal()); expect(after.snapshot.reviewCount).toBe(0); expect(after.revision).not.toBe(before.revision);
        await s.adminClient.review({ generationId: s.generationId, key: randomUUID(), revision: after.revision, note: "重新读取已完成任务后核对结果" }, signal());
        expect((await s.adminClient.read(s.generationId, signal())).snapshot.reviewCount).toBe(1);
      } finally { await s.close(); }
    });
    it("withholds in-flight preview bytes when another authenticated request revokes the result during storage IO", async () => {
      const s = await privateLifecycle(database); let release = () => {};
      try {
        await publish(s); let started = () => {}; const entered = new Promise<void>(resolve => { started = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
        s.object.controls.before = async operation => { if (operation === "get") { started(); await gate; } };
        const mobile = s.mobile(), reading = mobile.controller.load(); await entered;
        try { await mobile.api.request(`/api/ai/private-results/${s.generationId}`, { method: "DELETE", auth: "required", replayPolicy: "never" }); }
        finally { release(); }
        await reading; expect(mobile.controller.getState()).toEqual({ phase: "unavailable", dataUri: null });
        expect((await s.adminClient.read(s.generationId, signal())).snapshot.reason).toBe("revoked");
      } finally { release(); await s.close(); }
    });
  });
}
