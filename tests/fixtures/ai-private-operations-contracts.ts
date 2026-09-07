import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createPrivateRecoveryApi } from "../../src/app/features/admin/privateRecoveryApi";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database } from "../../server/core/database.ts";
import { assessGenerationSafety, generationAttemptFence } from "../../server/context/ai-generation.ts";
import { captureAgentSubmission } from "../../server/context/creative-agent-submission.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { aiPrivateOperationsCandidateMigration } from "../../server/storage/postgres/ai-private-operations-candidate.ts";
import { createPostgresPrivateOperationsRepository } from "../../server/storage/postgres/ai-private-operations-repository.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresAgentSubmissionRepository } from "../../server/storage/postgres/creative-agent-submission-repository.ts";
import { createPostgresPrivateRecoveryRepository } from "../../server/storage/postgres/ai-private-recovery-repository.ts";
import { createPrivateOperationsService } from "../../server/orchestration/ai-private-operations-service.ts";
import { createPrivateOperationsCandidateRoutes } from "../../server/api/routes/ai-private-operations-candidate-routes.ts";

export function registerAiPrivateOperationsContracts() {
  const url = process.env.TEST_DATABASE_URL;
  (url ? describe : describe.skip).sequential("private recovery operations and snapshot reviews", () => {
    let database: Database;
    const actor = (role: IdentityPrincipal["role"] = "admin"): IdentityPrincipal => ({ accountId: randomUUID(), subject: randomUUID(), issuer: "https://synthetic.invalid", email: null, displayName: "Synthetic operations", avatarUrl: null, role, assuranceLevel: "aal2", authenticationMethods: [] });
    const admin = actor(), scope = "c".repeat(64);
    beforeAll(async () => { database = createPostgresDatabase({ connectionString: url! }); await applyPostgresMigrations(database, [...postgresSchemaMigrations, aiPrivateOperationsCandidateMigration]); await createPostgresAiGenerationRepository(database).ensurePrincipal(admin); });
    afterAll(async () => { await database?.close(); });
    const repository = () => createPostgresPrivateOperationsRepository(database), service = (value = scope) => createPrivateOperationsService(repository(), value);
    async function seed(bound = true) {
      const owner = actor("consumer"), id = randomUUID(), projectId = randomUUID(), taskId = randomUUID();
      const scoped: Database = { query: (sql, params) => database.query(sql, params), run: operation => database.run(tx => operation({ query: (sql, params) => tx.query(sql.replace("where status='queued' and available_at", `where id='${id}'::uuid and status='queued' and available_at`), params) })), health: () => database.health(), close: () => database.close() };
      const generation = createPostgresAiGenerationRepository(scoped); await generation.ensurePrincipal(owner);
      await generation.admit(owner.accountId, { id, kind: "product", prompt: "private prompt must not leak", input: {}, fingerprint: "d".repeat(64), priceVersion: "synthetic-review", estimatedCredits: 1, provider: "contract", model: "synthetic", mode: "live", safety: assessGenerationSafety({}) });
      await database.query("update ai_generation_jobs set project_id=$2::uuid where id=$1::uuid", [id, projectId]);
      const job = await generation.claimNext("review-original", 300), fence = generationAttemptFence(job!, "review-original"); await generation.markProviderInvoked(fence);
      const submissions = createPostgresAgentSubmissionRepository(database);
      await submissions.prepare(fence, captureAgentSubmission(scope, owner.accountId, { project_id: projectId, idempotency_key: randomUUID(), creative: { text: "private original command" } }));
      const claim = await submissions.claim(fence, scope); if (bound) await submissions.bind(owner.accountId, id, claim.dispatchToken!, taskId); else await submissions.markUnknown(owner.accountId, id, claim.dispatchToken!);
      return { id, owner, fence, taskId, submissions };
    }
    it("lists and paginates redacted operations without omitting the undiscovered queue", async () => {
      const items = await Promise.all([seed(), seed(), seed()]); const first = await service().list(admin, 2), second = await service().list(admin, 2, first.nextCursor);
      expect(first.items).toHaveLength(2); expect(second.items).toHaveLength(1); expect(new Set([...first.items, ...second.items].map(i => i.snapshot.generationId))).toEqual(new Set(items.map(i => i.id)));
      const serialized = JSON.stringify(first); for (const field of ["requestBody", "requestFingerprint", "objectKey", "private prompt", "private original command", "dispatchToken"]) expect(serialized).not.toContain(field);
      expect(first.items[0]?.snapshot).toMatchObject({ reason: "lease_active", recoveryState: null, objectPresence: "not_checked" });
    });
    it("records an authenticated API review against the exact snapshot without changing generation or credits", async () => {
      const s = await seed(), app = service(), before = await app.read(admin, s.id), key = randomUUID(); let payload: unknown;
      const route = createPrivateOperationsCandidateRoutes({ operations: app, authenticate: async () => admin, readJsonBody: async () => ({ revision: before.revision, note: "核对原任务后等待上游证据补充" }), send: (_res, _code, value) => { payload = value; } });
      await route({ req: { method: "POST", headers: { "idempotency-key": key } } as unknown as IncomingMessage, res: { setHeader() {} } as unknown as ServerResponse, url: new URL(`https://synthetic.invalid/api/admin/ai-private-recovery/${s.id}/reviews`) });
      expect(payload).toMatchObject({ replayed: false, review: { generationId: s.id, revision: before.revision } });
      const after = await app.read(admin, s.id); expect(after.snapshot.reviewCount).toBe(1); expect(after.reviews).toHaveLength(1); expect(after.snapshot.generationStatus).toBe("processing"); expect(after.snapshot.recoveryState).toBeNull();
      expect((await database.query("select lifetime_charged_credits,reserved_credits from ai_credit_accounts where user_id=$1::uuid", [s.owner.accountId])).rows[0]).toEqual({ lifetime_charged_credits: 0, reserved_credits: 1 });
    });
    it("replays a committed review after snapshot changes without another note", async () => {
      const s = await seed(), app = service(), item = await app.read(admin, s.id), key = randomUUID(), note = "已经核对原任务，等待后续处理";
      const first = await app.review(admin, s.id, key, item.revision, note), replay = await service().review(admin, s.id, key, item.revision, note);
      expect(replay).toEqual({ ...first, replayed: true }); expect((await app.read(admin, s.id)).snapshot.reviewCount).toBe(1);
      await expect(app.review(admin, s.id, key, item.revision, note + "不同内容")).rejects.toMatchObject({ code: "AI_PRIVATE_REVIEW_IDEMPOTENCY_CONFLICT" });
    });
    it("rejects stale snapshots after authoritative observation changes", async () => {
      const s = await seed(), app = service(), item = await app.read(admin, s.id);
      await s.submissions.recordObservation(s.fence, scope, { taskId: s.taskId, status: "processing", providerStatus: "processing", result: null, error: null, createdAt: null, updatedAt: null });
      await expect(app.review(admin, s.id, randomUUID(), item.revision, "核对原任务的旧状态快照内容")).rejects.toMatchObject({ code: "AI_PRIVATE_REVIEW_SNAPSHOT_CHANGED" }); expect((await app.read(admin, s.id)).reviews).toHaveLength(0);
    });
    it("accepts only one concurrent review of a snapshot", async () => {
      const s = await seed(), item = await service().read(admin, s.id);
      const outcomes = await Promise.allSettled([service().review(admin, s.id, randomUUID(), item.revision, "第一名管理员核对原始任务"), service().review(admin, s.id, randomUUID(), item.revision, "第二名管理员核对原始任务")]);
      expect(outcomes.filter(r => r.status === "fulfilled")).toHaveLength(1); expect((await service().read(admin, s.id)).snapshot.reviewCount).toBe(1);
    });
    it("rechecks administrator role in the database despite a stale signed principal", async () => {
      const s = await seed(), stale = actor(); await createPostgresAiGenerationRepository(database).ensurePrincipal(stale); await database.query("update account_roles set active=false where user_id=$1::uuid and role='admin'", [stale.accountId]);
      await expect(service().read(stale, s.id)).rejects.toMatchObject({ statusCode: 403 }); await expect(service().list(stale)).rejects.toMatchObject({ statusCode: 403 });
    });
    it("isolates configured upstream scopes on both read and review", async () => {
      const s = await seed(), item = await service().read(admin, s.id), other = service("e".repeat(64));
      expect((await other.list(admin)).items).toEqual([]); await expect(other.read(admin, s.id)).rejects.toMatchObject({ statusCode: 404 }); await expect(other.review(admin, s.id, randomUUID(), item.revision, "核对其他范围的原任务需要拒绝")).rejects.toMatchObject({ statusCode: 404 });
    });
    it("reports a missing original task explicitly and preserves its unresolved state after review", async () => {
      const s = await seed(false), app = service(), item = await app.read(admin, s.id); expect(item.snapshot.reason).toBe("original_task_missing");
      await app.review(admin, s.id, randomUUID(), item.revision, "需要补充原幂等键查询合同与证据"); expect((await app.read(admin, s.id)).snapshot).toMatchObject({ reason: "original_task_missing", generationStatus: "processing" });
    });
    it("shows durable retry waiting instead of claiming an object is missing", async () => {
      const s = await seed(); await database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1::uuid", [s.id]);
      // A unique scope is unnecessary here: other fixture jobs retain their active leases.
      const recovery = createPostgresPrivateRecoveryRepository(database), claim = await recovery.claimNext(scope, "review-recovery", 60); expect(claim?.generationId).toBe(s.id);
      await recovery.finish(claim!, "retry_wait"); expect((await service().read(admin, s.id)).snapshot).toMatchObject({ reason: "retry_wait", objectPresence: "not_checked", recoveryState: "retry_wait" });
    });
    it.each(["update ai_private_recovery_reviews set note='篡改已经写入的复核证据'", "delete from ai_private_recovery_reviews"])("protects recorded review evidence: %s", async sql => {
      const s = await seed(), app = service(), item = await app.read(admin, s.id); const saved = await app.review(admin, s.id, randomUUID(), item.revision, "已经核对原始状态并留下记录");
      await expect(database.query(sql + " where id=$1::uuid", [saved.review.reviewId])).rejects.toThrow(/AI_PRIVATE_REVIEW_IMMUTABLE/u);
    });
    async function clientFixture() {
      const s = await seed(), token = "synthetic-private-review-token", requests: { method: string; key: string | null; body: unknown }[] = [];
      let current = true, lose = false;
      const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = new URL(String(input), "https://synthetic.invalid"), headers = new Headers(init?.headers);
        if (!url.pathname.startsWith("/api/admin/ai-private-recovery")) throw Error("Unexpected candidate IO");
        expect(headers.get("authorization")).toBe(`Bearer ${token}`);
        const body: unknown = init?.body ? JSON.parse(String(init.body)) : null; requests.push({ method: init?.method ?? "GET", key: headers.get("idempotency-key"), body });
        let status = 200, payload: unknown; const responseHeaders = new Headers();
        const route = createPrivateOperationsCandidateRoutes({ operations: service(), authenticate: async () => admin, readJsonBody: async () => body, send: (_res, code, value) => { status = code; payload = value; } });
        try { await route({ req: { method: init?.method ?? "GET", headers: Object.fromEntries(headers) } as IncomingMessage, res: { setHeader: (name: string, value: string) => responseHeaders.set(name, value) } as unknown as ServerResponse, url }); }
        catch (cause) { if (!cause || typeof cause !== "object" || !("statusCode" in cause)) throw cause; status = Number(cause.statusCode); payload = { code: "code" in cause ? cause.code : null, message: "Synthetic candidate error" }; }
        if (lose && init?.method === "POST") { lose = false; throw Error("Synthetic lost response after committed review"); }
        return new Response(JSON.stringify(payload), { status, headers: responseHeaders });
      });
      return { ...s, requests, client: createPrivateRecoveryApi({ accessToken: token, isCurrent: () => current }, admin.accountId), close: () => transport.mockRestore(), lose: () => { lose = true; }, revoke: () => { current = false; } };
    }
    it("connects the strict administrator client to candidate routes and the real review repository", async () => {
      const s = await clientFixture(); try {
        const signal = new AbortController().signal, page = await s.client.list(null, signal); expect(page.items.length).toBeGreaterThan(0);
        const item = await s.client.read(s.id, signal); const receipt = await s.client.review({ generationId: s.id, key: randomUUID(), revision: item.revision, note: "通过真实客户端核对原任务状态" }, signal);
        expect(receipt.actorId).toBe(admin.accountId); expect((await s.client.read(s.id, signal)).snapshot.reviewCount).toBe(1);
      } finally { s.close(); }
    });
    it("retries the exact client command after a committed receipt is lost", async () => {
      const s = await clientFixture(); try {
        const signal = new AbortController().signal, item = await s.client.read(s.id, signal), command = { generationId: s.id, key: randomUUID(), revision: item.revision, note: "原记录回执丢失后使用原操作重试" };
        s.lose(); await expect(s.client.review(command, signal)).rejects.toThrow(); await s.client.review(command, signal);
        const writes = s.requests.filter(r => r.method === "POST"); expect(writes[0]).toEqual(writes[1]); expect((await s.client.read(s.id, signal)).snapshot.reviewCount).toBe(1);
      } finally { s.close(); }
    });
    it("delivers authoritative snapshot conflicts to the client without writing stale notes", async () => {
      const s = await clientFixture(); try {
        const signal = new AbortController().signal, item = await s.client.read(s.id, signal); await service().review(admin, s.id, randomUUID(), item.revision, "另一名操作人员已经核对该状态");
        await expect(s.client.review({ generationId: s.id, key: randomUUID(), revision: item.revision, note: "旧页面不能向新状态追加复核记录" }, signal)).rejects.toMatchObject({ code: "AI_PRIVATE_REVIEW_SNAPSHOT_CHANGED", status: 409 });
        expect((await s.client.read(s.id, signal)).snapshot.reviewCount).toBe(1);
      } finally { s.close(); }
    });
    it("rejects client requests after its original administrator session ends", async () => {
      const s = await clientFixture(); try { s.revoke(); await expect(s.client.read(s.id, new AbortController().signal)).rejects.toThrow(); expect(s.requests).toHaveLength(0); } finally { s.close(); }
    });
    it("rejects a forged SQL snapshot even for a database administrator record", async () => {
      const s = await seed(); await expect(database.query(`insert into ai_private_recovery_reviews(id,generation_id,actor_id,scope_hash,idempotency_key,request_fingerprint,snapshot_hash,snapshot,note)
        values($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,repeat('a',64),repeat('b',64),'{}','伪造状态证据必须拒绝写入')`, [randomUUID(), s.id, admin.accountId, scope, randomUUID()])).rejects.toThrow(/AI_PRIVATE_REVIEW_SNAPSHOT_CHANGED/u);
    });
  });
}
