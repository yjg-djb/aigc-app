import { parallelPostgresUrl } from "../fixtures/parallel-postgres-url.ts";
// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createPhysicalCommerceCandidate, type PhysicalCommerceCandidate, type PhysicalCommerceCandidateOptions } from "../../server/orchestration/physical-commerce-candidate.ts";
import { createPhysicalCommerceCandidateRoutes } from "../../server/api/routes/physical-commerce-candidate-routes.ts";
import { physicalCommerceRepositories } from "../fixtures/physical-commerce-candidate.ts";
import { createWechatpayCandidateFixture } from "../fixtures/wechatpay-candidate.ts";
import { createAlipayCandidateFixture } from "../fixtures/alipay-candidate.ts";
import { createWechatpayRefundBusinessFixture } from "../fixtures/wechatpay-refund-business-contracts.ts";
import { createAlipayRefundBusinessFixture } from "../fixtures/alipay-refund-business-contracts.ts";
import { createPhysicalCommerceCandidateScheduler } from "../../server/orchestration/physical-commerce-candidate-scheduler.ts";
import { paymentFingerprint } from "../../server/context/payment.ts";
import { createPostgresPhysicalCommercePaymentRepository } from "../../server/storage/postgres/physical-commerce-candidate-payment-repository.ts";
import { registerAlipayServerRuntimeContracts } from "../fixtures/alipay-server-runtime-contracts.ts";

