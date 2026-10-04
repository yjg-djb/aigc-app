import { afterEach, expect, it, vi } from "vitest";
import { createMobileApiClient } from "../src/platform/network/apiClient";
import { createPaymentConfirmationController } from "../src/shared/payments/paymentConfirmationController";
import type { PaymentRecoveryReference } from "../src/shared/payments/paymentConfirmationController";
import type { PaymentAttempt, PaymentAuthorityRead } from "../src/shared/payments/paymentTypes";
import type { PhysicalPaymentAdapter } from "../src/platform/payments/physicalPaymentAdapter";

// Actual client, repository, decoders and controller, with only synthetic HTTP
// responses and a native boundary spy. No payment service or SDK is contacted.
const orderId = "98000000-0000-4000-8000-000000000001";
const key = "98000000-0000-4000-8000-000000000002";
const binding = "synthetic-phase28-account-A";
const exactPath = `/api/orders/${orderId}/payment-intents/by-idempotency/${key}`;
const authorityPath = `/api/orders/${orderId}/payment`;
const recovery: PaymentRecoveryReference = {
  sessionBinding: binding,
  intent: { orderId, provider: "contract_pay", idempotencyKey: key },
  creationUnconfirmed: true,
};
const controllers = new Set<ReturnType<typeof createPaymentConfirmationController>>();
afterEach(() => { for (const controller of controllers) controller.dispose(); controllers.clear(); });
function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}
function rejected(code = "PAYMENT_INTENT_NOT_FOUND", status = 404): Response {
  return json({ code, message: "Synthetic payment read failure", retryable: false }, status);
}
function authority(status: PaymentAuthorityRead["order"]["status"] = "paid", paymentStatus: PaymentAuthorityRead["order"]["paymentStatus"] = "paid"): PaymentAuthorityRead {
  return { order: { id: orderId, orderNo: "SYNTHETIC-28", status, paymentStatus,
    totalMinor: 1575, currency: "CNY", paymentDueAt: "2026-10-06T00:00:00.000Z", paymentAnomaly: null },
  attempts: [], hasMoreAttempts: false, gateway: { configured: true, providers: [recovery.intent.provider] } };
}
function attempt(): PaymentAttempt {
  return { id: "98000000-0000-4000-8000-000000000003", orderId, provider: recovery.intent.provider,
    providerPaymentId: "synthetic-provider-intent", amountMinor: 1575, currency: "CNY", status: "pending",
    providerExpiresAt: "2026-10-06T00:00:00.000Z", failureCode: null,
    createdAt: "2026-10-05T00:00:00.000Z", updatedAt: "2026-10-05T00:00:00.000Z" };
}
function deferred<T>() {
  let resolve: ((value: T) => void) | undefined;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve(value: T) { if (!resolve) throw Error("Deferred fixture not initialized"); resolve(value); } };
}
function harness(maximumPolls = 0) {
  let currentBinding: string | null = binding;
  let exact: () => Response | Promise<Response> = () => rejected();
  let order: () => Response | Promise<Response> = () => json(authority());
  const fetcher = vi.fn<typeof fetch>(async (input, options) => {
    const path = new URL(input instanceof Request ? input.url : input.toString()).pathname;
    if (options?.method !== "GET") throw Error(`Unexpected mutation: ${options?.method} ${path}`);
    if (path === exactPath) return exact();
    if (path === authorityPath) return order();
    throw Error(`Unexpected synthetic path: ${path}`);
  });
  const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 12000 },
    metadata: { platform: "ios", version: "synthetic-phase28" }, sessionProvider: {
      readAccessSession: async () => currentBinding ? { accessToken: "synthetic-token", sessionBinding: currentBinding } : null,
      recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
  const launch = vi.fn<PhysicalPaymentAdapter["launch"]>(async () => { throw Error("Unexpected native payment launch"); });
  const available = vi.fn<PhysicalPaymentAdapter["availability"]>(() => ({ status: "available" }));
  const wait = vi.fn(async () => { throw Error("Missing intent recovery must not silently poll"); });
  const controller = createPaymentConfirmationController({ client, orderId, sessionBinding: binding,
    currentSessionBinding: () => currentBinding, adapter: { availability: available, launch }, maximumPolls, wait });
  controllers.add(controller);
  return { controller, fetcher, launch, available, wait,
    setExact: (read: typeof exact) => { exact = read; }, setOrder: (read: typeof order) => { order = read; },
    switchSession: (value: string | null) => { currentBinding = value; },
    paths: () => fetcher.mock.calls.map(([input]) => new URL(input instanceof Request ? input.url : input.toString()).pathname),
  };
}
function expectReadOnly(h: ReturnType<typeof harness>, paths: readonly string[]) {
  expect(h.paths()).toEqual(paths);
  expect(h.fetcher.mock.calls.every(([, options]) => options?.method === "GET"
    && new Headers(options.headers).get("Authorization") === "Bearer synthetic-token"
    && !new Headers(options.headers).has("Idempotency-Key"))).toBe(true);
  expect(h.launch).not.toHaveBeenCalled();
  expect(h.available).not.toHaveBeenCalled();
  expect(h.wait).not.toHaveBeenCalled();
  expect(h.controller.getRecoveryReference()).toEqual(recovery);
}

