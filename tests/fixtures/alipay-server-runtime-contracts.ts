import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { PaymentRepository } from "../../server/context/payment.ts";
import { createAlipayServerRuntime } from "../../server/candidates/alipay-server-runtime.ts";
import { createAlipayCandidateFixture } from "./alipay-candidate.ts";
import { alipayAppKeys, alipayPlatformKeys } from "./alipay-app.ts";
import { alipayNotification, alipayNotificationFields } from "./alipay-notification.ts";
import { createAlipayRefundBusinessFixture } from "./alipay-refund-business-contracts.ts";
import { isolatedProcessEnvironment } from "../../scripts/postgres-verification-policy.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { createStripeRefundGateway } from "../../server/engines/refund-gateway.ts";
import { createAfterSalesRoutes } from "../../server/api/routes/after-sales-routes.ts";
import { normalizeAfterSaleAction } from "../../server/context/after-sales.ts";
import { createPostgresAlipayRefundBusinessRepository } from "../../server/storage/postgres/alipay-refund-business-repository.ts";
import { captureAlipayRefundPolicy } from "../../server/orchestration/alipay-refund-policy.ts";
import { assertOperationAuthority, assertOperationProof, decodeOperationProof, decodeOperationRequest, operationFingerprint, type OperationCommand } from "../../src/app/features/after-sales/operationsContract.ts";

