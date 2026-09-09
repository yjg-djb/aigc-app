import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { decodeWechatpayAction } from "../src/shared/payments/wechatpayActionDecoder.ts";
import { createWechatpayActionRepository } from "../src/shared/payments/wechatpayActionRepository.ts";
import { createPaymentRepository } from "../src/shared/payments/paymentRepository.ts";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";
import { syntheticSessionProvider } from "./synthetic-session-provider.mjs";
import { createWechatpayAppActionRoutes } from "../../../server/api/routes/wechatpay-app-action-routes.ts";
import { createWechatpayAppActionReader } from "../../../server/orchestration/wechatpay-app-action-reader.ts";
import { createWechatpayAppActionService } from "../../../server/orchestration/wechatpay-app-action-service.ts";
import { createWechatpayAppOrderExchange } from "../../../server/integrations/wechatpay-app-order-exchange.ts";
import { createWechatpayAppActionSigner } from "../../../server/integrations/wechatpay-app-action.ts";
import { createWechatpayQueryFixture } from "../../../tests/fixtures/wechatpay-query.ts";

const fixture = createWechatpayQueryFixture(), orderId = randomUUID(), attemptId = randomUUID(), key = randomUUID();
const request = { localPaymentId: attemptId, orderId, orderNo: "SYNTHETIC-APP-ACTION", provider: "wechatpay", amountMinor: 10000,
  currency: "CNY", expiresAt: new Date(fixture.now + 1800000).toISOString(), idempotencyKey: key };
const options = { ...fixture.options, notifyUrl: "https://merchant.example.test/notify", transport: async () => fixture.response({ prepay_id: "synthetic-prepay" }) };
const receipt = await createWechatpayAppOrderExchange(options).prepareExchange(request, "Synthetic order").execute();
const ready = { status: "ready", action: createWechatpayAppActionSigner(options).issue(receipt) };
const reference = { orderId, provider: "wechatpay", idempotencyKey: key }, binding = "synthetic-action-session-one";
const attempt = { id: attemptId, orderId, provider: "wechatpay", providerPaymentId: receipt.reference.providerPaymentId,
  amountMinor: 10000, currency: "CNY", status: "pending", providerExpiresAt: request.expiresAt, failureCode: null,
  createdAt: new Date(fixture.now).toISOString(), updatedAt: new Date(fixture.now).toISOString() };
const authority = { order: { id: orderId, orderNo: request.orderNo, status: "pending_payment", paymentStatus: "unpaid", totalMinor: 10000,
  currency: "CNY", paymentDueAt: request.expiresAt, paymentAnomaly: null }, attempts: [attempt], hasMoreAttempts: false, gateway: { configured: true, providers: ["wechatpay"] } };
const expected = { appId: options.appId, merchantId: options.merchantId, orderId, attemptId, providerPaymentId: receipt.reference.providerPaymentId };
const clone = value => structuredClone(value);
const code = value => error => error.code === value;

test("mobile decoder accepts the real server RSA action contract without exposing journal evidence", () => {
  assert.deepEqual(decodeWechatpayAction(ready, expected, fixture.now), ready);
  assert.equal(Object.isFrozen(decodeWechatpayAction(ready, expected, fixture.now).action.parameters), true);
});
for (const [label, mutate] of [
  ["unknown version", v => { v.action.version = 2; }], ["unknown type", v => { v.action.type = "jsapi"; }],
  ["other order", v => { v.action.orderId = randomUUID(); }], ["other attempt", v => { v.action.localPaymentId = randomUUID(); }],
  ["other provider reference", v => { v.action.providerPaymentId += "0"; }], ["other AppID", v => { v.action.parameters.appId = "wxOther"; }],
  ["other merchant", v => { v.action.parameters.partnerId = "1900000002"; }], ["wrong package", v => { v.action.parameters.packageValue = "prepay_id=x"; }],
  ["prepay injection", v => { v.action.parameters.prepayId = "a\nb"; }], ["nonce injection", v => { v.action.parameters.nonceStr += "\n"; }],
  ["millisecond timestamp", v => { v.action.parameters.timeStamp = String(fixture.now); }], ["mismatched timestamp", v => { v.action.parameters.timeStamp = "1000000000"; }],
  ["invalid signature", v => { v.action.parameters.sign = "a"; }], ["noncanonical signature bits", v => { v.action.parameters.sign = "A".repeat(341) + "B=="; }],
  ["extra private metadata", v => { v.action.journal = "must not pass"; }], ["extra SDK option", v => { v.action.parameters.redirectUrl = "https://bad.test"; }],
  ["overlong lifetime", v => { v.action.expiresAt = new Date(fixture.now + 60001).toISOString(); }],
  ["invalid calendar", v => { v.action.issuedAt = "2026-02-30T00:00:00.000Z"; }],
  ["unknown with parameters", v => { v.status = "reconciliation_required"; }], ["ready without parameters", v => { v.action = null; }],
]) test(`mobile action rejects ${label}`, () => { const value = clone(ready); mutate(value); assert.throws(() => decodeWechatpayAction(value, expected, fixture.now), code("INVALID_WECHATPAY_ACTION")); });
for (const now of [fixture.now - 1, fixture.now + 55001, NaN]) test(`mobile action rejects invalid freshness ${now}`, () => {
  assert.throws(() => decodeWechatpayAction(ready, expected, now), code("INVALID_WECHATPAY_ACTION"));
});