it.each(["restore", "load", "resume"] as const)("%s reads the same order after an exact missing intent and retains the uncertain original key", async entry => {
  const h = harness();
  if (entry !== "restore") {
    h.setExact(() => rejected("SYNTHETIC_TEMPORARY_FAILURE", 503));
    expect(await h.controller.restore(recovery)).toBe("paused");
    h.fetcher.mockClear(); h.setExact(() => rejected());
  }
  const outcome = entry === "restore" ? await h.controller.restore(recovery) : await h.controller[entry]();
  expect(outcome).toBe("settled");
  expect(h.controller.getState()).toMatchObject({ authority: authority(), attempt: null, creationUnconfirmed: true, lastReturn: null });
  expectReadOnly(h, [exactPath, authorityPath]);
  expect(await h.controller.begin("contract_pay")).toBe("blocked");
  expect(await h.controller.retryUnconfirmed()).toBe("blocked");
  expectReadOnly(h, [exactPath, authorityPath]);
});

it.each([
  ["refunded", "refunded"], ["cancelled", "unpaid"], ["shipped", "paid"],
] as const)("accepts server terminal authority %s/%s without inferring the missing intent's identity", async (status, paymentStatus) => {
  const h = harness(), value = authority(status, paymentStatus);
  h.setOrder(() => json(value));
  expect(await h.controller.restore(recovery)).toBe("settled");
  expect(h.controller.getState()).toMatchObject({ authority: value, attempt: null, creationUnconfirmed: true });
  expectReadOnly(h, [exactPath, authorityPath]);
});

it("does not treat a missing intent plus unpaid order as proof of payment or permission for automatic creation", async () => {
  const h = harness(6), value = authority("pending_payment", "unpaid");
  h.setOrder(() => json(value));
  expect(await h.controller.restore(recovery)).toBe("paused");
  expect(h.controller.getState()).toMatchObject({ authority: value, attempt: null, creationUnconfirmed: true, phase: "paused", lastReturn: null,
    failure: { code: "PAYMENT_INTENT_NOT_FOUND", recovery: "read" } });
  expectReadOnly(h, [exactPath, authorityPath]);
  expect(await h.controller.begin("contract_pay")).toBe("blocked");
  expectReadOnly(h, [exactPath, authorityPath]);
});

it("does not infer an unknown intent from another listed payment attempt", async () => {
  const h = harness(6), value = { ...authority("pending_payment", "unpaid"), attempts: [attempt()] };
  h.setOrder(() => json(value));
  expect(await h.controller.restore(recovery)).toBe("paused");
  expect(h.controller.getState()).toMatchObject({ authority: value, attempt: null, creationUnconfirmed: true,
    failure: { code: "PAYMENT_INTENT_NOT_FOUND", recovery: "read" } });
  expectReadOnly(h, [exactPath, authorityPath]);
});

it("preserves an already confirmed creation marker when its exact key becomes unavailable", async () => {
  const h = harness(), confirmed = { ...recovery, creationUnconfirmed: false };
  expect(await h.controller.restore(confirmed)).toBe("settled");
  expect(h.controller.getState()).toMatchObject({ authority: authority(), attempt: null, creationUnconfirmed: false });
  expect(h.controller.getRecoveryReference()).toEqual(confirmed);
  expect(h.paths()).toEqual([exactPath, authorityPath]);
  expect(h.launch).not.toHaveBeenCalled();
});

it("does not retry an authority 404 carrying the same code after the exact intent was found", async () => {
  const h = harness(); h.setExact(() => json(attempt())); h.setOrder(() => rejected());
  expect(await h.controller.restore(recovery)).toBe("paused");
  expect(h.controller.getState()).toMatchObject({ authority: null, attempt: null,
    failure: { code: "PAYMENT_INTENT_NOT_FOUND" }, creationUnconfirmed: true });
  expectReadOnly(h, [exactPath, authorityPath]);
});

