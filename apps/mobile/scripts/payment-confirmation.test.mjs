import assert from "node:assert/strict";
import test from "node:test";
import { createPaymentConfirmationController } from "../src/shared/payments/paymentConfirmationController.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";

const orderId = "95000000-0000-4000-8000-000000000001";
const attemptId = "95000000-0000-4000-8000-000000000002";
const binding = "synthetic-payment-control-session";
const provider = "contract_pay";
const attempt = {
  id: attemptId, orderId, provider, providerPaymentId: "synthetic-provider-intent", amountMinor: 9900,
  currency: "CNY", status: "pending", providerExpiresAt: "2026-09-06T03:00:00.000Z", failureCode: null,
  createdAt: "2026-09-06T00:00:00.000Z", updatedAt: "2026-09-06T00:00:00.000Z",
};
const authority = {
  order: { id: orderId, orderNo: "SYNTHETIC-CONTROL-1", status: "pending_payment", paymentStatus: "unpaid", totalMinor: 9900, currency: "CNY", paymentDueAt: "2026-09-06T03:00:00.000Z", paymentAnomaly: null },
  attempts: [], hasMoreAttempts: false, gateway: { configured: true, providers: [provider] },
};
const clone = value => structuredClone(value);
const error = (kind, status = null) => new MobileApiError({ kind, status, code: `SYNTHETIC_${kind.toUpperCase()}`, message: "synthetic failure", traceId: "synthetic-trace" });
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }

function harness(custom = {}) {
  let activeBinding = binding;
  let server = clone(authority);
  const reads = [], writes = [], launches = [];
  const client = {
    async request(path, options) {
      reads.push({ path, options });
      return custom.read ? custom.read(path, options, h) : clone(path.includes("by-idempotency") ? server.attempts[0] : server);
    },
    async requestWithMetadata(path, options) {
      writes.push({ path, options });
      if (custom.write) return custom.write(path, options, h);
      server.attempts = [clone(attempt)];
      return { data: clone(server), status: writes.length === 1 ? 201 : 200, idempotencyKey: options.idempotencyKey, idempotencyReplayed: writes.length > 1, traceId: "synthetic-trace" };
    },
  };
  const adapter = custom.defaultAdapter ? undefined : {
    availability: () => custom.availability ?? { status: "available" },
    async launch(input) { launches.push(input); return custom.launch ? custom.launch(input, h) : { status: "returned" }; },
  };
  const controller = createPaymentConfirmationController({
    client, orderId, sessionBinding: binding, currentSessionBinding: () => activeBinding,
    adapter, maximumPolls: custom.maximumPolls ?? 0, wait: custom.wait ?? (async () => {}),
    now: () => Date.parse("2026-09-06T01:00:00.000Z"), nativeReturnTimeoutMs: custom.nativeReturnTimeoutMs ?? 1000,
  });
  const h = { controller, reads, writes, launches,
    get server() { return server; }, set server(value) { server = value; },
    switchSession() { activeBinding = "synthetic-other-session"; },
    setPaid() { server.order.status = "paid"; server.order.paymentStatus = "paid"; server.attempts = [{ ...attempt, status: "succeeded", updatedAt: "2026-09-06T01:01:00.000Z" }]; },
  };
  return h;
}

test("payment page load only reads; default unapproved adapter cannot create", async () => {
  const h = harness({ defaultAdapter: true });
  await h.controller.load();
  assert.equal(h.reads.length, 1); assert.equal(h.writes.length, 0);
  assert.equal(await h.controller.begin(provider), "blocked");
  assert.equal(h.controller.getState().phase, "unavailable");
  assert.equal(h.controller.getState().failure.code, "PAYMENT_NATIVE_UNAVAILABLE");
  assert.equal(h.writes.length, 0); assert.equal(h.launches.length, 0);
});

for (const [label, setup, expected] of [
  ["unconfigured gateway", h => { h.server.gateway.configured = false; }, "blocked"],
  ["unavailable provider", h => { h.server.gateway.providers = []; }, "blocked"],
  ["already paid order", h => h.setPaid(), "settled"],
  ["cancelled order", h => { h.server.order.status = "cancelled"; }, "settled"],
  ["payment anomaly", h => { h.server.order.paymentAnomaly = "late_succeeded"; }, "paused"],
  ["existing pending attempt", h => { h.server.attempts = [clone(attempt)]; }, "paused"],
]) {
  test(`payment begin does not create for ${label}`, async () => {
    const h = harness(); setup(h);
    assert.equal(await h.controller.begin(provider), expected);
    assert.equal(h.writes.length, 0); assert.equal(h.launches.length, 0);
  });
}

