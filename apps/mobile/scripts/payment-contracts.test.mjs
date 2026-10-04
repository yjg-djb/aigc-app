import { syntheticSessionProvider } from "./synthetic-session-provider.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { decodePaymentAttempt, decodePaymentAuthorityRead } from "../src/shared/payments/paymentDecoder.ts";
import { createPaymentRepository, PaymentIntentLookupNotFoundError } from "../src/shared/payments/paymentRepository.ts";
import { physicalPaymentAdapter } from "../src/platform/payments/physicalPaymentAdapter.ts";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import { createPaymentRoutes } from "../../../server/api/routes/payment-routes.ts";

const orderId = "93000000-0000-4000-8000-000000000001";
const attemptId = "93000000-0000-4000-8000-000000000002";
const key = "93000000-0000-4000-8000-000000000003";
const otherId = "93000000-0000-4000-8000-000000000004";
const binding = "synthetic-payment-session-one";
const reference = { orderId, provider: "contract_pay", idempotencyKey: key };
const attempt = {
  id: attemptId, orderId, provider: reference.provider, providerPaymentId: "synthetic-provider-intent",
  amountMinor: 12800, currency: "CNY", status: "pending", clientAction: { syntheticSignedParameter: "discard-me" },
  providerExpiresAt: "2026-09-06T03:00:00.000Z", failureCode: null,
  createdAt: "2026-09-06T00:00:00.000Z", updatedAt: "2026-09-06T00:00:00.000Z",
};
const authority = {
  order: { id: orderId, orderNo: "SYNTHETIC-ORDER-1", status: "pending_payment", paymentStatus: "unpaid", totalMinor: 12800, currency: "CNY", paymentDueAt: "2026-09-06T03:00:00.000Z", paymentAnomaly: null },
  attempts: [attempt], hasMoreAttempts: false, gateway: { configured: true, providers: [reference.provider] },
};
const clone = value => structuredClone(value);
const code = expected => error => error instanceof MobileApiError && error.code === expected;

function harness({ onRead, onWrite } = {}) {
  let activeBinding = binding;
  const calls = [];
  const repository = createPaymentRepository({
    async request(path, options) {
      calls.push({ path, options });
      return onRead ? onRead(path, options) : clone(path.includes("by-idempotency") ? attempt : authority);
    },
    async requestWithMetadata(path, options) {
      calls.push({ path, options });
      return onWrite ? onWrite(path, options) : { data: clone(authority), status: 201, idempotencyKey: key, idempotencyReplayed: false, traceId: "synthetic-trace" };
    },
  }, binding, () => activeBinding);
  return { repository, calls, switchSession: () => { activeBinding = "synthetic-payment-session-two"; } };
}

test("payment decoder keeps integer minor units and discards opaque native parameters", () => {
  const decoded = decodePaymentAuthorityRead(authority);
  assert.equal(decoded.order.totalMinor, 12800);
  assert.equal(decoded.attempts[0].clientAction, undefined);
  assert.equal(JSON.stringify(decoded).includes("discard-me"), false);
  assert.equal(decodePaymentAttempt({ ...attempt, providerPaymentId: "x".repeat(240) }).providerPaymentId.length, 240);
});

for (const [label, mutate] of [
  ["fractional minor units", value => { value.order.totalMinor = 1.5; }],
  ["unsafe integer amount", value => { value.order.totalMinor = Number.MAX_SAFE_INTEGER + 1; }],
  ["negative amount", value => { value.order.totalMinor = -1; }],
  ["unknown order status", value => { value.order.status = "success"; }],
  ["unknown payment status", value => { value.order.paymentStatus = "success"; }],
  ["unknown attempt status", value => { value.attempts[0].status = "paid"; }],
  ["wrong order binding", value => { value.attempts[0].orderId = otherId; }],
  ["wrong amount binding", value => { value.attempts[0].amountMinor++; }],
  ["wrong currency binding", value => { value.attempts[0].currency = "USD"; }],
  ["duplicate attempts", value => { value.attempts.push(value.attempts[0]); }],
  ["more than twenty attempts", value => { value.attempts = Array(21).fill(attempt); }],
  ["unverifiable truncated list", value => { value.hasMoreAttempts = true; }],
  ["missing gateway", value => { delete value.gateway; }],
  ["string gateway flag", value => { value.gateway.configured = "true"; }],
  ["duplicate providers", value => { value.gateway.providers.push(reference.provider); }],
  ["invalid date", value => { value.attempts[0].updatedAt = "not-a-date"; }],
  ["rolled-over calendar date", value => { value.attempts[0].providerExpiresAt = "2026-02-30T00:00:00.000Z"; }],
  ["control character in provider reference", value => { value.attempts[0].providerPaymentId = "synthetic\u0000reference"; }],
  ["backward attempt time", value => { value.attempts[0].updatedAt = "2025-09-06T00:00:00.000Z"; }],
]) {
  test(`payment decoder rejects ${label}`, () => {
    const value = clone(authority); mutate(value);
    assert.throws(() => decodePaymentAuthorityRead(value), code("INVALID_PAYMENT_API_RESPONSE"));
  });
}