it.each([[404, "ORDER_NOT_FOUND"], [503, "PAYMENT_READ_UNAVAILABLE"]] as const)("retains uncertainty when the fallback authority fails with %s/%s", async (status, code) => {
  const h = harness(); h.setOrder(() => rejected(code, status));
  expect(await h.controller.restore(recovery)).toBe("paused");
  expect(h.controller.getState()).toMatchObject({ authority: null, attempt: null, creationUnconfirmed: true, failure: { code } });
  expectReadOnly(h, [exactPath, authorityPath]);
});

it.each(["wrong-order", "invalid-money"] as const)("rejects fallback authority with %s at the typed repository boundary", async invalid => {
  const h = harness(), original = authority();
  const value = { ...original, order: { ...original.order,
    ...(invalid === "wrong-order" ? { id: "98000000-0000-4000-8000-000000000099" } : { totalMinor: 15.75 }) } };
  h.setOrder(() => json(value));
  expect(await h.controller.restore(recovery)).toBe("paused");
  expect(h.controller.getState()).toMatchObject({ authority: null, attempt: null, creationUnconfirmed: true,
    failure: { code: invalid === "wrong-order" ? "PAYMENT_ORDER_TARGET_MISMATCH" : "INVALID_PAYMENT_API_RESPONSE" } });
  expectReadOnly(h, [exactPath, authorityPath]);
});

it("does not adopt a terminal order that omits an already verified attempt from its complete history", async () => {
  const h = harness(), originalAttempt = attempt(), value = { ...authority("pending_payment", "unpaid"), attempts: [originalAttempt] };
  h.setExact(() => json(originalAttempt)); h.setOrder(() => json(value));
  expect(await h.controller.restore(recovery)).toBe("paused");
  expect(h.controller.getState()).toMatchObject({ authority: value, attempt: originalAttempt, creationUnconfirmed: false });
  h.setExact(() => rejected()); h.setOrder(() => json(authority())); h.fetcher.mockClear();
  expect(await h.controller.load()).toBe("paused");
  expect(h.paths()).toEqual([exactPath, authorityPath]);
  expect(h.controller.getState()).toMatchObject({ authority: value, attempt: originalAttempt, creationUnconfirmed: false,
    failure: { code: "PAYMENT_INTENT_MISSING_FROM_AUTHORITY" } });
  expect(h.launch).not.toHaveBeenCalled();
});

it("can later verify the same original key normally instead of permanently replacing it with an order-only read", async () => {
  const h = harness(), unpaid = authority("pending_payment", "unpaid"); h.setOrder(() => json(unpaid));
  expect(await h.controller.restore(recovery)).toBe("paused");
  const succeeded: PaymentAttempt = { ...attempt(), status: "succeeded", updatedAt: "2026-10-05T00:01:00.000Z" };
  const paid = { ...authority(), attempts: [succeeded] };
  h.setExact(() => json(succeeded)); h.setOrder(() => json(paid)); h.fetcher.mockClear();
  expect(await h.controller.load()).toBe("settled");
  expect(h.paths()).toEqual([exactPath, authorityPath]);
  expect(h.controller.getState()).toMatchObject({ authority: paid, attempt: succeeded, creationUnconfirmed: false });
  expect(h.controller.getRecoveryReference()).toEqual({ ...recovery, creationUnconfirmed: false });
  expect(h.launch).not.toHaveBeenCalled();
});

it("does not mask a later authority regression after order-only recovery established refunded state", async () => {
  const h = harness(), refunded = authority("refunded", "refunded"); h.setOrder(() => json(refunded));
  expect(await h.controller.restore(recovery)).toBe("settled");
  h.setOrder(() => json(authority())); h.fetcher.mockClear();
  expect(await h.controller.load()).toBe("paused");
  expect(h.controller.getState()).toMatchObject({ authority: refunded, failure: { code: "PAYMENT_AUTHORITY_REGRESSION" }, creationUnconfirmed: true });
  expectReadOnly(h, [exactPath, authorityPath]);
});

it("does not read authority after the original-key response arrives for a replaced account", async () => {
  const h = harness(), started = deferred<void>(), response = deferred<Response>();
  h.setExact(() => { started.resolve(); return response.promise; });
  const pending = h.controller.restore(recovery); await started.promise;
  h.switchSession("synthetic-phase28-account-B"); response.resolve(rejected());
  expect(await pending).toBe("discarded");
  expect(h.paths()).toEqual([exactPath]);
  expect(h.controller.getState()).toMatchObject({ phase: "unavailable", authority: null, reference: null });
  expect(h.launch).not.toHaveBeenCalled();
});