for (const status of ["returned", "cancelled", "not-installed", "unknown", "unavailable", "success"]) {
  test(`native ${status} cannot mark an unpaid order paid and always triggers server query`, async () => {
    const h = harness({ launch: async () => ({ status, paid: true, amountMinor: 9900 }) });
    assert.equal(await h.controller.begin(provider), "paused");
    const state = h.controller.getState();
    assert.equal(state.authority.order.paymentStatus, "unpaid");
    assert.equal(state.phase, "paused"); assert.equal(state.pauseReason, "attempt-limit");
    assert.equal(state.lastReturn, status === "success" ? "unknown" : status);
    assert.equal(h.reads.filter(call => call.path.endsWith("/refresh")).length, 1);
    assert.equal(h.writes.length, 1); assert.equal(h.launches.length, 1);
  });
}

test("native cancellation followed by a verified paid server fact displays settled paid", async () => {
  const h = harness({ launch: async (_input, current) => { current.setPaid(); return { status: "cancelled" }; } });
  assert.equal(await h.controller.begin(provider), "settled");
  assert.equal(h.controller.getState().lastReturn, "cancelled");
  assert.equal(h.controller.getState().authority.order.paymentStatus, "paid");
});

test("missing native return times out as unknown and queries the server", async () => {
  const h = harness({ nativeReturnTimeoutMs: 5, launch: () => new Promise(() => {}) });
  assert.equal(await h.controller.begin(provider), "paused");
  assert.equal(h.controller.getState().lastReturn, "unknown");
  assert.equal(h.reads.filter(call => call.path.endsWith("/refresh")).length, 1);
});

test("native exception is observable as unknown and still queries server authority", async () => {
  const h = harness({ launch: async () => { throw new Error("synthetic native failure"); } });
  await h.controller.begin(provider);
  assert.equal(h.controller.getState().lastReturn, "unknown");
  assert.equal(h.reads.filter(call => call.path.endsWith("/refresh")).length, 1);
});

for (const kind of ["timeout", "network", "protocol", "server"]) {
  test(`unknown creation ${kind} retains its key and blocks a new intent`, async () => {
    const h = harness({ write: async () => { throw error(kind, kind === "server" ? 503 : null); } });
    assert.equal(await h.controller.begin(provider), "paused");
    const first = h.controller.getRecoveryReference();
    assert.equal(first.creationUnconfirmed, true);
    assert.equal(h.controller.getState().canRetryUnconfirmed, true);
    assert.equal(await h.controller.begin(provider), "blocked");
    await h.controller.retryUnconfirmed();
    assert.equal(h.writes.length, 2);
    assert.deepEqual(h.writes[1].options.body, h.writes[0].options.body);
    assert.equal(h.writes[1].options.idempotencyKey, first.intent.idempotencyKey);
    assert.equal(h.controller.getState().failure.traceId, "synthetic-trace");
    assert.equal(h.launches.length, 0);
  });
}

test("a recovery 404 never creates and preserves an unresolved creation key", async () => {
  const h = harness({ write: async () => { throw error("timeout"); }, read: async (path, _options, current) => {
    if (path.includes("by-idempotency")) throw error("server", 404);
    return clone(current.server);
  } });
  await h.controller.begin(provider);
  const key = h.controller.getRecoveryReference().intent.idempotencyKey;
  await h.controller.resume();
  assert.equal(h.writes.length, 1); assert.equal(h.launches.length, 0);
  assert.equal(h.controller.getState().canRetryUnconfirmed, true);
  assert.equal(h.controller.getRecoveryReference().intent.idempotencyKey, key);
  assert.equal(await h.controller.begin(provider), "blocked");
});