type Context = { database: Database; databaseUrl: string; principal: IdentityPrincipal; other: IdentityPrincipal; repository: PaymentRepository; storeId: string };
const seller = () => `2088${Date.now().toString().slice(-8)}${Math.floor(Math.random() * 10000).toString().padStart(4, "0")}`;
async function waitFor(check: () => boolean | Promise<boolean>) { await expect.poll(check, { timeout: 10000, interval: 50 }).toBe(true); }
async function host(context: Context, merchant: Parameters<typeof createAlipayServerRuntime>[0]["merchant"], admin?: IdentityPrincipal,
  controls: { readonly pollMs?: number; readonly discardActionResponse?: boolean } = {}) {
  let discardActionResponse = controls.discardActionResponse ?? false;
  const server = createServer(async (req, res) => {
    try { const request = { req, res, url: new URL(req.url!, "http://localhost") }; if (!await runtime.dispatch(request) && !await afterSales(request)) { res.statusCode = 404; res.end("{}"); } }
    catch (error) { const detail = error as { statusCode?: number; code?: string }; res.statusCode = detail.statusCode ?? 500; res.end(JSON.stringify({ code: detail.code })); }
  });
  const runtime = createAlipayServerRuntime({ database: context.database, merchant, workerId: `ali-${randomUUID()}`, pollMs: controls.pollMs ?? 100,
    alerts: { deploymentScope: "synthetic-server", providerCode: "unconfigured" },
    authenticate: async req => {
      if (req.headers.authorization === "Bearer owner") return context.principal;
      if (req.headers.authorization === "Bearer other") return context.other;
      if (req.headers.authorization === "Bearer admin" && admin) return admin;
      throw Object.assign(new Error("Synthetic unauthorized"), { statusCode: 401 });
    },
    readJsonBody: async req => { const chunks = []; for await (const chunk of req) chunks.push(chunk); return JSON.parse(Buffer.concat(chunks).toString()); },
    send: (res, status, body) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); },
  });
  const afterSales = createAfterSalesRoutes({
    service: createAfterSalesService(createPostgresAfterSalesRepository(context.database), createStripeRefundGateway({}),
      createPostgresPlatformGovernanceRepository(context.database), runtime.refundActions),
    authenticate: async req => {
      if (req.headers.authorization === "Bearer owner") return context.principal;
      if (req.headers.authorization === "Bearer admin" && admin) return admin;
      throw Object.assign(new Error("Synthetic unauthorized"), { statusCode: 401 });
    },
    readJsonBody: async req => { const chunks = []; for await (const chunk of req) chunks.push(chunk); return JSON.parse(Buffer.concat(chunks).toString()); },
    send: (res, status, body) => {
      if (discardActionResponse && status === 200 && res.req.url?.endsWith("/actions")) { discardActionResponse = false; res.destroy(); return; }
      res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body));
    },
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); if (!address || typeof address === "string") throw new Error("No loopback port");
  const origin = `http://127.0.0.1:${address.port}`;
  let closing: Promise<void> | undefined;
  return { runtime, origin, async call(path: string, method = "GET", body?: unknown, key?: string, actor = "owner") {
    const response = await fetch(origin + path, { method, headers: { authorization: `Bearer ${actor}`, "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, data: await response.json() };
  }, close() { return closing ??= (async () => { await runtime.stop(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); })(); } };
}

export function registerAlipayServerRuntimeContracts(context: () => Context, order: () => Promise<{ orderId: string; fulfillmentId: string }>) {
  const prepareCommand: OperationCommand = { action: "prepare_refund", note: "Synthetic platform queue refund", approvedAmount: null, evidence: {}, logistics: {} };
  const setupAction = async (collect = true, amount = 100, controls: Parameters<typeof host>[3] = {}) => {
    const c = context(), fixture = await createAlipayRefundBusinessFixture(() => ({ ...c, userId: c.principal.accountId }), order)("cancel_refund", amount, collect, seller());
    const merchant = { ...fixture.options, notifyUrl: "https://candidate.example.test/api/payments/provider-events/alipay" };
    return { c, fixture, merchant, h: await host(c, merchant, fixture.principal, controls), path: `/api/admin/after-sales/${fixture.saleId}` };
  };
  it("Alipay generic after-sale actions preserve exact operation proof without Stripe configuration", async () => {
    const c = context(), fixture = await createAlipayRefundBusinessFixture(() => ({ ...c, userId: c.principal.accountId }), order)("cancel_refund", 100, true, seller());
    const h = await host(c, { ...fixture.options, notifyUrl: "https://candidate.example.test/api/payments/provider-events/alipay" }, fixture.principal, { pollMs: 60000 });
    try {
      h.runtime.startWorkers(); await waitFor(() => h.runtime.snapshot().workerReady);
      const path = `/api/admin/after-sales/${fixture.saleId}`, key = randomUUID();
      const command: OperationCommand = { action: "prepare_refund", note: "Synthetic platform queue refund", approvedAmount: null, evidence: {}, logistics: {} };
      const original = decodeOperationRequest((await h.call(path, "GET", undefined, undefined, "admin")).data, fixture.saleId);
      const response = await h.call(`${path}/actions`, "POST", { ...command, idempotency_key: key }, key, "admin");
      expect(response.status).toBe(200);
      const receipt = decodeOperationRequest(response.data, fixture.saleId);
      const proofResponse = await h.call(`${path}/action-receipts/${key}`, "GET", undefined, undefined, "admin");
      expect(proofResponse.status).toBe(200);
      const proof = decodeOperationProof(proofResponse.data), fingerprint = await operationFingerprint("platform", fixture.saleId, command, key);
      assertOperationProof(proof, fixture.saleId, key, fingerprint, command);
      assertOperationAuthority(original, receipt, proof, decodeOperationRequest((await h.call(path, "GET", undefined, undefined, "admin")).data, fixture.saleId));
      const events = (await c.database.query("select action,note,evidence from after_sale_events where request_id=$1::uuid and actor_id=$2::uuid", [fixture.saleId, fixture.adminId])).rows;
      expect(events).toEqual([{ action: "prepare_refund", note: command.note, evidence: {} }]);
      const refunds = (await c.database.query("select id,provider from payment_refunds where after_sale_id=$1::uuid", [fixture.saleId])).rows;
      expect(refunds).toHaveLength(1); expect(refunds[0]?.provider).toBe("alipay");
      expect((await c.database.query("select id from payment_refund_commands where refund_id=$1::uuid", [refunds[0]?.id])).rows).toHaveLength(0);
      expect(fixture.calls).toEqual([]); expect(await fixture.stock()).toBe(10);
      expect((await h.call(`${path}/actions`, "POST", { ...command, note: "Changed platform note", idempotency_key: key }, key, "admin")).status).toBe(409);
      expect((await h.call(`${path}/actions`, "POST", { ...command, idempotency_key: key }, key, "admin")).status).toBe(200);
    } finally { await h.close(); }
  });

  it("Alipay generic action recovers a lost HTTP receipt and retains its original proof after full refund", async () => {
    const { c, fixture, merchant, path, h } = await setupAction(true, 100, { pollMs: 60000, discardActionResponse: true });
    let resumed: Awaited<ReturnType<typeof host>> | undefined;
    const key = randomUUID(), payload = { ...prepareCommand, idempotency_key: key };
    try {
      h.runtime.startWorkers(); await waitFor(() => h.runtime.snapshot().workerReady);
      const original = decodeOperationRequest((await h.call(path, "GET", undefined, undefined, "admin")).data);
      await expect(h.call(`${path}/actions`, "POST", payload, key, "admin")).rejects.toThrow();
      expect(fixture.calls).toEqual([]);
      const replay = await h.call(`${path}/actions`, "POST", payload, key, "admin"); expect(replay.status).toBe(200);
      const proof = decodeOperationProof((await h.call(`${path}/action-receipts/${key}`, "GET", undefined, undefined, "admin")).data);
      const fingerprint = await operationFingerprint("platform", fixture.saleId, prepareCommand, key);
      assertOperationProof(proof, fixture.saleId, key, fingerprint, prepareCommand);
      await h.close();
      let elapsed = 0;
      const scheduled: Database = { ...c.database, run: operation => c.database.run(tx => operation({ query: (sql, values) => tx.query(sql.replaceAll("clock_timestamp()", `(clock_timestamp()+interval '${elapsed} seconds')`), values) })) };
      fixture.lose(); resumed = await host({ ...c, database: scheduled }, merchant, fixture.principal);
      resumed.runtime.startWorkers();
      await waitFor(() => fixture.calls.length === 1);
      elapsed = 40;
      await waitFor(async () => (await c.database.query("select status from after_sale_requests where id=$1::uuid", [fixture.saleId])).rows[0]?.status === "refund_confirmed");
      expect(fixture.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]);
      expect(await fixture.stock()).toBe(11);
      expect((await resumed.call(`${path}/actions`, "POST", payload, key, "admin")).status).toBe(200);
      expect(decodeOperationProof((await resumed.call(`${path}/action-receipts/${key}`, "GET", undefined, undefined, "admin")).data)).toEqual(proof);
      assertOperationAuthority(original, decodeOperationRequest(replay.data), proof, decodeOperationRequest((await resumed.call(path, "GET", undefined, undefined, "admin")).data));
      const refundId = (await c.database.query("select id from payment_refunds where after_sale_id=$1::uuid", [fixture.saleId])).rows[0]?.id;
      expect((await c.database.query("select id from store_settlement_entries where payment_refund_id=$1::uuid", [refundId])).rows).toHaveLength(2);
      expect((await c.database.query("select refund_id from payment_refund_inventory_effects where refund_id=$1::uuid", [refundId])).rows).toHaveLength(1);
      expect((await c.database.query("select id from after_sale_events where request_id=$1::uuid and action='prepare_refund'", [fixture.saleId])).rows).toHaveLength(1);
    } finally { await h.close(); await resumed?.close(); }
  });

  it.each(["generic-first", "dedicated-first"] as const)("Alipay generic and dedicated authorization cannot reuse the same key: %s", async first => {
    const { c, fixture, path, h } = await setupAction(true, 100, { pollMs: 60000 });
    try {
      h.runtime.startWorkers(); await waitFor(() => h.runtime.snapshot().workerReady);
      const key = randomUUID(), generic = () => h.call(`${path}/actions`, "POST", { ...prepareCommand, idempotency_key: key }, key, "admin");
      const dedicated = () => h.call(`${path}/alipay-refund`, "POST", {}, key, "admin");
      expect((await (first === "generic-first" ? generic() : dedicated())).status).toBe(200);
      expect((await (first === "generic-first" ? dedicated() : generic()))).toMatchObject({ status: 409, data: { code: "AFTER_SALE_IDEMPOTENCY_CONFLICT" } });
      expect((await c.database.query("select id from payment_refunds where after_sale_id=$1::uuid", [fixture.saleId])).rows).toHaveLength(1);
      expect(fixture.calls).toEqual([]);
    } finally { await h.close(); }
  });

  it("Alipay generic and dedicated different-key requests serialize into one refund", async () => {
    const { c, fixture, path, h } = await setupAction(true, 100, { pollMs: 60000 });
    try {
      h.runtime.startWorkers(); await waitFor(() => h.runtime.snapshot().workerReady);
      const key = randomUUID(), responses = await Promise.all([
        h.call(`${path}/actions`, "POST", { ...prepareCommand, idempotency_key: key }, key, "admin"),
        h.call(`${path}/alipay-refund`, "POST", {}, randomUUID(), "admin"),
      ]);
      expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
      expect((await c.database.query("select id from payment_refunds where after_sale_id=$1::uuid", [fixture.saleId])).rows).toHaveLength(1);
      expect((await c.database.query("select id from after_sale_events where request_id=$1::uuid and action='prepare_refund'", [fixture.saleId])).rows).toHaveLength(1);
      expect(fixture.calls).toEqual([]); expect(await fixture.stock()).toBe(10);
    } finally { await h.close(); }
  });

  it("Alipay generic authorization fails closed during worker outage without inventing a receipt", async () => {
    const { c, fixture, path, h } = await setupAction();
    try {
      const key = randomUUID();
      expect(await h.call(`${path}/actions`, "POST", { ...prepareCommand, idempotency_key: key }, key, "admin")).toMatchObject({ status: 503, data: { code: "ALIPAY_WORKER_NOT_READY" } });
      expect((await h.call(`${path}/action-receipts/${key}`, "GET", undefined, undefined, "admin")).status).toBe(404);
      expect((await c.database.query("select id from payment_refunds where after_sale_id=$1::uuid", [fixture.saleId])).rows).toHaveLength(0);
      expect(fixture.calls).toEqual([]);
    } finally { await h.close(); }
  });

  it.each(["missing-fact", "excess-amount", "wrong-merchant"] as const)("Alipay generic authorization rolls back every receipt and refund for %s", async failure => {
    const { c, fixture, merchant, path, h } = await setupAction(failure !== "missing-fact", failure === "excess-amount" ? 101 : 100, { pollMs: 60000 });
    let selected = h;
    try {
      if (failure === "missing-fact") {
        await c.database.query("update payments set status='succeeded' where id=$1::uuid", [fixture.paymentId]);
        await c.database.query("update orders set payment_status='paid' where id=$1::uuid", [fixture.orderId]);
      }
      if (failure === "wrong-merchant") { await h.close(); selected = await host(c, { ...merchant, sellerId: seller() }, fixture.principal, { pollMs: 60000 }); }
      selected.runtime.startWorkers(); await waitFor(() => selected.runtime.snapshot().workerReady);
      const key = randomUUID(), response = await selected.call(`${path}/actions`, "POST", { ...prepareCommand, idempotency_key: key }, key, "admin");
      expect(response.status).toBe(409);
      expect((await c.database.query("select id from payment_refunds where after_sale_id=$1::uuid", [fixture.saleId])).rows).toHaveLength(0);
      expect((await c.database.query("select response_id from after_sale_idempotency where actor_id=$1::uuid and idempotency_key=$2::uuid", [fixture.adminId, key])).rows).toHaveLength(0);
      expect((await c.database.query("select status from after_sale_requests where id=$1::uuid", [fixture.saleId])).rows[0]?.status).toBe("approved_pending_refund");
      expect(fixture.calls).toEqual([]); expect(await fixture.stock()).toBe(10);
    } finally { await h.close(); if (selected !== h) await selected.close(); }
  });

  it("Alipay generic original-key replay and proof recheck revoked finance permissions", async () => {
    const { c, fixture, path, h } = await setupAction(true, 100, { pollMs: 60000 });
    try {
      h.runtime.startWorkers(); await waitFor(() => h.runtime.snapshot().workerReady);
      const key = randomUUID(), payload = { ...prepareCommand, idempotency_key: key };
      expect((await h.call(`${path}/actions`, "POST", payload, key, "admin")).status).toBe(200);
      expect((await h.call(`${path}/action-receipts/${key}`, "GET", undefined, undefined, "owner")).status).toBe(403);
      await c.database.query("update platform_admin_role_assignments set status='revoked',revoked_at=now() where user_id=$1::uuid", [fixture.adminId]);
      expect(await h.call(`${path}/actions`, "POST", payload, key, "admin")).toMatchObject({ status: 403, data: { code: "PLATFORM_PERMISSION_DENIED" } });
      expect((await h.call(`${path}/action-receipts/${key}`, "GET", undefined, undefined, "admin")).status).toBe(403);
      expect((await c.database.query("select id from payment_refunds where after_sale_id=$1::uuid", [fixture.saleId])).rows).toHaveLength(1);
      expect(fixture.calls).toEqual([]);
    } finally { await h.close(); }
  });

  it("Alipay generic retry cannot replace the original refund or invoke a second money POST", async () => {
    const { c, fixture, path, h } = await setupAction(true, 100, { pollMs: 60000 });
    try {
      h.runtime.startWorkers(); await waitFor(() => h.runtime.snapshot().workerReady);
      const key = randomUUID();
      expect((await h.call(`${path}/actions`, "POST", { ...prepareCommand, idempotency_key: key }, key, "admin")).status).toBe(200);
      const retryKey = randomUUID();
      expect((await h.call(`${path}/actions`, "POST", { ...prepareCommand, action: "retry_refund", idempotency_key: retryKey }, retryKey, "admin")).status).toBe(409);
      expect((await c.database.query("select id from payment_refunds where after_sale_id=$1::uuid", [fixture.saleId])).rows).toHaveLength(1);
      expect((await c.database.query("select response_id from after_sale_idempotency where actor_id=$1::uuid and idempotency_key=$2::uuid", [fixture.adminId, retryKey])).rows).toHaveLength(0);
      expect(fixture.calls).toEqual([]);
    } finally { await h.close(); }
  });

  it("Alipay-only active HTTP query first confirms collection without a callback or worker query", async () => {
    const c = context(), fixture = createAlipayCandidateFixture(), target = await order(), key = randomUUID(), path = `/api/orders/${target.orderId}`;
    const h = await host(c, { ...fixture.options, sellerId: seller() }, undefined, { pollMs: 60000 });
    try {
      h.runtime.startWorkers(); await waitFor(() => h.runtime.snapshot().workerReady);
      expect((await h.call(`${path}/payment-intents`, "POST", { provider: "alipay" }, key)).status).toBe(201);
      expect(fixture.calls).toEqual([]);
      expect((await h.call(`${path}/payment`)).data.order.paymentStatus).toBe("unpaid");
      expect((await h.call(`${path}/payment/refresh`, "POST", {})).data.order).toMatchObject({ status: "paid", paymentStatus: "paid" });
      expect(fixture.calls).toHaveLength(1);
      expect((await c.database.query("select verification_method,outcome,signature_verified from payment_provider_events where order_id=$1::uuid", [target.orderId])).rows).toEqual([{ verification_method: "provider_query", outcome: "succeeded", signature_verified: true }]);
      expect((await c.database.query("select status from order_fulfillments where id=$1::uuid", [target.fulfillmentId])).rows[0]?.status).toBe("paid");
      expect((await h.call(`${path}/payment/refresh`, "POST", {})).data.order.paymentStatus).toBe("paid");
      expect(fixture.calls).toHaveLength(1);
      expect((await c.database.query("select id from commerce_outbox where event_key like 'payment.confirmed:%' and payload->'data'->>'order_id'=$1", [target.orderId])).rows).toHaveLength(1);
    } finally { await h.close(); }
  });

  it.each(["missing", "prepared-tampered", "action-tampered"] as const)("Alipay generic proof and replay reject %s persisted evidence without repair", async fault => {
    const { c, fixture, merchant, path, h } = await setupAction(true, 100, { pollMs: 60000 });
    let faultyHost: Awaited<ReturnType<typeof host>> | undefined;
    try {
      h.runtime.startWorkers(); await waitFor(() => h.runtime.snapshot().workerReady);
      const key = randomUUID(), payload = { ...prepareCommand, idempotency_key: key };
      expect((await h.call(`${path}/actions`, "POST", payload, key, "admin")).status).toBe(200);
      const proof = (await h.call(`${path}/action-receipts/${key}`, "GET", undefined, undefined, "admin")).data;
      await h.close();
      // Fault injection affects only the SELECT result from the real PG proof join.
      // No immutable journal row or trigger is changed to manufacture the failure.
      const corrupted: Database = { ...c.database, run: operation => c.database.run(tx => operation({ query: (async (sql: string, values?: readonly unknown[]) => {
        const result = await tx.query(sql, values);
        if (!sql.includes("a.metadata->'input' as input")) return result;
        return { ...result, rows: fault === "missing" ? [] : result.rows.map(row => fault === "prepared-tampered"
          ? { ...row, prepared: { ...(row.prepared as Record<string, unknown>), refundId: randomUUID() } }
          : { ...row, input: { ...(row.input as Record<string, unknown>), note: "Changed persisted note" } }) };
      }) as QueryExecutor["query"] })) };
      faultyHost = await host({ ...c, database: corrupted }, merchant, fixture.principal, { pollMs: 60000 });
      expect((await faultyHost.call(`${path}/action-receipts/${key}`, "GET", undefined, undefined, "admin")).status).toBe(404);
      await expect(createPostgresAlipayRefundBusinessRepository(corrupted).authorizeAction!(fixture.adminId, fixture.saleId,
        normalizeAfterSaleAction(payload, key), captureAlipayRefundPolicy(merchant, "实物商品售后退款"))).rejects.toMatchObject({ code: "REFUND_COMMAND_RECEIPT_INCOMPLETE" });
      expect((await createAfterSalesService(createPostgresAfterSalesRepository(c.database), createStripeRefundGateway({}), fixture.platform)
        .getActionReceipt(fixture.principal, "platform", fixture.saleId, key))).toEqual(proof);
      expect((await c.database.query("select id from payment_refunds where after_sale_id=$1::uuid", [fixture.saleId])).rows).toHaveLength(1);
      expect((await c.database.query("select id from after_sale_events where request_id=$1::uuid and action='prepare_refund'", [fixture.saleId])).rows).toHaveLength(1);
      expect(fixture.calls).toEqual([]);
    } finally { await h.close(); await faultyHost?.close(); }
  });

  it.each(["appId", "sellerId", "signingKeySha256", "signatureKeySha256", "reason"] as const)("Alipay generic replay rejects changed %s policy while original proof remains readable", async field => {
    const { c, fixture, merchant, path, h } = await setupAction(true, 100, { pollMs: 60000 });
    try {
      h.runtime.startWorkers(); await waitFor(() => h.runtime.snapshot().workerReady);
      const key = randomUUID(), payload = { ...prepareCommand, idempotency_key: key };
      expect((await h.call(`${path}/actions`, "POST", payload, key, "admin")).status).toBe(200);
      const proof = (await h.call(`${path}/action-receipts/${key}`, "GET", undefined, undefined, "admin")).data;
      const originalPolicy = captureAlipayRefundPolicy(merchant, "实物商品售后退款");
      const value = field === "appId" ? "2021000000000002" : field === "sellerId" ? seller()
        : field === "reason" ? "Changed approved reason" : "f".repeat(64);
      const repository = createPostgresAlipayRefundBusinessRepository(c.database);
      await expect(repository.authorizeAction!(fixture.adminId, fixture.saleId, normalizeAfterSaleAction(payload, key), { ...originalPolicy, [field]: value }))
        .rejects.toMatchObject({ code: "ALIPAY_REFUND_COMMAND_CONFLICT" });
      expect((await h.call(`${path}/action-receipts/${key}`, "GET", undefined, undefined, "admin")).data).toEqual(proof);
      expect((await c.database.query("select id from payment_refunds where after_sale_id=$1::uuid", [fixture.saleId])).rows).toHaveLength(1);
      expect((await c.database.query("select id from after_sale_events where request_id=$1::uuid and action='prepare_refund'", [fixture.saleId])).rows).toHaveLength(1);
      expect((await repository.authorizeAction!(fixture.adminId, fixture.saleId, normalizeAfterSaleAction(payload, key), originalPolicy)).replayed).toBe(true);
      expect(fixture.calls).toEqual([]);
    } finally { await h.close(); }
  });

  it("Alipay-only server routes enforce ownership and persist duplicate signed callbacks exactly once", async () => {
    const c = context(), fixture = createAlipayCandidateFixture(); fixture.setState("WAIT_BUYER_PAY");
    const merchant = { ...fixture.options, sellerId: seller() }, target = await order(), key = randomUUID(), path = `/api/orders/${target.orderId}`;
    const h = await host(c, merchant);
    try {
      expect((await h.call(`${path}/payment-intents`, "POST", { provider: "alipay" }, key)).status).toBe(503);
      h.runtime.startWorkers(); await waitFor(() => h.runtime.snapshot().workerReady);
      expect((await h.call(`${path}/payment-intents`, "POST", { provider: "alipay" }, key)).status).toBe(201);
      expect((await h.call(`${path}/payment-intents`, "POST", { provider: "alipay" }, key)).status).toBe(200);
      const action = `${path}/payment-intents/by-idempotency/${key}/alipay-app-action`;
      expect((await h.call(action)).data).toMatchObject({ status: "ready", action: { type: "alipay_app" } });
      expect((await h.call(action, "GET", undefined, undefined, "other")).status).toBe(404);
      expect((await h.call(action, "GET", undefined, undefined, "missing")).status).toBe(401);
      expect((await h.call(`${path}/payment-intents`, "POST", { provider: "wechatpay" }, randomUUID())).status).toBe(503);
      const intent = await c.repository.intentByIdempotencyKey(c.principal.accountId, target.orderId, key);
      expect(intent?.providerPaymentId).toBe(`${merchant.appId}:${merchant.sellerId}:${intent!.id.replaceAll("-", "")}`);
      const china = (offset: number) => new Date(Date.now() + 8 * 3600000 + offset).toISOString().slice(0, 19).replace("T", " ");
      const signed = alipayNotification(alipayNotificationFields({ seller_id: merchant.sellerId, out_trade_no: intent!.id.replaceAll("-", ""), total_amount: "100.00", notify_id: randomUUID(), gmt_create: china(-120000), gmt_payment: china(-60000), notify_time: china(0) }));
      for (let i = 0; i < 2; i++) {
        const response = await fetch(h.origin + "/api/payments/provider-events/alipay", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new Uint8Array(signed.rawBody) });
        expect(response.status).toBe(200); expect(await response.text()).toBe("success");
      }
      expect((await h.call(`${path}/payment/refresh`, "POST", {})).data.order.paymentStatus).toBe("paid");
      expect((await c.database.query("select count(*)::int as n from commerce_outbox where event_key like 'payment.confirmed:%' and payload->'data'->>'order_id'=$1", [target.orderId])).rows[0]?.n).toBe(1);
    } finally { await h.close(); }
  });

  it("Alipay-only runtime restarts an unknown refund using the original query and settles once", async () => {
    const c = context(), fixture = await createAlipayRefundBusinessFixture(() => ({ ...c, userId: c.principal.accountId }), order)("cancel_refund", 100, true, seller());
    let elapsed = 0;
    const scheduled: Database = { ...c.database, run: operation => c.database.run(tx => operation({ query: (sql, values) => tx.query(sql.replaceAll("clock_timestamp()", `(clock_timestamp()+interval '${elapsed} seconds')`), values) })) };
    const merchant = { ...fixture.options, notifyUrl: "https://candidate.example.test/api/payments/provider-events/alipay" };
    let h = await host({ ...c, database: scheduled }, merchant, fixture.principal);
    try {
      h.runtime.startWorkers(); await waitFor(() => h.runtime.snapshot().workerReady);
      fixture.lose();
      const prepared = await h.call(`/api/admin/after-sales/${fixture.saleId}/alipay-refund`, "POST", {}, fixture.intent, "admin");
      expect(prepared.status).toBe(200);
      await waitFor(async () => (await h.call(`/api/admin/alipay-refunds/${prepared.data.refundId}`, "GET", undefined, undefined, "admin")).data.workStatus === "retry_wait");
      await h.close(); elapsed = 40;
      h = await host({ ...c, database: scheduled }, merchant, fixture.principal); h.runtime.startWorkers();
      await waitFor(async () => (await c.database.query("select status from payment_refunds where id=$1::uuid", [prepared.data.refundId])).rows[0]?.status === "succeeded");
      expect(fixture.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]); expect(await fixture.stock()).toBe(11);
      expect((await c.database.query("select count(*)::int as n from store_settlement_entries where payment_refund_id=$1::uuid", [prepared.data.refundId])).rows[0]?.n).toBe(2);
    } finally { await h.close(); }
  });

  it("actual API bootstrap loads public material, fails readiness without its isolated signer and rejects unsigned callbacks", async () => {
    const c = context(), directory = await mkdtemp(join(tmpdir(), "ido-alipay-bootstrap-"));
    const files = ["platform.pem", "app-public.pem", "config.json"].map(name => join(directory, name));
    let child: ReturnType<typeof spawn> | undefined;
    let stopped: Promise<number | null> | undefined;
    try {
      await writeFile(files[0]!, alipayPlatformKeys.publicKey.export({ type: "spki", format: "pem" }));
      await writeFile(files[1]!, alipayAppKeys.publicKey.export({ type: "spki", format: "pem" }));
      // Deliberately absent: do not inject a successful signer probe or load private keys into the API.
      const signerSocketPath = `/run/ido-test-${randomUUID()}/signer.sock`;
      await writeFile(files[2]!, JSON.stringify({ appId: "2021000000000001", sellerId: seller(), keyMode: "public_key", notifyUrl: "https://candidate.example.test/api/payments/provider-events/alipay", signerSocketPath, alipayPublicKeyPath: files[0], registeredAppPublicKeyPath: files[1] }));
      child = spawn(process.execPath, ["--input-type=module", "-e", `globalThis.fetch=async()=>{throw new Error('SYNTHETIC_NETWORK_DISABLED');}; try { const {startAppApi}=await import('./server/api/app-api.mjs'); const server=await startAppApi(); process.on('message',()=>{process.disconnect();process.emit('SIGTERM','SIGTERM');}); process.send({port:server.address().port}); } catch(error) { process.send({failure:{type:error.name,code:/^[A-Z0-9_]{1,80}$/.test(error.code)?error.code:'UNKNOWN',frames:String(error.stack).split('\\n').slice(1,3)}});process.disconnect();process.exitCode=1; }`], {
        cwd: process.cwd(), windowsHide: true, stdio: ["ignore", "ignore", "ignore", "ipc"],
        env: { ...isolatedProcessEnvironment(process.env), NODE_ENV: "test", SKIP_LOCAL_ENV_FILE: "true", APP_RUNTIME_MODE: "staging", APP_ENV: "staging", API_HOST: "127.0.0.1", API_PORT: "0", DATABASE_URL: c.databaseUrl,
          APP_SCHEMA_VERSION: postgresSchemaMigrations.at(-1)!.id,
          OIDC_ISSUER_URL: "https://synthetic.example.test/issuer", OIDC_AUDIENCE: "ido-app-api", AI_ENGINE_ENABLED: "false", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", AI_INLINE_WORKER: "false", OBSERVABILITY_INLINE_WORKER: "false", REQUIRE_ALERT_DELIVERY: "false", ALIPAY_SERVER_CONFIG_PATH: files[2] },
      });
      const processRef = child;
      stopped = new Promise(resolve => processRef.once("exit", resolve));
      const port = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("SYNTHETIC_BOOTSTRAP_TIMEOUT")), 15000);
        processRef.once("message", value => { clearTimeout(timer); if (value && typeof value === "object" && "failure" in value) { reject(new Error(JSON.stringify(value.failure))); return; } const p = (value as { port: number }).port; if (!Number.isInteger(p) || p < 1) reject(new Error("SYNTHETIC_PORT_INVALID")); else resolve(p); });
        processRef.once("exit", () => { clearTimeout(timer); reject(new Error("SYNTHETIC_BOOTSTRAP_EXIT")); });
      });
      const origin = `http://127.0.0.1:${port}`;
      const ready = await fetch(origin + "/api/health/ready"); expect(ready.status).toBe(503); await ready.body?.cancel();
      const health = await (await fetch(origin + "/api/health")).json();
      expect(health).toMatchObject({ paymentConfigured: true, refundConfigured: true, alipay: { provider: "alipay", workerReady: false } });
      const blocked = await fetch(origin + `/api/admin/after-sales/${randomUUID()}/alipay-refund`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": randomUUID() }, body: "{}" });
      expect(blocked.status).toBe(503); await blocked.body?.cancel();
      const notification = await fetch(origin + "/api/payments/provider-events/alipay", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "trade_status=TRADE_SUCCESS" });
      expect(notification.status).toBeGreaterThanOrEqual(400); expect(await notification.text()).not.toBe("success");
      const unauth = await fetch(origin + `/api/orders/${randomUUID()}/payment-intents/by-idempotency/${randomUUID()}/alipay-app-action`);
      expect(unauth.status).toBe(401); await unauth.body?.cancel();
      processRef.send("stop"); expect(await stopped).toBe(0);
    } finally {
      if (child && child.exitCode === null) { child.kill(); await stopped; }
      for (const file of files) await unlink(file).catch(error => { if (error.code !== "ENOENT") throw error; });
      await rmdir(directory);
    }
  }, 25000);
}