it("discards a late fallback authority across observed account A to B to A", async () => {
  const h = harness(), started = deferred<void>(), response = deferred<Response>();
  h.setOrder(() => { started.resolve(); return response.promise; });
  const pending = h.controller.restore(recovery); await started.promise;
  h.switchSession("synthetic-phase28-account-B"); expect(h.controller.getState().phase).toBe("unavailable");
  h.switchSession(binding); response.resolve(json(authority()));
  expect(await pending).toBe("discarded");
  expect(h.controller.getState()).toMatchObject({ phase: "unavailable", authority: null, reference: null });
  expect(await h.controller.load()).toBe("blocked");
  expect(h.paths()).toEqual([exactPath, authorityPath]);
});

it("does not publish a fallback response after pause and only resumes on a fresh explicit read", async () => {
  const h = harness(), started = deferred<void>(), response = deferred<Response>();
  h.setOrder(() => { started.resolve(); return response.promise; });
  const pending = h.controller.restore(recovery); await started.promise;
  h.controller.pause(); response.resolve(json(authority()));
  expect(await pending).toBe("discarded");
  expect(h.controller.getState()).toMatchObject({ phase: "paused", authority: null, pauseReason: "client-stopped", creationUnconfirmed: true });
  h.setOrder(() => json(authority())); h.fetcher.mockClear();
  expect(await h.controller.resume()).toBe("settled");
  expectReadOnly(h, [exactPath, authorityPath]);
});

it("does not start the fallback GET while backgrounded and foreground return only reads the retained original reference", async () => {
  const h = harness(), started = deferred<void>(), response = deferred<Response>(), settled = deferred<void>();
  h.setExact(() => { started.resolve(); return response.promise; });
  const pending = h.controller.restore(recovery); await started.promise;
  h.controller.setAppActive(false); response.resolve(rejected());
  expect(await pending).toBe("discarded"); expect(h.paths()).toEqual([exactPath]);
  h.setExact(() => rejected()); h.fetcher.mockClear();
  h.controller.subscribe(() => { if (h.controller.getState().phase === "settled") settled.resolve(); });
  h.controller.setAppActive(true); await settled.promise;
  expectReadOnly(h, [exactPath, authorityPath]);
});

it("keeps a disposed controller's delayed order response out of a replacement controller for the same account and order", async () => {
  const old = harness(), started = deferred<void>(), response = deferred<Response>();
  old.setOrder(() => { started.resolve(); return response.promise; });
  const pending = old.controller.restore(recovery); await started.promise; old.controller.dispose();
  const fresh = harness(); fresh.setOrder(() => json(authority("refunded", "refunded")));
  expect(await fresh.controller.restore(recovery)).toBe("settled"); response.resolve(json(authority()));
  expect(await pending).toBe("discarded");
  expect(old.controller.getState()).toMatchObject({ phase: "idle", authority: null, reference: null });
  expect(fresh.controller.getState()).toMatchObject({ authority: authority("refunded", "refunded"), creationUnconfirmed: true });
  expectReadOnly(fresh, [exactPath, authorityPath]);
});

it("locks simultaneous recovery actions across both GETs without duplicating the fallback read", async () => {
  const h = harness(), started = deferred<void>(), response = deferred<Response>();
  h.setOrder(() => { started.resolve(); return response.promise; });
  const pending = h.controller.restore(recovery); await started.promise;
  expect(await h.controller.load()).toBe("blocked"); expect(await h.controller.resume()).toBe("blocked");
  expect(await h.controller.restore(recovery)).toBe("blocked"); response.resolve(json(authority()));
  expect(await pending).toBe("settled"); expectReadOnly(h, [exactPath, authorityPath]);
});

it.each([
  [404, "ORDER_NOT_FOUND"], [403, "PAYMENT_INTENT_NOT_FOUND"], [500, "PAYMENT_INTENT_NOT_FOUND"], [409, "PAYMENT_INTENT_NOT_FOUND"],
] as const)("does not hide a nonmatching HTTP %s/%s behind a different order read", async (status, code) => {
  const h = harness(); h.setExact(() => rejected(code, status));
  expect(await h.controller.restore(recovery)).toBe("paused");
  expect(h.controller.getState()).toMatchObject({ authority: null, failure: { code }, creationUnconfirmed: true });
  expectReadOnly(h, [exactPath]);
});