test("restore reads authoritative facts without another POST or native launch", async () => {
  const first = harness(); await first.controller.begin(provider);
  const snapshot = first.controller.getRecoveryReference();
  assert.deepEqual(Object.keys(snapshot).sort(), ["creationUnconfirmed", "intent", "sessionBinding"]);
  assert.equal(JSON.stringify(snapshot).includes("synthetic-provider-intent"), false);
  const restored = harness(); restored.server = clone(first.server);
  const restore = restored.controller.restore;
  assert.equal(await restore(snapshot), "paused");
  assert.equal(restored.writes.length, 0); assert.equal(restored.launches.length, 0);
  assert.ok(restored.reads.every(call => call.options.method === undefined));
  assert.equal(restored.controller.getState().creationUnconfirmed, false);
});

test("restore rejects a different session and order before reading", async () => {
  const h = harness();
  const intent = { orderId, provider, idempotencyKey: attemptId };
  assert.equal(await h.controller.restore({ sessionBinding: "other", intent, creationUnconfirmed: true }), "blocked");
  assert.equal(await h.controller.restore({ sessionBinding: binding, intent: { ...intent, orderId: attemptId }, creationUnconfirmed: true }), "blocked");
  assert.equal(h.reads.length, 0); assert.equal(h.writes.length, 0);
});

test("session change while native is open discards its return and all subsequent reads", async () => {
  const result = deferred();
  const h = harness({ launch: () => result.promise });
  const pending = h.controller.begin(provider);
  await new Promise(resolve => setImmediate(resolve));
  const readCount = h.reads.length;
  h.switchSession(); result.resolve({ status: "returned" });
  assert.equal(await pending, "discarded");
  assert.equal(h.reads.length, readCount);
  assert.equal(h.controller.getState().authority, null);
  assert.equal(h.controller.getRecoveryReference(), null);
});

test("pause releases a missing native callback and resume never relaunches payment", async () => {
  const h = harness({ launch: () => new Promise(() => {}) });
  const pending = h.controller.begin(provider);
  await new Promise(resolve => setImmediate(resolve));
  h.controller.pause();
  assert.equal(await pending, "discarded");
  assert.equal(h.controller.getState().pauseReason, "client-stopped");
  assert.equal(h.reads.filter(call => call.path.endsWith("/refresh")).length, 0);
  await h.controller.resume();
  assert.equal(h.launches.length, 1); assert.equal(h.writes.length, 1);
});

test("late creation after pause cannot launch; original intent remains recoverable", async () => {
  const write = deferred();
  const h = harness({ write: () => write.promise });
  const pending = h.controller.begin(provider);
  await new Promise(resolve => setImmediate(resolve));
  h.controller.pause();
  h.server.attempts = [clone(attempt)];
  write.resolve({ data: clone(h.server), status: 201, idempotencyReplayed: false, idempotencyKey: h.writes[0].options.idempotencyKey });
  assert.equal(await pending, "discarded");
  assert.equal(h.launches.length, 0);
  await h.controller.resume();
  assert.equal(h.controller.getState().creationUnconfirmed, false);
  assert.equal(h.writes.length, 1); assert.equal(h.launches.length, 0);
});

test("reentrant pause when creating is published prevents the network write", async () => {
  const h = harness();
  h.controller.subscribe(() => { if (h.controller.getState().phase === "creating") h.controller.pause(); });
  assert.equal(await h.controller.begin(provider), "discarded");
  assert.equal(h.writes.length, 0); assert.equal(h.launches.length, 0);
});

test("payment observation is bounded and duplicate clicks cannot create", async () => {
  const wait = deferred();
  const h = harness({ maximumPolls: 2, wait: () => wait.promise });
  const pending = h.controller.begin(provider);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await h.controller.begin(provider), "blocked");
  wait.resolve();
  assert.equal(await pending, "paused");
  assert.equal(h.reads.length, 7); // initial + recovery pair + refresh pair + two poll GETs
  assert.equal(h.writes.length, 1);
});

test("query timeout retains unpaid authority and never replays creation or query", async () => {
  const h = harness({ read: async (path, _options, current) => {
    if (path.endsWith("/refresh")) throw error("timeout");
    return clone(path.includes("by-idempotency") ? current.server.attempts[0] : current.server);
  } });
  await h.controller.begin(provider);
  assert.equal(h.controller.getState().authority.order.paymentStatus, "unpaid");
  assert.equal(h.controller.getState().failure.recovery, "read");
  assert.equal(h.controller.getState().canRetryUnconfirmed, false);
  await h.controller.resume();
  assert.equal(h.writes.length, 1); assert.equal(h.launches.length, 1);
  assert.equal(h.reads.filter(call => call.path.endsWith("/refresh")).length, 1);
});