test("payment creation verifies receipt, exact-key GET and final authority in order", async () => {
  const h = harness();
  const result = await h.repository.createIntent(reference);
  assert.equal(result.attempt.id, attemptId);
  assert.equal(result.authority.order.paymentStatus, "unpaid");
  assert.deepEqual(h.calls.map(call => call.path), [
    `/api/orders/${orderId}/payment-intents`, `/api/orders/${orderId}/payment-intents/by-idempotency/${key}`, `/api/orders/${orderId}/payment`,
  ]);
  assert.deepEqual(h.calls[0].options.body, { provider: reference.provider });
  assert.equal(h.calls[0].options.idempotencyKey, key);
  assert.ok(h.calls.every(call => call.options.auth === "required" && typeof call.options.assertSessionBinding === "function"));
});

for (const [label, metadata] of [
  ["missing key", { idempotencyKey: null }], ["wrong key", { idempotencyKey: otherId }],
  ["missing replay marker", { idempotencyReplayed: null }], ["wrong fresh status", { status: 200 }],
  ["wrong replay status", { status: 201, idempotencyReplayed: true }],
]) {
  test(`payment creation rejects ${label} before recovery reads`, async () => {
    const h = harness({ onWrite: () => ({ data: clone(authority), status: 201, idempotencyKey: key, idempotencyReplayed: false, ...metadata }) });
    await assert.rejects(h.repository.createIntent(reference), code("PAYMENT_IDEMPOTENCY_RECEIPT_INVALID"));
    assert.equal(h.calls.length, 1);
  });
}

test("payment creation accepts a verified same-key replay", async () => {
  const h = harness({ onWrite: () => ({ data: clone(authority), status: 200, idempotencyKey: key, idempotencyReplayed: true }) });
  assert.equal((await h.repository.createIntent(reference)).attempt.id, attemptId);
});

test("payment recovery is read-only and accepts a newer authoritative paid fact", async () => {
  const paid = clone(authority);
  paid.order.status = "paid"; paid.order.paymentStatus = "paid";
  paid.attempts[0].status = "succeeded"; paid.attempts[0].updatedAt = "2026-09-06T00:01:00.000Z";
  const h = harness({ onRead: path => clone(path.includes("by-idempotency") ? attempt : paid) });
  const result = await h.repository.recoverIntent(reference);
  assert.equal(result.attempt.status, "succeeded");
  assert.equal(result.authority.order.paymentStatus, "paid");
  assert.ok(h.calls.every(call => call.options.method === undefined));
});

test("payment recovery does not create a new intent on 404", async () => {
  const failure = new MobileApiError({ kind: "server", code: "PAYMENT_INTENT_NOT_FOUND", status: 404, message: "synthetic",
    traceId: "synthetic-missing-trace", requestId: "synthetic-missing-request", retryable: false, details: { synthetic: true } });
  const h = harness({ onRead: () => { throw failure; } });
  await assert.rejects(h.repository.recoverIntent(reference), error => {
    assert.ok(error instanceof MobileApiError && error instanceof PaymentIntentLookupNotFoundError);
    assert.equal(error.cause, failure);
    for (const field of ["kind", "status", "code", "message", "traceId", "requestId", "retryable", "details"]) assert.equal(error[field], failure[field]);
    return true;
  });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].path, `/api/orders/${orderId}/payment-intents/by-idempotency/${key}`);
  assert.equal(h.calls[0].options.method, undefined);
});

