import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { PaymentRepository } from "../../server/context/payment.ts";
import { createAlipayServerRuntime } from "../../server/candidates/alipay-server-runtime.ts";
import { createAlipayCandidateFixture } from "./alipay-candidate.ts";
import { alipayAppKeys, alipayPlatformKeys } from "./alipay-app.ts";
import { alipayNotification, alipayNotificationFields } from "./alipay-notification.ts";
import { createAlipayRefundBusinessFixture } from "./alipay-refund-business-contracts.ts";
import { isolatedProcessEnvironment } from "../../scripts/postgres-verification-policy.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

type Context = { database: Database; databaseUrl: string; principal: IdentityPrincipal; other: IdentityPrincipal; repository: PaymentRepository; storeId: string };
const seller = () => `2088${Date.now().toString().slice(-8)}${Math.floor(Math.random() * 10000).toString().padStart(4, "0")}`;
async function waitFor(check: () => boolean | Promise<boolean>) { await expect.poll(check, { timeout: 10000, interval: 50 }).toBe(true); }
async function host(context: Context, merchant: Parameters<typeof createAlipayServerRuntime>[0]["merchant"], admin?: IdentityPrincipal) {
  const server = createServer(async (req, res) => {
    try { if (!await runtime.dispatch({ req, res, url: new URL(req.url!, "http://localhost") })) { res.statusCode = 404; res.end("{}"); } }
    catch (error) { const detail = error as { statusCode?: number; code?: string }; res.statusCode = detail.statusCode ?? 500; res.end(JSON.stringify({ code: detail.code })); }
  });
  const runtime = createAlipayServerRuntime({ database: context.database, merchant, workerId: `ali-${randomUUID()}`, pollMs: 100,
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
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); if (!address || typeof address === "string") throw new Error("No loopback port");
  const origin = `http://127.0.0.1:${address.port}`;
  return { runtime, origin, async call(path: string, method = "GET", body?: unknown, key?: string, actor = "owner") {
    const response = await fetch(origin + path, { method, headers: { authorization: `Bearer ${actor}`, "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, data: await response.json() };
  }, async close() { await runtime.stop(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); } };
}

export function registerAlipayServerRuntimeContracts(context: () => Context, order: () => Promise<{ orderId: string; fulfillmentId: string }>) {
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