test("paid authority cannot regress to unpaid on a later page read", async () => {
  const h = harness(); h.setPaid(); await h.controller.load();
  h.server = clone(authority); await h.controller.load();
  assert.equal(h.controller.getState().authority.order.paymentStatus, "paid");
  assert.equal(h.controller.getState().failure.code, "PAYMENT_AUTHORITY_REGRESSION");
});

test("late payment anomaly is attention-required even when server paymentStatus is paid", async () => {
  const h = harness({ launch: async (_input, current) => { current.setPaid(); current.server.order.status = "cancelled"; current.server.order.paymentAnomaly = "late_succeeded"; return { status: "returned" }; } });
  assert.equal(await h.controller.begin(provider), "paused");
  assert.equal(h.controller.getState().pauseReason, "attention-required");
});

test("disposing payment observation clears state and prevents new work", async () => {
  const h = harness(); await h.controller.load(); h.controller.dispose();
  assert.equal(h.controller.getState().authority, null);
  assert.equal(await h.controller.begin(provider), "blocked");
  assert.equal(h.reads.length, 1);
});

test("payment observation rejects unbounded or invalid poll limits", () => {
  for (const maximumPolls of [NaN, Infinity, -1, 21, 1.5]) {
    assert.throws(() => createPaymentConfirmationController({ client: {}, orderId, sessionBinding: binding, currentSessionBinding: () => binding, maximumPolls }), /观察次数/u);
  }
});

test("truncated history cannot authorize another intent even when listed attempts failed", async () => {
  const h = harness(); h.server.hasMoreAttempts = true;
  h.server.attempts = Array.from({ length: 20 }, (_, index) => ({ ...attempt, status: "failed", id: `96000000-0000-4000-8000-${String(index).padStart(12, "0")}` }));
  assert.equal(await h.controller.begin(provider), "paused");
  assert.equal(h.writes.length, 0);
});

test("an expired server deadline cannot launch even with an unexpired provider reference", async () => {
  const h = harness({ write: async (_path, options, current) => {
    current.server.attempts = [clone(attempt)]; current.server.order.paymentDueAt = "2026-09-06T00:30:00.000Z";
    return { data: clone(current.server), status: 201, idempotencyKey: options.idempotencyKey, idempotencyReplayed: false };
  } });
  await h.controller.begin(provider);
  assert.equal(h.controller.getState().pauseReason, "intent-not-launchable");
  assert.equal(h.launches.length, 0);
});

test("a provider disabled during creation cannot launch the returned intent", async () => {
  const h = harness({ write: async (_path, options, current) => {
    current.server.attempts = [clone(attempt)]; current.server.gateway.configured = false;
    return { data: clone(current.server), status: 201, idempotencyKey: options.idempotencyKey, idempotencyReplayed: false };
  } });
  await h.controller.begin(provider);
  assert.equal(h.controller.getState().failure.code, "PAYMENT_PROVIDER_UNAVAILABLE");
  assert.equal(h.launches.length, 0);
});

test("explicit provider check queries and reads without creating or invoking native", async () => {
  const h = harness(); h.setPaid();
  assert.equal(await h.controller.checkProvider(), "settled");
  assert.equal(h.reads.length, 2); assert.equal(h.reads[0].options.replayPolicy, "never");
  assert.equal(h.writes.length, 0); assert.equal(h.launches.length, 0);
});

test("a rejected creation cannot become retryable merely by pausing", async () => {
  const h = harness({ write: async () => { throw error("server", 409); } });
  await h.controller.begin(provider); h.controller.pause();
  assert.equal(h.controller.getState().canRetryUnconfirmed, false);
  assert.equal(await h.controller.retryUnconfirmed(), "blocked");
  assert.equal(h.writes.length, 1);
});

test("a refund failure may return refunding to paid without inventing an unpaid order", async () => {
  const h = harness(); h.setPaid(); h.server.order.paymentStatus = "refunding";
  await h.controller.load(); h.server.order.paymentStatus = "paid";
  assert.equal(await h.controller.load(), "settled");
  assert.equal(h.controller.getState().authority.order.paymentStatus, "paid");
  assert.equal(h.controller.getState().failure, null);
});