function harness({ onRecover, onAction } = {}) {
  let active = binding, now = fixture.now, reads = 0, calls = 0;
  const repository = createWechatpayActionRepository({ async request(path, requestOptions) {
    calls++; assert.equal(path, `/api/orders/${orderId}/payment-intents/by-idempotency/${key}/app-action`);
    assert.equal(requestOptions.auth, "required"); assert.equal(requestOptions.replayPolicy, "never");
    requestOptions.assertSessionBinding(); return onAction ? onAction() : clone(ready);
  } }, { async recoverIntent(value) { assert.deepEqual(value, reference); reads++; return onRecover ? onRecover(reads) : clone({ attempt, authority }); } },
  { ...expected, sessionBinding: binding, currentSessionBinding: () => active, now: () => now });
  return { repository, counts: () => ({ reads, calls }), switchSession: () => { active = "synthetic-action-session-two"; }, advance: ms => { now += ms; } };
}
test("mobile action reads original intent, parameters and final authority without retaining a cache", async () => {
  const h = harness(); assert.deepEqual(await h.repository.read(reference), ready); assert.deepEqual(h.counts(), { reads: 2, calls: 1 });
  await h.repository.read(reference); assert.deepEqual(h.counts(), { reads: 4, calls: 2 });
});
for (const stage of ["before", "initial", "action", "final"]) test(`mobile action discards account switch at ${stage}`, async () => {
  const h = harness({ onRecover: n => { if (stage === "initial" && n === 1 || stage === "final" && n === 2) h.switchSession(); return clone({ attempt, authority }); },
    onAction: () => { if (stage === "action") h.switchSession(); return clone(ready); } });
  if (stage === "before") h.switchSession();
  await assert.rejects(h.repository.read(reference), code("PAYMENT_SESSION_CHANGED"));
});
for (const state of ["paid", "gateway-closed", "expired", "anomaly"]) test(`mobile action withholds credentials when authority becomes ${state}`, async () => {
  const h = harness({ onRecover: n => { const v = clone({ attempt, authority }); if (n === 2) {
    if (state === "paid") { v.attempt.status = "succeeded"; v.authority.order.paymentStatus = "paid"; }
    if (state === "gateway-closed") v.authority.gateway.configured = false;
    if (state === "expired") v.authority.order.paymentDueAt = new Date(fixture.now).toISOString();
    if (state === "anomaly") v.authority.order.paymentAnomaly = "amount_mismatch";
  } return v; } });
  assert.deepEqual(await h.repository.read(reference), { status: "reconciliation_required", action: null });
});
test("mobile action cannot survive slow final authority reads", async () => {
  const h = harness({ onRecover: n => { if (n === 2) h.advance(56000); return clone({ attempt, authority }); } });
  await assert.rejects(h.repository.read(reference), code("INVALID_WECHATPAY_ACTION"));
});
test("mobile action rejects a substituted intent during final recovery", async () => {
  const h = harness({ onRecover: n => { const v = clone({ attempt, authority }); if (n === 2) v.attempt.id = randomUUID(); return v; } });
  await assert.rejects(h.repository.read(reference), code("WECHATPAY_ACTION_AUTHORITY_MISMATCH"));
});
test("mobile action preserves unknown response and transport failure without POST/retry", async () => {
  const h = harness({ onAction: () => ({ status: "reconciliation_required", action: null }) });
  assert.deepEqual(await h.repository.read(reference), { status: "reconciliation_required", action: null }); assert.deepEqual(h.counts(), { reads: 1, calls: 1 });
  const failed = harness({ onAction: () => { throw new Error("synthetic network failure"); } });
  await assert.rejects(failed.repository.read(reference), /synthetic network failure/u); assert.equal(failed.counts().calls, 1);
});
test("real mobile client, candidate route and server reader agree on auth, context and no-store wire contract", async () => {
  const principal = { accountId: randomUUID() }, paths = [], signedRequests = [];
  const actions = createWechatpayAppActionService({ async readAction(scope, issue) { signedRequests.push(scope); return issue(receipt); } }, options);
  const reader = createWechatpayAppActionReader({ async intentByIdempotencyKey(owner, target, receivedKey) {
    assert.equal(owner, principal.accountId); assert.equal(target, orderId); assert.equal(receivedKey, key); return clone(attempt);
  }, async authority() { return clone(authority); } }, actions, () => "Synthetic order");
  const route = createWechatpayAppActionRoutes({ service: reader,
    async authenticate(req) { assert.equal(req.headers.authorization, "Bearer synthetic-token"); return principal; },
    send(res, status, payload) { res.status = status; res.payload = payload; } });
  const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.example.test", timeoutMs: 1000 },
    metadata: { platform: "ios", version: "synthetic" }, sessionProvider: syntheticSessionProvider({ async readAccessToken() { return "synthetic-token"; } }, () => binding),
    async fetchImplementation(url, init) {
      const path = new URL(url).pathname; paths.push(path); assert.equal(init.method, "GET");
      if (!path.endsWith("/app-action")) return new Response(JSON.stringify(path.endsWith("/payment") ? authority : attempt), { headers: { "Content-Type": "application/json" } });
      const headers = new Headers(), res = { setHeader(name, value) { headers.set(name, value); } };
      assert.equal(await route({ req: { method: init.method, headers: Object.fromEntries(init.headers) }, res, url: new URL(url) }), true);
      assert.equal(headers.get("cache-control"), "no-store, private");
      return new Response(JSON.stringify(res.payload), { status: res.status, headers });
    } });
  const payments = createPaymentRepository(client, binding, () => binding);
  const mobile = createWechatpayActionRepository(client, payments, { ...expected, sessionBinding: binding, currentSessionBinding: () => binding, now: () => fixture.now });
  assert.equal((await mobile.read(reference)).status, "ready"); assert.equal(paths.length, 5);
  assert.equal(signedRequests[0].request.amountMinor, 10000); assert.equal(signedRequests[0].request.localPaymentId, attemptId);
});
test("candidate action route authenticates before rejecting query injection and marks error responses no-store", async () => {
  let auth = 0, calls = 0; const headers = {};
  const route = createWechatpayAppActionRoutes({ async authenticate() { auth++; return { accountId: randomUUID() }; },
    service: { async read() { calls++; } }, send() {} });
  await assert.rejects(route({ req: { method: "GET" }, res: { setHeader(k, v) { headers[k] = v; } },
    url: new URL(`https://synthetic.test/api/orders/${orderId}/payment-intents/by-idempotency/${key}/app-action?prepay_id=evil`) }), code("PAYMENT_ACTION_QUERY_INVALID"));
  assert.equal(auth, 1); assert.equal(calls, 0); assert.equal(headers["Cache-Control"], "no-store, private");
});

test('WeChat cashier action refuses a replaced credential before the UI receives the new session', async () => {
  let fetches = 0;
  const client = createMobileApiClient({ configuration: { status: 'configured', baseUrl: 'https://synthetic.example.test', timeoutMs: 1000 },
    metadata: { platform: 'android', version: 'synthetic' },
    sessionProvider: { async readAccessSession() { return { accessToken: 'synthetic-other-token', sessionBinding: 'synthetic-new-credential-session' }; },
      async recoverAccessSession() { assert.fail('Must not refresh'); } },
    async fetchImplementation() { fetches++; assert.fail('Must not fetch signed cashier data with another session'); } });
  const repository = createWechatpayActionRepository(client, { async recoverIntent() { return clone({ attempt, authority }); } },
    { ...expected, sessionBinding: binding, currentSessionBinding: () => binding, now: () => fixture.now });
  await assert.rejects(repository.read(reference), code('REQUEST_SESSION_CHANGED'));
  assert.equal(fetches, 0);
});