test("payment recovery retains an exact-key attempt beyond the bounded latest twenty", async () => {
  const truncated = clone(authority);
  truncated.hasMoreAttempts = true;
  truncated.attempts = Array.from({ length: 20 }, (_, index) => ({ ...attempt, id: `94000000-0000-4000-8000-${String(index).padStart(12, "0")}` }));
  const h = harness({ onRead: path => clone(path.includes("by-idempotency") ? attempt : truncated) });
  assert.equal((await h.repository.recoverIntent(reference)).attempt.id, attemptId);
  assert.equal(h.calls.length, 2);
});

for (const [label, changed, expected] of [
  ["wrong provider", { provider: "other_pay" }, "PAYMENT_INTENT_TARGET_MISMATCH"],
  ["wrong order", { orderId: otherId }, "PAYMENT_INTENT_TARGET_MISMATCH"],
  ["wrong amount", { amountMinor: 12 }, "PAYMENT_INTENT_ORDER_MISMATCH"],
  ["wrong provider reference", { providerPaymentId: "other-reference" }, "PAYMENT_INTENT_AUTHORITY_MISMATCH"],
  ["newer exact fact than order read", { updatedAt: "2026-09-06T00:01:00.000Z" }, "PAYMENT_INTENT_STALE_AUTHORITY"],
]) {
  test(`payment recovery rejects ${label}`, async () => {
    const h = harness({ onRead: path => clone(path.includes("by-idempotency") ? { ...attempt, ...changed } : authority) });
    await assert.rejects(h.repository.recoverIntent(reference), code(expected));
  });
}

test("payment recovery rejects an absent attempt when the authority is complete", async () => {
  const h = harness({ onRead: path => clone(path.includes("by-idempotency") ? attempt : { ...authority, attempts: [] }) });
  await assert.rejects(h.repository.recoverIntent(reference), code("PAYMENT_INTENT_MISSING_FROM_AUTHORITY"));
});

test("payment creation detects changed immutable order totals across write and read", async () => {
  const receipt = clone(authority); receipt.order.totalMinor++; receipt.attempts[0].amountMinor++;
  const h = harness({ onWrite: () => ({ data: receipt, status: 201, idempotencyKey: key, idempotencyReplayed: false }) });
  await assert.rejects(h.repository.createIntent(reference), code("PAYMENT_ORDER_AUTHORITY_MISMATCH"));
});

test("payment repository rejects changed sessions before calls and after a write", async () => {
  const before = harness(); before.switchSession();
  await assert.rejects(before.repository.getAuthority(orderId), code("PAYMENT_SESSION_CHANGED"));
  assert.equal(before.calls.length, 0);
  const after = harness({ onWrite() { after.switchSession(); return { data: clone(authority), status: 201, idempotencyKey: key, idempotencyReplayed: false }; } });
  await assert.rejects(after.repository.createIntent(reference), code("PAYMENT_SESSION_CHANGED"));
  assert.equal(after.calls.length, 1);
});

test("payment repository stops the exact-key recovery chain after session change", async () => {
  const h = harness({ onRead() { h.switchSession(); return clone(attempt); } });
  await assert.rejects(h.repository.recoverIntent(reference), code("PAYMENT_SESSION_CHANGED"));
  assert.equal(h.calls.length, 1);
});

test("payment provider refresh uses never replay and verifies a subsequent GET", async () => {
  const h = harness();
  const result = await h.repository.refresh(orderId);
  assert.equal(result.order.paymentStatus, "unpaid");
  assert.equal(h.calls[0].options.method, "POST");
  assert.equal(h.calls[0].options.replayPolicy, "never");
  assert.equal(h.calls[0].options.idempotencyKey, undefined);
  assert.equal(h.calls[1].options.method, undefined);
});

test("payment provider refresh uncertainty remains an error with no automatic retry", async () => {
  const failure = new MobileApiError({ kind: "timeout", code: "REQUEST_TIMEOUT", message: "synthetic" });
  const h = harness({ onRead: () => { throw failure; } });
  await assert.rejects(h.repository.refresh(orderId), error => error === failure);
  assert.equal(h.calls.length, 1);
});