test("a succeeded attempt cannot regress to pending during later authority reads", async () => {
  const h = harness(); h.setPaid(); await h.controller.load();
  h.server.attempts[0].status = "pending";
  h.server.attempts[0].updatedAt = "2026-09-06T01:02:00.000Z";
  await h.controller.load();
  assert.equal(h.controller.getState().failure.code, "PAYMENT_ATTEMPT_REGRESSION");
  assert.equal(h.controller.getState().authority.attempts[0].status, "succeeded");
});

test("late native success after timeout cannot overwrite the settled observation", async () => {
  const native = deferred();
  const h = harness({ launch: () => native.promise, nativeReturnTimeoutMs: 5 });
  await h.controller.begin(provider);
  const reads = h.reads.length;
  native.resolve({ status: "success" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.controller.getState().lastReturn, "unknown");
  assert.equal(h.controller.getState().authority.order.paymentStatus, "unpaid");
  assert.equal(h.reads.length, reads);
});

test("invalid native return timeout is rejected before any work", () => {
  for (const nativeReturnTimeoutMs of [NaN, Infinity, 0, -1, 300001]) {
    assert.throws(() => createPaymentConfirmationController({ client: {}, orderId, sessionBinding: binding, currentSessionBinding: () => binding, nativeReturnTimeoutMs }), /等待配置/u);
  }
});

const missingOriginalIntent = () => new MobileApiError({ kind: "server", status: 404, code: "PAYMENT_INTENT_NOT_FOUND", message: "Original intent missing", traceId: "missing-original-trace" });
for (const method of ["load", "resume", "restore"]) {
  test(`missing intent ${method} preserves authority anomaly attention and blocks retry`, async () => {
    const h = harness({ write: async () => { throw error("timeout"); }, read: async (path, _options, current) => {
      if (path.includes("by-idempotency")) throw missingOriginalIntent();
      return clone(current.server);
    } });
    if (method !== "restore") await h.controller.begin(provider);
    const reference = method === "restore" ? { sessionBinding: binding, intent: { orderId, provider, idempotencyKey: attemptId }, creationUnconfirmed: true } : h.controller.getRecoveryReference();
    h.setPaid(); h.server.order.paymentAnomaly = "provider-conflict";
    const before = h.reads.length;
    assert.equal(method === "restore" ? await h.controller.restore(reference) : await h.controller[method](), "paused");
    assert.equal(h.reads.length - before, 2);
    assert.equal(h.controller.getState().pauseReason, "attention-required");
    assert.equal(h.controller.getState().authority.order.paymentAnomaly, "provider-conflict");
    assert.equal(h.controller.getState().failure, null);
    assert.deepEqual(h.controller.getRecoveryReference(), reference);
    assert.equal(h.controller.getState().attempt, null);
    assert.equal(await h.controller.retryUnconfirmed(), "blocked");
    assert.equal(h.writes.length, method === "restore" ? 0 : 1); assert.equal(h.launches.length, 0);
  });
}
for (const method of ["load", "resume", "restore"]) {
  for (const terminal of ["paid", "refunded", "cancelled"]) {
    test(`exact original intent 404 can ${method} a ${terminal} order without confirming the creation`, async () => {
      const h = harness({ write: async () => { throw error("timeout"); }, read: async (path, _options, current) => {
        if (path.includes("by-idempotency")) throw missingOriginalIntent();
        return clone(current.server);
      } });
      if (method !== "restore") await h.controller.begin(provider);
      const reference = method === "restore" ? { sessionBinding: binding, intent: { orderId, provider, idempotencyKey: attemptId }, creationUnconfirmed: true } : h.controller.getRecoveryReference();
      if (terminal === "cancelled") h.server.order.status = "cancelled";
      else { h.setPaid(); if (terminal === "refunded") { h.server.order.status = "refunded"; h.server.order.paymentStatus = "refunded"; h.server.attempts[0].status = "refunded"; } }
      const before = h.reads.length;
      const outcome = method === "restore" ? await h.controller.restore(reference) : await h.controller[method]();
      assert.equal(outcome, "settled"); assert.equal(h.controller.getState().attempt, null);
      assert.deepEqual(h.controller.getRecoveryReference(), reference);
      assert.equal(h.controller.getState().creationUnconfirmed, true);
      assert.deepEqual(h.reads.slice(before).map(call => call.path), [`/api/orders/${orderId}/payment-intents/by-idempotency/${reference.intent.idempotencyKey}`, `/api/orders/${orderId}/payment`]);
      assert.ok(h.reads.slice(before).every(call => call.options.method === undefined));
      assert.equal(h.writes.length, method === "restore" ? 0 : 1); assert.equal(h.launches.length, 0);
      assert.equal(await h.controller.retryUnconfirmed(), "blocked");
    });
  }
}
test("exact missing intent plus unpaid authority keeps the original 404 and retry intent", async () => {
  const h = harness({ write: async () => { throw error("timeout"); }, read: async (path, _options, current) => {
    if (path.includes("by-idempotency")) throw missingOriginalIntent();
    return clone(current.server);
  } });
  await h.controller.begin(provider); const reference = h.controller.getRecoveryReference(), before = h.reads.length;
  assert.equal(await h.controller.resume(), "paused");
  assert.equal(h.reads.length - before, 2); assert.deepEqual(h.controller.getRecoveryReference(), reference);
  assert.equal(h.controller.getState().failure.code, "PAYMENT_INTENT_NOT_FOUND");
  assert.equal(h.controller.getState().failure.traceId, "missing-original-trace");
  assert.equal(h.controller.getState().failure.recovery, "read");
  assert.equal(h.controller.getState().canRetryUnconfirmed, true);
  assert.equal(h.writes.length, 1); assert.equal(h.launches.length, 0);
});
for (const lookupError of [
  { kind: "server", status: 404, code: "ORDER_NOT_FOUND" },
  { kind: "server", status: 503, code: "PAYMENT_INTENT_NOT_FOUND" },
  { kind: "protocol", status: 404, code: "PAYMENT_INTENT_NOT_FOUND" },
  { kind: "authentication", status: 404, code: "PAYMENT_INTENT_NOT_FOUND" },
]) {
  test(`unrelated lookup failure never starts fallback authority GET: ${JSON.stringify(lookupError)}`, async () => {
    const h = harness({ read: async () => { throw new MobileApiError({ ...lookupError, message: "Synthetic unrelated error" }); } });
    await h.controller.restore({ sessionBinding: binding, intent: { orderId, provider, idempotencyKey: attemptId }, creationUnconfirmed: true });
    assert.equal(h.reads.length, 1); assert.equal(h.writes.length, 0); assert.equal(h.launches.length, 0);
  });
}
test("a known attempt disappearing from complete authority still fails its original binding", async () => {
  let missing = false;
  const h = harness({ read: async (path, _options, current) => {
    if (path.includes("by-idempotency")) { if (missing) throw missingOriginalIntent(); return clone(current.server.attempts[0]); }
    return clone(current.server);
  } });
  await h.controller.begin(provider); const before = h.reads.length, reference = h.controller.getRecoveryReference();
  missing = true; h.setPaid(); h.server.attempts = [];
  assert.equal(await h.controller.resume(), "paused"); assert.equal(h.reads.length - before, 2);
  assert.equal(h.controller.getState().failure.code, "PAYMENT_INTENT_MISSING_FROM_AUTHORITY");
  assert.equal(h.controller.getState().attempt.id, attemptId); assert.deepEqual(h.controller.getRecoveryReference(), reference);
  assert.equal(h.writes.length, 1); assert.equal(h.launches.length, 1);
});
test("pausing the original lookup prevents a subsequent fallback read", async () => {
  const lookup = deferred();
  const h = harness({ read: async () => { await lookup.promise; throw missingOriginalIntent(); } });
  const pending = h.controller.restore({ sessionBinding: binding, intent: { orderId, provider, idempotencyKey: attemptId }, creationUnconfirmed: true });
  await new Promise(resolve => setImmediate(resolve)); h.controller.pause(); lookup.resolve();
  assert.equal(await pending, "discarded"); assert.equal(h.reads.length, 1);
  assert.equal(h.controller.getState().pauseReason, "client-stopped"); assert.equal(h.writes.length, 0);
});