const databaseUrl = process.env.PHYSICAL_D_DATABASE_URL ?? parallelPostgresUrl("physical-commerce", process.env);
const suite = databaseUrl ? describe : describe.skip;
const principal: IdentityPrincipal = { accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic-d", email: null, displayName: "Synthetic D", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] };
const other = { ...principal, accountId: randomUUID(), subject: randomUUID() };
let database: Database, server: Server, endpoint: string, candidate: PhysicalCommerceCandidate, admin: IdentityPrincipal;
let repositories: ReturnType<typeof physicalCommerceRepositories>, options: PhysicalCommerceCandidateOptions;
let wx: ReturnType<typeof createWechatpayCandidateFixture>, ali: ReturnType<typeof createAlipayCandidateFixture>;
const storeId = randomUUID();
async function order() {
  const orderId = randomUUID(), fulfillmentId = randomUUID();
  await database.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,payment_due_at)
    values($1::uuid,$2,$3::uuid,'pending_payment','unpaid',100,100,'CNY',$4::uuid,$5,now()+interval '30 minutes')`, [orderId, `D-${orderId}`, principal.accountId, randomUUID(), "c".repeat(64)]);
  await database.query(`insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1::uuid,$2::uuid,$3::uuid,'Synthetic D','pending_payment',100)`, [fulfillmentId, orderId, storeId]);
  return { orderId, fulfillmentId };
}
async function call(path: string, method = "GET", body?: unknown, key?: string, token = "owner") {
  const response = await fetch(endpoint + path, { method, headers: { authorization: `Bearer ${token}`, ...(key ? { "idempotency-key": key } : {}), "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  expect(response.headers.get("cache-control")).toContain("no-store");
  return { status: response.status, data: await response.json() };
}
suite.sequential("physical commerce isolated PG and loopback HTTP (synthetic providers)", () => {
  registerAlipayServerRuntimeContracts(() => ({ database, databaseUrl: databaseUrl!, principal, other, repository: repositories.payments, storeId }), order);
  beforeAll(async () => {
    database = createPostgresDatabase({ connectionString: databaseUrl!, applicationName: "physical-d-c255", maxConnections: 6 });
    await applyPostgresMigrations(database, postgresSchemaMigrations);
    repositories = physicalCommerceRepositories(database);
    await repositories.payments.ensurePrincipal(principal); await repositories.payments.ensurePrincipal(other);
    await database.query(`insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'Synthetic D',$3,'merchant','active',now()+interval '1 year')`, [storeId, principal.accountId, `d-${storeId}`]);
    wx = createWechatpayCandidateFixture(); ali = createAlipayCandidateFixture();
    options = { enabled: true, wechatpay: { ...wx.options, refundNotifyUrl: "https://merchant.example.test/api/payments/refunds/provider-events/wechatpay", reason: "Synthetic refund", workerId: "physical-d-wx" }, alipay: { ...ali.options, reason: "Synthetic refund", workerId: "physical-d-ali" } };
    candidate = createPhysicalCommerceCandidate(repositories, options)!;
    server = createServer(async (req, res) => {
      const route = createPhysicalCommerceCandidateRoutes({ candidate, authenticate: async () => {
        if (req.headers.authorization === "Bearer owner") return principal;
        if (req.headers.authorization === "Bearer other") return other;
        if (req.headers.authorization === "Bearer admin" && admin) return admin;
        throw Object.assign(new Error("Synthetic unauthorized"), { statusCode: 401 });
      }, readJsonBody: async () => { const chunks = []; for await (const chunk of req) chunks.push(chunk); return JSON.parse(Buffer.concat(chunks).toString()); }, send: (response, status, value) => { response.statusCode = status; response.setHeader("content-type", "application/json"); response.end(JSON.stringify(value)); } });
      try { if (!await route({ req, res, url: new URL(req.url!, "http://localhost") })) { res.statusCode = 404; res.end("{}"); } }
      catch (error) { const details = error as { statusCode?: number; code?: string }; res.statusCode = details.statusCode ?? 500; res.end(JSON.stringify({ code: details.code ?? "ERROR" })); }
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); if (!address || typeof address === "string") throw new Error("Missing loopback address"); endpoint = `http://127.0.0.1:${address.port}`;
  }, 60000);
  afterAll(async () => { if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); await database?.close(); });

  it("is disabled by default without reading dependencies or environment", () => {
    const trap = new Proxy(repositories, { get() { throw new Error("Disabled IO"); } });
    expect(createPhysicalCommerceCandidate(trap)).toBeNull(); expect(createPhysicalCommerceCandidate(trap, { ...options, enabled: false })).toBeNull();
  });
  it.each(["wechatpay", "alipay"] as const)("same HTTP endpoint creates, recovers and queries %s with original bindings", async provider => {
    const { orderId } = await order(), key = randomUUID(), path = `/api/orders/${orderId}`;
    expect((await call(`${path}/payment-intents`, "POST", { provider, amountMinor: 1 }, key)).status).toBe(201);
    const before = await call(`${path}/payment-intents/by-idempotency/${key}/app-action`);
    expect(before).toMatchObject({ status: 200, data: { status: "ready", action: { type: `${provider}_app` } } });
    candidate = createPhysicalCommerceCandidate(physicalCommerceRepositories(database), options)!;
    expect((await call(`${path}/payment-intents`, "POST", { provider }, key)).status).toBe(200);
    expect((await call(`${path}/payment-intents/by-idempotency/${key}`)).data).toMatchObject({ provider, amountMinor: 10000 });
    const wrong = provider === "wechatpay" ? "alipay" : "wechatpay";
    expect((await call(`${path}/payment-intents/by-idempotency/${key}/${wrong}-app-action`))).toMatchObject({ status: 409, data: { code: "PHYSICAL_COMMERCE_PROVIDER_MISMATCH" } });
    expect((await call(`${path}/payment-intents`, "POST", { provider: wrong }, randomUUID())).status).toBe(409);
    expect((await call(`${path}/payment-intents/by-idempotency/${key}/app-action`, "GET", undefined, undefined, "other")).status).toBe(404);
    expect((await call(`${path}/payment/refresh`, "POST", {})).data).toMatchObject({ order: { paymentStatus: "paid" }, gateway: { providers: ["wechatpay", "alipay"] } });
    expect((await call(`${path}/payment/refresh`, "POST", {})).status).toBe(200);
    expect((await call(`${path}/payment-intents`, "POST", { provider }, key))).toMatchObject({ status: 200, data: { order: { paymentStatus: "paid" } } });
    expect((await database.query(`select count(*)::int as count from commerce_outbox where event_key like 'payment.confirmed:%' and payload->'data'->>'order_id'=$1`, [orderId])).rows[0]?.count).toBe(1);
  });
  it("rejects unknown providers and wrong accounts before channel IO", async () => {
    const { orderId } = await order(), count = wx.calls.length + ali.calls.length;
    expect((await call(`/api/orders/${orderId}/payment-intents`, "POST", { provider: "unknown" }, randomUUID())).status).toBe(409);
    expect((await call(`/api/orders/${orderId}/payment-intents`, "POST", { provider: "wechatpay" }, randomUUID(), "other")).status).toBe(404);
    expect(wx.calls.length + ali.calls.length).toBe(count);
  });
  it("concurrent different-channel creates serialize to one original attempt", async () => {
    const { orderId } = await order();
    const responses = await Promise.all(["wechatpay", "alipay"].map(provider => call(`/api/orders/${orderId}/payment-intents`, "POST", { provider }, randomUUID())));
    expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
    expect((await repositories.payments.authority(principal.accountId, orderId))?.attempts).toHaveLength(1);
  });
  it("unknown WeChat send is not resent after restart and never falls back to Alipay", async () => {
    const { orderId } = await order(), key = randomUUID(), count = wx.calls.length, aliCount = ali.calls.length;
    wx.losePost(); expect((await call(`/api/orders/${orderId}/payment-intents`, "POST", { provider: "wechatpay" }, key)).status).toBe(502);
    candidate = createPhysicalCommerceCandidate(physicalCommerceRepositories(database), options)!;
    expect((await call(`/api/orders/${orderId}/payment-intents`, "POST", { provider: "wechatpay" }, key)).status).toBe(200);
    expect(wx.calls.length).toBe(count + 1); expect(ali.calls.length).toBe(aliCount);
    expect((await repositories.payments.authority(principal.accountId, orderId))?.order.paymentStatus).toBe("unpaid");
  });
  it.each(["wechatpay", "alipay"] as const)("explicit %s notification verifies original bytes and acknowledges durable collection only", async provider => {
    wx = createWechatpayCandidateFixture(); ali = createAlipayCandidateFixture();
    options = { ...options, wechatpay: { ...options.wechatpay, ...wx.options }, alipay: { ...options.alipay, ...ali.options } };
    candidate = createPhysicalCommerceCandidate(repositories, options)!;
    const { orderId } = await order(), key = randomUUID();
    await call(`/api/orders/${orderId}/payment-intents`, "POST", { provider }, key);
    const attempt = await repositories.payments.intentByIdempotencyKey(principal.accountId, orderId, key);
    const notification = (provider === "wechatpay" ? wx : ali).notification(attempt!.id.replaceAll("-", ""));
    const headers = Object.fromEntries(Object.entries(notification.headers).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    const send = (body: Buffer) => fetch(`${endpoint}/api/payments/provider-events/${provider}`, { method: "POST", body: new Uint8Array(body), headers });
    expect((await send(Buffer.concat([notification.rawBody, Buffer.from("tampered")]))).status).toBeGreaterThanOrEqual(400);
    expect((await repositories.payments.authority(principal.accountId, orderId))?.order.paymentStatus).toBe("unpaid");
    for (let index = 0; index < 2; index++) {
      const result = await send(notification.rawBody); expect(result.status).toBe(200);
      if (provider === "alipay") expect(await result.text()).toBe("success"); else expect(await result.json()).toMatchObject({ accepted: true });
    }
    expect((await call(`/api/orders/${orderId}/payment/refresh`, "POST", {})).data.order.paymentStatus).toBe("paid");
    expect((await database.query("select count(*)::int as count from commerce_outbox where event_key=$1", [`payment.confirmed:${attempt!.id}`])).rows[0]?.count).toBe(1);
  });
  it.each(["wechatpay", "alipay"] as const)("unified refund entry resolves original %s and rejects wrong channel and revoked admin", async provider => {
    const context = () => ({ database, repository: repositories.payments, userId: principal.accountId, storeId });
    const fixture = provider === "wechatpay" ? await createWechatpayRefundBusinessFixture(context, order)() : await createAlipayRefundBusinessFixture(context, order)();
    admin = fixture.principal;
    const wrong = provider === "wechatpay" ? "alipay" : "wechatpay";
    expect((await call(`/api/admin/after-sales/${fixture.saleId}/${wrong}-refund`, "POST", {}, fixture.intent, "admin")).status).toBe(409);
    expect((await call(`/api/admin/after-sales/${fixture.saleId}/physical-refund`, "POST", {}, fixture.intent)).status).toBe(403);
    const prepared = await call(`/api/admin/after-sales/${fixture.saleId}/physical-refund`, "POST", {}, fixture.intent, "admin");
    expect(prepared.status).toBe(200);
    const refundId = prepared.data.refundId;
    expect((await call(`/api/admin/after-sales/${fixture.saleId}/physical-refund`, "POST", {}, fixture.intent, "admin")).data).toMatchObject({ refundId, replayed: true });
    expect((await call(`/api/admin/physical-refunds/${refundId}`, "GET", undefined, undefined, "admin")).status).toBe(200);
    expect((await call(`/api/admin/${wrong}-refunds/${refundId}`, "GET", undefined, undefined, "admin")).status).toBeGreaterThanOrEqual(400);
    await database.query("update platform_admin_role_assignments set status='revoked',revoked_at=now() where user_id=$1", [admin.accountId]);
    expect((await call(`/api/admin/physical-refunds/${refundId}`, "GET", undefined, undefined, "admin")).data).toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    expect((await call(`/api/admin/after-sales/${fixture.saleId}/physical-refund`, "POST", {}, fixture.intent, "admin")).data).toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    await database.query("update platform_admin_role_assignments set status='active',revoked_at=null where user_id=$1", [admin.accountId]);
    await database.query("update account_roles set active=false where user_id=$1::uuid", [admin.accountId]);
    expect((await call(`/api/admin/physical-refunds/${refundId}`, "GET", undefined, undefined, "admin")).status).toBe(403);
    expect(fixture.calls).toEqual([]);
  });
  it("merchant-scoped collection jobs isolate claim failure, preserve foreign jobs and recover originals in a fresh scheduler", async () => {
    wx = createWechatpayCandidateFixture(); ali = createAlipayCandidateFixture();
    options = { ...options, wechatpay: { ...options.wechatpay, ...wx.options }, alipay: { ...options.alipay, ...ali.options } };
    candidate = createPhysicalCommerceCandidate(repositories, options)!;
    const targets = [];
    for (const provider of ["wechatpay", "alipay"] as const) {
      const target = await order(), key = randomUUID();
      await call(`/api/orders/${target.orderId}/payment-intents`, "POST", { provider }, key);
      targets.push({ ...target, payment: (await repositories.payments.intentByIdempotencyKey(principal.accountId, target.orderId, key))! });
    }
    const foreign = await order(), key = randomUUID(), fingerprint = paymentFingerprint({ orderId: foreign.orderId, provider: "wechatpay" });
    const reserved = await repositories.payments.reserveIntent(principal.accountId, foreign.orderId, { provider: "wechatpay" }, key, fingerprint);
    await repositories.payments.completeIntent(principal.accountId, reserved.attempt.id, key, fingerprint, { provider: "wechatpay", providerPaymentId: `1999999999:${reserved.attempt.id.replaceAll("-", "")}`, clientAction: {}, expiresAt: reserved.order.paymentDueAt });
    // Only this task's isolated DB. Put unrelated synthetic work in the future for exact job assertions.
    await database.query("update payment_query_jobs set next_attempt_at=now()+interval '1 day' where status in('scheduled','retry_wait')");
    await database.query("update payment_query_jobs set next_attempt_at=now()-interval '1 minute' where payment_id=any($1::uuid[])", [[...targets.map(target => target.payment.id), reserved.attempt.id]]);
    await database.query("update payment_query_jobs set status='leased',lease_owner='synthetic-dead-process',lease_until=now()-interval '1 minute',attempt_count=1 where payment_id=$1::uuid", [targets[0]!.payment.id]);
    const broken = createPhysicalCommerceCandidate({ ...repositories, claimOriginalQueryJob: (...args) => {
      if (args[2].includes("wechatpay")) throw new Error("Synthetic DB claim unavailable"); return repositories.claimOriginalQueryJob(...args);
    } }, options)!;
    const failed = await createPhysicalCommerceCandidateScheduler(broken, { workerId: "d-claim-failure" })!.runOnce();
    expect(failed.results[0]!.status).toBe("rejected");
    expect(failed.results[1]).toMatchObject({ status: "fulfilled", value: { outcome: "succeeded" } });
    const resumed = createPhysicalCommerceCandidate(physicalCommerceRepositories(database), options)!;
    const cycle = await createPhysicalCommerceCandidateScheduler(resumed, { workerId: "d-restarted" })!.runOnce();
    expect(cycle.results[0]).toMatchObject({ status: "fulfilled", value: { outcome: "succeeded" } });
    expect((await database.query("select attempt_count,status from payment_query_jobs where payment_id=$1::uuid", [targets[0]!.payment.id])).rows[0]).toEqual({ attempt_count: 2, status: "completed" });
    expect((await database.query("select attempt_count,status from payment_query_jobs where payment_id=$1::uuid", [reserved.attempt.id])).rows[0]).toEqual({ attempt_count: 0, status: "scheduled" });
    for (const target of targets) expect((await repositories.payments.authority(principal.accountId, target.orderId))?.order.paymentStatus).toBe("paid");
  });
  it("both refunds survive unknown sends and scheduler restart, query only original refunds and settle exactly once", async () => {
    const context = () => ({ database, repository: repositories.payments, userId: principal.accountId, storeId });
    const merchantId = `19${Date.now().toString().slice(-8)}`, sellerId = `2088${Date.now().toString().slice(-12)}`;
    const wf = await createWechatpayRefundBusinessFixture(context, order)("cancel_refund", 100, true, merchantId);
    const af = await createAlipayRefundBusinessFixture(context, order)("cancel_refund", 100, true, sellerId);
    const refundOptions: PhysicalCommerceCandidateOptions = { enabled: true,
      wechatpay: { ...options.wechatpay, ...wf.options, refundNotifyUrl: wf.options.notifyUrl },
      alipay: { ...options.alipay, ...af.options },
    };
    let elapsed = 0;
    // Advance only the isolated fixture scheduler clock; retain real production wait policies.
    const scheduled: Database = { ...database, run: operation => database.run(tx => operation({
      query: ((sql: string, values?: readonly unknown[]) => tx.query(sql.replaceAll("clock_timestamp()", `(clock_timestamp()+interval '${elapsed} seconds')`), values)) as typeof tx.query,
    })) };
    const fresh = () => createPhysicalCommerceCandidate(physicalCommerceRepositories(scheduled), refundOptions)!;
    candidate = fresh();
    admin = wf.principal; const wa = await call(`/api/admin/after-sales/${wf.saleId}/physical-refund`, "POST", {}, wf.intent, "admin");
    admin = af.principal; const aa = await call(`/api/admin/after-sales/${af.saleId}/physical-refund`, "POST", {}, af.intent, "admin");
    expect([wa.status, aa.status]).toEqual([200, 200]);
    wf.lose(); af.lose();
    const first = await createPhysicalCommerceCandidateScheduler(candidate, { workerId: "d-refund-first" })!.runOnce();
    expect(first.results.slice(2).map(result => result.value)).toEqual([
      expect.objectContaining({ refundId: wa.data.refundId, status: "retry_wait" }), expect.objectContaining({ refundId: aa.data.refundId, status: "retry_wait" }),
    ]);
    // No receipt from either synthetic POST is treated as success or permission to send again.
    expect(await wf.stock()).toBe(10); expect(await af.stock()).toBe(10);
    elapsed = 40; wf.state("SUCCESS"); candidate = fresh();
    const second = await createPhysicalCommerceCandidateScheduler(candidate, { workerId: "d-refund-restarted" })!.runOnce();
    expect(second.results.slice(2).map(result => result.value)).toEqual([
      expect.objectContaining({ refundId: wa.data.refundId, status: "completed" }), expect.objectContaining({ refundId: aa.data.refundId, status: "completed" }),
    ]);
    await createPhysicalCommerceCandidateScheduler(fresh(), { workerId: "d-refund-replay" })!.runOnce();
    expect(wf.calls).toEqual(["POST", "GET"]); expect(af.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]);
    for (const [fixture, refundId] of [[wf, wa.data.refundId], [af, aa.data.refundId]] as const) {
      expect(await fixture.stock()).toBe(11);
      expect((await database.query("select count(*)::int as count from store_settlement_entries where payment_refund_id=$1::uuid", [refundId])).rows[0]?.count).toBe(2);
      expect((await database.query("select status from payment_refunds where id=$1::uuid", [refundId])).rows[0]?.status).toBe("succeeded");
      admin = fixture.principal;
      expect((await call(`/api/admin/physical-refunds/${refundId}`, "GET", undefined, undefined, "admin")).data.workStatus).toBe("completed");
    }
  });
  it("original reservation binds app.account_id before owned row access in exactly one transaction executor", async () => {
    const target = await order(); let runs = 0, bound = false;
    const traced: Database = { ...database, run: operation => { runs++; return database.run(tx => operation({
      query: (async (sql: string, values?: readonly unknown[]) => {
        if (sql.startsWith("select id from orders")) {
          const scope = (await tx.query<{ account: string }>("select current_setting('app.account_id',true) as account")).rows[0];
          expect(scope?.account).toBe(principal.accountId); bound = true;
        }
        return tx.query(sql, values);
      }) as typeof tx.query,
    })); } };
    const repo = createPostgresPhysicalCommercePaymentRepository(traced, { deploymentScope: "synthetic-d-scope", providerCode: "unconfigured" });
    const key = randomUUID(), input = { provider: "wechatpay" }, fingerprint = paymentFingerprint({ orderId: target.orderId, ...input });
    await repo.reserveOriginalIntent(principal.accountId, target.orderId, input, key, fingerprint);
    expect(runs).toBe(1); expect(bound).toBe(true);
    await database.query("update payments set status='failed',failure_code='SYNTHETIC_TERMINAL' where order_id=$1::uuid", [target.orderId]);
    await expect(repo.reserveOriginalIntent(principal.accountId, target.orderId, { provider: "alipay" }, randomUUID(), "a".repeat(64))).rejects.toMatchObject({ code: "PHYSICAL_COMMERCE_NEW_INTENT_POLICY_REQUIRED" });
  });
});
