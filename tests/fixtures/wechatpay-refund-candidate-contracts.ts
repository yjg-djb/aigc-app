import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, it } from "vitest";
import { createWechatpayRefundBusinessFixture } from "./wechatpay-refund-business-contracts.ts";
import { createWechatpayRefundNotificationFixture } from "./wechatpay-refund-notification.ts";
import { createPostgresWechatpayRefundCommandRepository } from "../../server/storage/postgres/wechatpay-refund-command-repository.ts";
import { createPostgresWechatpayRefundNotificationRepository } from "../../server/storage/postgres/wechatpay-refund-notification-repository.ts";
import { createPostgresWechatpayRefundOperationsRepository } from "../../server/storage/postgres/wechatpay-refund-operations-repository.ts";
import { createWechatpayRefundCandidate } from "../../server/orchestration/wechatpay-refund-candidate.ts";
import { createWechatpayRefundCandidateRoutes } from "../../server/api/routes/wechatpay-refund-candidate-routes.ts";

export function registerWechatpayRefundCandidateContracts(...args: Parameters<typeof createWechatpayRefundBusinessFixture>) {
  const setup = createWechatpayRefundBusinessFixture(...args);
  async function ready() {
    const merchantId = `19${BigInt(`0x${randomUUID().replaceAll("-", "").slice(0, 16)}`)}`;
    const s = await setup("refund_only", 50, true, merchantId), f = createWechatpayRefundNotificationFixture(s.options.now!(), merchantId, "PUB_KEY_ID_3000000002");
    const operations = createPostgresWechatpayRefundOperationsRepository(s.database);
    const candidate = () => createWechatpayRefundCandidate({ platform: s.platform, business: s.business, commands: createPostgresWechatpayRefundCommandRepository(s.database), notifications: createPostgresWechatpayRefundNotificationRepository(s.database), operations },
      { ...s.options, trustedKeys: [...s.options.trustedKeys, ...f.options.trustedKeys], apiV3Key: f.options.apiV3Key, reason: "Synthetic refund", workerId: "synthetic-worker" });
    async function api(path: string, method: string, body: unknown = {}, key?: string, raw?: ReturnType<typeof f.request>) {
      const req = Object.assign(Readable.from([raw?.rawBody ?? Buffer.from(JSON.stringify(body))]), { method, headers: raw?.headers ?? (key ? { "idempotency-key": key } : {}) }) as IncomingMessage;
      const response: { statusCode: number; payload?: unknown; setHeader(name: string, value: string): void; end(value?: string): void } = { statusCode: 0, setHeader() {}, end(value) { this.payload = value; } };
      await createWechatpayRefundCandidateRoutes({ candidate: candidate(), authenticate: async () => s.principal, readJsonBody: async () => body, send(res, status, value) { res.statusCode = status; response.payload = value; } })({ req, res: response as unknown as ServerResponse, url: new URL(path, "https://merchant.example.test") });
      return response;
    }
    const prepare = async () => candidate().admin.prepare(s.principal, s.saleId, s.intent);
    return { ...s, merchantId, f, operations, candidate, prepare, api };
  }
  it("assembles admin preparation, scheduler POST, callback receipt and original query settlement", async () => {
    const s = await ready(), response = await s.api(`/api/admin/after-sales/${s.saleId}/wechatpay-refund`, "POST", {}, s.intent);
    const auth = response.payload as { refundId: string }; expect(response.statusCode).toBe(200); expect(s.calls).toEqual([]);
    expect((await s.candidate().scheduler.runOnce()).status).toBe("retry_wait");
    const raw = s.f.request({ out_trade_no: s.paymentId.replaceAll("-", ""), out_refund_no: auth.refundId.replaceAll("-", ""), refund_id: `R${s.saleId.replaceAll("-", "").slice(0, 30)}` });
    expect((await s.api("/api/payments/refunds/provider-events/wechatpay", "POST", {}, undefined, raw)).statusCode).toBe(204);
    expect((await s.api(`/api/admin/wechatpay-refunds/${auth.refundId}/recheck`, "POST", { note: "Synthetic original refund recheck" }, randomUUID())).statusCode).toBe(202);
    s.state("SUCCESS"); expect((await s.candidate().scheduler.runOnce()).status).toBe("completed");
    const read = await s.api(`/api/admin/wechatpay-refunds/${auth.refundId}`, "GET"); expect(read.payload).toMatchObject({ workStatus: "completed", amountMinor: 5000 });
    expect(s.calls).toEqual(["POST", "GET"]); expect((await s.candidate().scheduler.runOnce()).status).toBe("idle");
  });
  it("persists retry delay and does not immediately query a processing refund again", async () => {
    const s = await ready(), auth = await s.prepare(); await s.candidate().scheduler.runOnce();
    const read = await s.candidate().admin.read(s.principal, auth.refundId);
    expect(read).toMatchObject({ workStatus: "retry_wait", attempt: 1 }); expect(Date.parse(read.nextAttemptAt!) > Date.now() + 20000).toBe(true);
    expect((await s.candidate().scheduler.runOnce()).status).toBe("idle"); expect(s.calls).toEqual(["POST"]);
  });
  it("allows only one active lease under concurrent workers", async () => {
    const s = await ready(); await s.prepare();
    const leases = await Promise.all([s.operations.claim(s.merchantId, "worker-a", 30), s.operations.claim(s.merchantId, "worker-b", 30)]);
    expect(leases.filter(Boolean)).toHaveLength(1);
  });
  it("expires a crashed lease and rejects its stale completion", async () => {
    const s = await ready(); await s.prepare(); const first = (await s.operations.claim(s.merchantId, "worker-a", 1))!;
    await s.database.query("select pg_sleep(1.05)");
    const next = (await s.operations.claim(s.merchantId, "worker-b", 30))!; expect(next.attempt).toBe(2);
    await expect(s.operations.finish(first, { status: "retry_wait", errorCode: null })).rejects.toMatchObject({ code: "WECHATPAY_REFUND_LEASE_LOST" });
    await s.operations.finish(next, { status: "needs_review", errorCode: "SYNTHETIC_REVIEW" });
  });
  it("retains the permanent dispatch after an unknown POST and resumes with GET in a new candidate", async () => {
    const s = await ready(), auth = await s.prepare(); s.lose();
    expect(await s.candidate().scheduler.runOnce()).toMatchObject({ status: "retry_wait", errorCode: "WECHATPAY_REFUND_OUTCOME_UNKNOWN" });
    await s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic lost response check"); s.state("SUCCESS");
    expect((await s.candidate().scheduler.runOnce()).status).toBe("completed"); expect(s.calls).toEqual(["POST", "GET"]);
  });
  it("holds abnormal refunds for explicit original-order review without automatic resubmission", async () => {
    const s = await ready(), auth = await s.prepare(); await s.candidate().scheduler.runOnce(); s.state("ABNORMAL");
    await s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic abnormal query review");
    expect((await s.candidate().scheduler.runOnce()).status).toBe("needs_review");
    expect((await s.candidate().scheduler.runOnce()).status).toBe("idle");
    expect((await s.candidate().admin.read(s.principal, auth.refundId)).refundStatus).toBe("processing"); expect(s.calls).toEqual(["POST", "GET"]);
  });
  it("deduplicates manual recheck and rejects changed notes with the same key", async () => {
    const s = await ready(), auth = await s.prepare(); await s.candidate().scheduler.runOnce(); const key = randomUUID();
    const first = await s.candidate().admin.recheck(s.principal, auth.refundId, key, "Synthetic authorized check");
    expect(first.replayed).toBe(false); expect((await s.candidate().admin.recheck(s.principal, auth.refundId, key, "Synthetic authorized check")).replayed).toBe(true);
    await expect(s.candidate().admin.recheck(s.principal, auth.refundId, key, "Synthetic changed reason")).rejects.toMatchObject({ code: "AFTER_SALE_IDEMPOTENCY_CONFLICT" });
  });
  it("does not permit manual recheck to dispatch an unstarted refund or replace a live lease", async () => {
    const s = await ready(), auth = await s.prepare();
    await expect(s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic unstarted review")).rejects.toThrow();
    await s.runner().run(auth.refundId); await s.operations.claim(s.merchantId, "active-worker", 30);
    await expect(s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic concurrent review")).rejects.toThrow();
  });
  it("enforces current database administrator authority for list, detail and recheck", async () => {
    const s = await ready(), auth = await s.prepare(); await s.database.query("update account_roles set active=false where user_id=$1::uuid", [s.adminId]);
    await expect(s.candidate().admin.list(s.principal)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_APPROVAL_UNAVAILABLE" });
    await expect(s.candidate().admin.read(s.principal, auth.refundId)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_APPROVAL_UNAVAILABLE" });
    await expect(s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic revoked admin")).rejects.toMatchObject({ code: "WECHATPAY_REFUND_APPROVAL_UNAVAILABLE" });
  });
  it("scopes worker and administrator reads to the configured merchant", async () => {
    const s = await ready(), auth = await s.prepare();
    expect(await s.operations.claim("1900999999", "foreign-worker", 30)).toBeNull();
    expect(await s.operations.list(s.adminId, "1900999999", 50)).toEqual([]);
    await expect(s.operations.read(s.adminId, "1900999999", auth.refundId)).rejects.toThrow();
  });
  it("redacts preparation, notification, lease and signing material from administrator output", async () => {
    const s = await ready(), auth = await s.prepare(); await s.operations.claim(s.merchantId, "private-worker", 30);
    const read = await s.candidate().admin.read(s.principal, auth.refundId), text = JSON.stringify(read);
    expect(read.workStatus).toBe("leased"); for (const value of ["token", "workerId", "notifyUrl", "privateKey", "fingerprint", "transactionId"]) expect(text).not.toContain(value);
    expect((await s.candidate().admin.list(s.principal, 1))).toHaveLength(1);
  });
  it("places execution failure in review and does not block another refund for that merchant", async () => {
    const s = await ready(); await s.prepare(); await s.database.query("update account_roles set active=false where user_id=$1::uuid", [s.adminId]);
    expect((await s.candidate().scheduler.runOnce()).status).toBe("needs_review"); expect(s.calls).toEqual([]);
    const another = await setup("refund_only", 50, true, s.merchantId); const next = await another.prepare();
    expect((await s.operations.claim(s.merchantId, "next-worker", 30))?.refundId).toBe(next.refundId);
  });
  it("ends automatic retries at the fixed budget while keeping explicit original-order review possible", async () => {
    const s = await ready(), auth = await s.prepare(); await s.runner().run(auth.refundId);
    for (let attempt = 1; attempt <= 12; attempt++) {
      if (attempt > 1) await s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic retry budget fixture");
      const lease = (await s.operations.claim(s.merchantId, "budget-worker", 30))!;
      await s.operations.finish(lease, { status: "retry_wait", errorCode: "WECHATPAY_REFUND_QUERY_UNCONFIRMED" });
    }
    expect(await s.candidate().admin.read(s.principal, auth.refundId)).toMatchObject({ workStatus: "needs_review", attempt: 12, errorCode: "WECHATPAY_REFUND_RETRY_BUDGET_EXHAUSTED" });
    expect(await s.operations.claim(s.merchantId, "budget-worker", 30)).toBeNull();
    await s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic explicit original review");
    expect((await s.operations.claim(s.merchantId, "manual-worker", 30))!.attempt).toBe(13);
  });
}