test("payment API session fence runs after token acquisition and prevents cross-account POST", async () => {
  let activeBinding = binding;
  let fetches = 0;
  const client = createMobileApiClient({
    configuration: { status: "configured", baseUrl: "https://synthetic.example.test", timeoutMs: 1000 },
    metadata: { platform: "ios", version: "synthetic" },
    sessionProvider: syntheticSessionProvider({ async readAccessToken() { activeBinding = "synthetic-other-session"; return "synthetic-token"; } }, () => binding),
    async fetchImplementation() { fetches++; throw new Error("must not fetch"); },
  });
  const repository = createPaymentRepository(client, binding, () => activeBinding);
  await assert.rejects(repository.createIntent(reference), code("PAYMENT_SESSION_CHANGED"));
  assert.equal(fetches, 0);
});

for (const operation of ['getAuthority', 'createIntent', 'recoverIntent', 'refresh']) test(`payment ${operation} rejects a replaced credential before UI learns about the account switch`, async () => {
  let fetches = 0;
  const client = createMobileApiClient({
    configuration: { status: 'configured', baseUrl: 'https://synthetic.example.test', timeoutMs: 1000 },
    metadata: { platform: 'android', version: 'synthetic' },
    sessionProvider: {
      async readAccessSession() { return { accessToken: 'synthetic-other-token', sessionBinding: 'synthetic-new-credential-session' }; },
      async recoverAccessSession() { assert.fail('Account mismatch must not refresh or retry'); },
    },
    async fetchImplementation() { fetches++; assert.fail('No payment request may use the replacement credential'); },
  });
  // The committed UI has not received the new session yet.
  const repository = createPaymentRepository(client, binding, () => binding);
  await assert.rejects(repository[operation](operation.endsWith('Intent') ? reference : orderId), code('REQUEST_SESSION_CHANGED'));
  assert.equal(fetches, 0);
});

test("unapproved physical payment adapter cannot launch or report payment success", async () => {
  for (const provider of ["wechat", "alipay", "unknown"]) {
    const unavailable = { status: "unavailable", capability: "payment", reason: "registry-not-approved" };
    assert.deepEqual(physicalPaymentAdapter.availability(provider), unavailable);
    assert.deepEqual(await physicalPaymentAdapter.launch({ productKind: "physical-order", orderId, attemptId, provider }), unavailable);
  }
});

test("payment repository and real server routes agree on wire shape, receipt and owner-scoped recovery", async () => {
  const calls = [];
  const principal = { accountId: "synthetic-account" };
  const route = createPaymentRoutes({
    service: {
      async createIntent(owner, target, body, receivedKey) {
        calls.push({ operation: "create", owner, target, body, key: receivedKey });
        const receipt = clone(authority); delete receipt.gateway;
        return { status: 201, replayed: false, item: receipt };
      },
      async intentByIdempotencyKey(owner, target, receivedKey) {
        calls.push({ operation: "recover", owner, target, key: receivedKey }); return clone(attempt);
      },
      async authority(owner, target) {
        calls.push({ operation: "read", owner, target }); return clone(authority);
      },
    },
    async authenticate(req) { assert.equal(req.headers.authorization, "Bearer synthetic-token"); return principal; },
    async readJsonBody(req) { return JSON.parse(req.syntheticBody); },
    send(res, status, body) { res.syntheticStatus = status; res.syntheticBody = body; },
  });
  const client = createMobileApiClient({
    configuration: { status: "configured", baseUrl: "https://synthetic.example.test", timeoutMs: 1000 },
    metadata: { platform: "ios", version: "synthetic" },
    sessionProvider: syntheticSessionProvider({ async readAccessToken() { return "synthetic-token"; } }, () => binding),
    async fetchImplementation(url, options) {
      const headers = new Headers({ "Content-Type": "application/json" });
      const response = { setHeader(name, value) { headers.set(name, value); } };
      const handled = await route({
        req: { method: options.method, headers: Object.fromEntries(options.headers), syntheticBody: options.body },
        res: response, url: new URL(url),
      });
      assert.equal(handled, true);
      return new Response(JSON.stringify(response.syntheticBody), { status: response.syntheticStatus, headers });
    },
  });
  const repository = createPaymentRepository(client, binding, () => binding);
  assert.equal((await repository.createIntent(reference)).attempt.id, attemptId);
  assert.deepEqual(calls.map(call => call.operation), ["create", "recover", "read"]);
  assert.ok(calls.every(call => call.owner === principal && call.target === orderId));
  assert.equal(calls[0].key, key); assert.equal(calls[1].key, key);
});
