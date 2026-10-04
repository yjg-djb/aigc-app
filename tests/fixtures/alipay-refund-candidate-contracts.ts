import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, it } from "vitest";
import { createAlipayRefundBusinessFixture } from "./alipay-refund-business-contracts.ts";
import { createPostgresAlipayRefundCommandRepository } from "../../server/storage/postgres/alipay-refund-command-repository.ts";
import { createPostgresAlipayRefundOperationsRepository } from "../../server/storage/postgres/alipay-refund-operations-repository.ts";
import { createAlipayRefundCandidate } from "../../server/orchestration/alipay-refund-candidate.ts";
import { createAlipayRefundCandidateRoutes } from "../../server/api/routes/alipay-refund-candidate-routes.ts";

export function registerAlipayRefundCandidateContracts(...args: Parameters<typeof createAlipayRefundBusinessFixture>) {
  const setup = createAlipayRefundBusinessFixture(...args);
  async function ready(multipleFulfillments = false) {
    const sellerId = `2088${(BigInt(`0x${randomUUID().replaceAll("-", "").slice(0, 12)}`) % 1000000000000n).toString().padStart(12, "0")}`;
    const s = await setup("refund_only", 50, true, sellerId), merchantKey = `${s.options.appId}:${sellerId}`;
    if (multipleFulfillments) {
      await s.database.query("update order_fulfillments set subtotal=75 where id=$1::uuid", [s.fulfillmentId]);
      await s.database.query("update order_items set unit_price=75,line_total=75 where id=$1::uuid", [s.itemId]);
    }
    let elapsed = 0;
    // Only this synthetic fixture advances the DB scheduler clock; production has no injectable clock or shortened policy.
    const scheduledDatabase: typeof s.database = { ...s.database, run: operation => s.database.run(tx => operation({ query: ((sql: string, values?: readonly unknown[]) => tx.query(sql.replaceAll("clock_timestamp()", `(clock_timestamp()+interval '${elapsed} seconds')`), values)) as typeof tx.query })) };
    const operations = createPostgresAlipayRefundOperationsRepository(scheduledDatabase);
    const candidate = () => createAlipayRefundCandidate({ platform: s.platform, business: s.business, commands: createPostgresAlipayRefundCommandRepository(s.database), operations },
      { ...s.options, reason: "Synthetic refund", workerId: "synthetic-worker" });
    async function api(path: string, method: string, body: unknown = {}, key?: string) {
      const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method, headers: (key ? { "idempotency-key": key } : {}) }) as IncomingMessage;
      const response: { statusCode: number; payload?: unknown; setHeader(name: string, value: string): void; end(value?: string): void } = { statusCode: 0, setHeader() {}, end(value) { this.payload = value; } };
      await createAlipayRefundCandidateRoutes({ candidate: candidate(), authenticate: async () => s.principal, readJsonBody: async () => body, send(res, status, value) { res.statusCode = status; response.payload = value; } })({ req, res: response as unknown as ServerResponse, url: new URL(path, "https://merchant.example.test") });
      return response;
    }
    const prepare = async () => candidate().admin.prepare(s.principal, s.saleId, s.intent);
    async function secondRefund() {
      if (!multipleFulfillments) throw new Error("Synthetic multi-fulfillment setup required");
      const id = randomUUID(), storeId = randomUUID(), fulfillmentId = randomUUID(), ownerId = randomUUID();
      await s.database.query("insert into profiles(id,identity_subject,identity_issuer,display_name) values($1::uuid,$2,'synthetic-refund-scheduler','Synthetic second merchant')", [ownerId, ownerId]);
      await s.database.query("insert into account_roles(user_id,role,active,source) values($1::uuid,'merchant',true,'synthetic')", [ownerId]);
      await s.database.query(`insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at)
        values($1::uuid,$3::uuid,'Synthetic second store',$2,'merchant','active',now()+interval '1 year')`, [storeId, `cl-${storeId}`, ownerId]);
      await s.database.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1::uuid,$2::uuid,$3::uuid,'Synthetic second store','paid',25)", [fulfillmentId, s.orderId, storeId]);
      await s.database.query("insert into order_items(id,order_id,fulfillment_id,store_id,product_name,unit_price,quantity,line_total,price_version) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,'Synthetic second item',25,1,25,$5::uuid)", [randomUUID(), s.orderId, fulfillmentId, storeId, randomUUID()]);
      await s.database.query(`insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount)
        select $1::uuid,$2,order_id,$4::uuid,user_id,$5::uuid,'refund_only','approved_pending_refund','synthetic','Synthetic second refund',25,25 from after_sale_requests where id=$3::uuid`, [id, `ALCL-${id}`, s.saleId, fulfillmentId, storeId]);
      return candidate().admin.prepare(s.principal, id, randomUUID());
    }
    return { ...s, merchantKey, sellerId, operations, candidate, prepare, api, secondRefund, advance: (seconds: number) => { elapsed += seconds; } };
  }
  it("assembles admin preparation, scheduler dispatch, delayed original query and settlement", async () => {
    const s = await ready(), response = await s.api(`/api/admin/after-sales/${s.saleId}/alipay-refund`, "POST", {}, s.intent);
    const auth = response.payload as { refundId: string }; expect(response.statusCode).toBe(200); expect(s.calls).toEqual([]);
    expect((await s.candidate().scheduler.runOnce()).status).toBe("retry_wait");
    expect((await s.api(`/api/admin/alipay-refunds/${auth.refundId}/recheck`, "POST", { note: "Synthetic original refund recheck" }, randomUUID())).statusCode).toBe(202);
    s.advance(11); expect((await s.candidate().scheduler.runOnce()).status).toBe("completed");
    const read = await s.api(`/api/admin/alipay-refunds/${auth.refundId}`, "GET"); expect(read.payload).toMatchObject({ workStatus: "completed", amountMinor: 5000 });
    expect(s.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]); expect((await s.candidate().scheduler.runOnce()).status).toBe("idle");
  });
  it("persists retry delay and does not immediately query a processing refund again", async () => {
    const s = await ready(), auth = await s.prepare(); await s.candidate().scheduler.runOnce();
    const read = await s.candidate().admin.read(s.principal, auth.refundId);
    expect(read).toMatchObject({ workStatus: "retry_wait", attempt: 1 }); expect(Date.parse(read.nextAttemptAt!) > Date.now() + 20000).toBe(true);
    expect((await s.candidate().scheduler.runOnce()).status).toBe("idle"); expect(s.calls).toEqual(["alipay.trade.refund"]);
  });
  it("allows only one active lease under concurrent workers", async () => {
    const s = await ready(); await s.prepare();
    const leases = await Promise.all([s.operations.claim(s.merchantKey, "worker-a", 30), s.operations.claim(s.merchantKey, "worker-b", 30)]);
    expect(leases.filter(Boolean)).toHaveLength(1);
  });
  it("expires a crashed lease and rejects its stale completion", async () => {
    const s = await ready(); await s.prepare(); const first = (await s.operations.claim(s.merchantKey, "worker-a", 1))!;
    s.advance(2);
    const next = (await s.operations.claim(s.merchantKey, "worker-b", 30))!; expect(next.attempt).toBe(2);
    await expect(s.operations.finish(first, { status: "retry_wait", errorCode: null })).rejects.toMatchObject({ code: "ALIPAY_REFUND_LEASE_LOST" });
    await s.operations.finish(next, { status: "needs_review", errorCode: "SYNTHETIC_REVIEW" });
  });
  it("retains the permanent dispatch after an unknown POST and resumes with GET in a new candidate", async () => {
    const s = await ready(), auth = await s.prepare(); s.lose();
    expect(await s.candidate().scheduler.runOnce()).toMatchObject({ status: "retry_wait", errorCode: "ALIPAY_REFUND_OUTCOME_UNKNOWN" });
    await s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic lost response check"); s.advance(11);
    expect((await s.candidate().scheduler.runOnce()).status).toBe("completed"); expect(s.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]);
  });
  it("keeps unconfirmed queries pending without automatic refund resubmission", async () => {
    const s = await ready(), auth = await s.prepare(); await s.candidate().scheduler.runOnce(); s.state("REFUND_PROCESSING"); s.advance(11);
    await s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic abnormal query review");
    expect((await s.candidate().scheduler.runOnce()).status).toBe("retry_wait");
    expect((await s.candidate().scheduler.runOnce()).status).toBe("idle");
    expect((await s.candidate().admin.read(s.principal, auth.refundId)).refundStatus).toBe("processing"); expect(s.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]);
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
    await s.runner().run(auth.refundId); s.advance(11); await s.operations.claim(s.merchantKey, "active-worker", 30);
    await expect(s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic concurrent review")).rejects.toThrow();
  });
  it("enforces current database administrator authority for list, detail and recheck", async () => {
    const s = await ready(), auth = await s.prepare(); await s.database.query("update account_roles set active=false where user_id=$1::uuid", [s.adminId]);
    await expect(s.candidate().admin.list(s.principal)).rejects.toMatchObject({ code: "ALIPAY_REFUND_APPROVAL_UNAVAILABLE" });
    await expect(s.candidate().admin.read(s.principal, auth.refundId)).rejects.toMatchObject({ code: "ALIPAY_REFUND_APPROVAL_UNAVAILABLE" });
    await expect(s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic revoked admin")).rejects.toMatchObject({ code: "ALIPAY_REFUND_APPROVAL_UNAVAILABLE" });
  });
  it("scopes worker and administrator reads to the configured merchant", async () => {
    const s = await ready(), auth = await s.prepare();
    expect(await s.operations.claim("2021000000000001:2088009999999999", "foreign-worker", 30)).toBeNull();
    expect(await s.operations.list(s.adminId, "2021000000000001:2088009999999999", 50)).toEqual([]);
    await expect(s.operations.read(s.adminId, "2021000000000001:2088009999999999", auth.refundId)).rejects.toThrow();
  });
  it("redacts preparation, notification, lease and signing material from administrator output", async () => {
    const s = await ready(), auth = await s.prepare(); await s.operations.claim(s.merchantKey, "private-worker", 30);
    const read = await s.candidate().admin.read(s.principal, auth.refundId), text = JSON.stringify(read);
    expect(read.workStatus).toBe("leased"); for (const value of ["token", "workerId", "notifyUrl", "privateKey", "fingerprint", "transactionId"]) expect(text).not.toContain(value);
    expect((await s.candidate().admin.list(s.principal, 1))).toHaveLength(1);
  });
  it("places execution failure in review and does not block another refund for that merchant", async () => {
    const s = await ready(); await s.prepare(); await s.database.query("update account_roles set active=false where user_id=$1::uuid", [s.adminId]);
    expect((await s.candidate().scheduler.runOnce()).status).toBe("needs_review"); expect(s.calls).toEqual([]);
    const another = await setup("refund_only", 50, true, s.sellerId); const next = await another.prepare();
    expect((await s.operations.claim(s.merchantKey, "next-worker", 30))?.refundId).toBe(next.refundId);
  });
  it("ends automatic retries at the fixed budget while keeping explicit original-order review possible", async () => {
    const s = await ready(), auth = await s.prepare(); await s.runner().run(auth.refundId); s.advance(11);
    for (let attempt = 1; attempt <= 12; attempt++) {
      if (attempt > 1) await s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic retry budget fixture");
      const lease = (await s.operations.claim(s.merchantKey, "budget-worker", 30))!;
      await s.operations.finish(lease, { status: "retry_wait", errorCode: "ALIPAY_REFUND_QUERY_UNCONFIRMED" });
    }
    expect(await s.candidate().admin.read(s.principal, auth.refundId)).toMatchObject({ workStatus: "needs_review", attempt: 12, errorCode: "ALIPAY_REFUND_RETRY_BUDGET_EXHAUSTED" });
    expect(await s.operations.claim(s.merchantKey, "budget-worker", 30)).toBeNull();
    await s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic explicit original review");
    expect((await s.operations.claim(s.merchantKey, "manual-worker", 30))!.attempt).toBe(13);
  });
  it("manual review cannot bypass the ten-second first-query floor", async () => {
    const s = await ready(), auth = await s.prepare(); await s.candidate().scheduler.runOnce();
    await s.candidate().admin.recheck(s.principal, auth.refundId, randomUUID(), "Synthetic early original query");
    expect((await s.candidate().scheduler.runOnce()).status).toBe("idle");
    const operation = await s.candidate().admin.read(s.principal, auth.refundId);
    expect(Date.parse(operation.nextAttemptAt!) > Date.now() + 8000).toBe(true);
    s.advance(11); expect((await s.candidate().scheduler.runOnce()).status).toBe("completed");
    expect(s.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]);
  });
  it("holds a second refund of the same payment until the persisted send interval expires", async () => {
    const s = await ready(true), auth = await s.prepare(), second = await s.secondRefund();
    const lease = (await s.operations.claim(s.merchantKey, "first-worker", 30))!; expect(lease.refundId).toBe(auth.refundId);
    await s.runner().run(auth.refundId); await s.operations.finish(lease, { status: "retry_wait", errorCode: null });
    expect(await s.operations.claim(s.merchantKey, "second-worker", 30)).toBeNull();
    s.advance(4); expect((await s.operations.claim(s.merchantKey, "second-worker", 30))?.refundId).toBe(second.refundId);
  });
  it("concurrent workers cannot lease two distinct refunds of one payment", async () => {
    const s = await ready(true); await s.prepare(); await s.secondRefund();
    const leases = await Promise.all([s.operations.claim(s.merchantKey, "worker-a", 30), s.operations.claim(s.merchantKey, "worker-b", 30)]);
    expect(leases.filter(Boolean)).toHaveLength(1);
    expect(await s.operations.claim(s.merchantKey, "worker-c", 30)).toBeNull();
  });
  it("skips a blocked payment and claims another payment for the same merchant", async () => {
    const s = await ready(true); await s.prepare(); await s.secondRefund(); await s.operations.claim(s.merchantKey, "first-worker", 30);
    const other = await setup("refund_only", 50, true, s.sellerId), auth = await other.prepare();
    expect((await s.operations.claim(s.merchantKey, "other-worker", 30))?.refundId).toBe(auth.refundId);
  });
  it("cannot checkpoint completed work before authoritative business settlement", async () => {
    const s = await ready(), auth = await s.prepare(), lease = (await s.operations.claim(s.merchantKey, "worker", 30))!;
    await expect(s.operations.finish(lease, { status: "completed", errorCode: null })).rejects.toMatchObject({ code: "ALIPAY_REFUND_OPERATION_CONFLICT" });
    expect((await s.candidate().admin.read(s.principal, auth.refundId)).workStatus).toBe("leased");
  });
  it("scopes the same seller to the configured application as well", async () => {
    const s = await ready(), auth = await s.prepare(), foreign = `2021000000000002:${s.sellerId}`;
    expect(await s.operations.list(s.adminId, foreign, 50)).toEqual([]); expect(await s.operations.claim(foreign, "worker", 30)).toBeNull();
    await expect(s.operations.read(s.adminId, foreign, auth.refundId)).rejects.toMatchObject({ code: "ALIPAY_REFUND_OPERATION_NOT_FOUND" });
  });
}
