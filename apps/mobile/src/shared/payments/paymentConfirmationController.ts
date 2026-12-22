import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { physicalPaymentAdapter, type PhysicalPaymentAdapter } from "../../platform/payments/physicalPaymentAdapter.ts";
import { createPaymentRepository, PaymentIntentLookupNotFoundError } from "./paymentRepository.ts";
import { assertPaymentAttemptProgress, assertPaymentAuthorityProgress, initialPaymentConfirmationState, paymentConfirmationFailure, paymentIsSettled, type PaymentConfirmationState, type PaymentReturnObservation } from "./paymentConfirmationState.ts";
import type { PaymentAuthorityRead, PaymentIntentReference, RecoveredPaymentIntent } from "./paymentTypes.ts";
import { createWechatpayActionRepository } from "./wechatpayActionRepository.ts";
import { decodeWechatpayAction, type WechatpayActionRead } from "./wechatpayActionDecoder.ts";
import { createAlipayActionRepository } from "./alipayActionRepository.ts";
import { decodeAlipayAction, type AlipayActionRead } from "./alipayActionDecoder.ts";

export type PaymentConfirmationOutcome = "settled" | "paused" | "blocked" | "discarded";
/** Reference-only handoff for the repository/storage owner. No provider parameters or authoritative facts. */
export type PaymentRecoveryReference = {
  readonly sessionBinding: string;
  readonly intent: PaymentIntentReference;
  readonly creationUnconfirmed: boolean;
};
export type PaymentConfirmationOptions = {
  readonly client: MobileApiClient;
  readonly orderId: string;
  readonly sessionBinding: string;
  readonly currentSessionBinding: () => string | null;
  readonly adapter?: PhysicalPaymentAdapter;
  /** Explicit candidate wiring; neither configuration nor this controller grants native admission. */
  readonly wechatpay?: { readonly appId: string; readonly merchantId: string };
  readonly alipay?: { readonly appId: string; readonly sellerId: string; readonly notifyUrl: string; readonly actionRoute?: "alipay-candidate" | "physical-commerce-candidate" };
  readonly maximumPolls?: number;
  readonly nativeReturnTimeoutMs?: number;
  readonly wait?: (delayMs: number, signal: AbortSignal) => Promise<void>;
  readonly now?: () => number;
};

function returnObservation(value: unknown): PaymentReturnObservation {
  if (!value || typeof value !== "object" || !("status" in value)) return "unknown";
  const status = value.status;
  return status === "returned" || status === "cancelled" || status === "not-installed" || status === "unavailable" ? status : "unknown";
}

/** Screen-owned local state. Opening a page or restoring a reference never creates or launches payment. */
export function createPaymentConfirmationController(options: PaymentConfirmationOptions) {
  const maximumPolls = options.maximumPolls ?? 6;
  const nativeReturnTimeoutMs = options.nativeReturnTimeoutMs ?? 120_000;
  if (!Number.isInteger(maximumPolls) || maximumPolls < 0 || maximumPolls > 20) {
    throw new MobileApiError({ kind: "configuration", code: "PAYMENT_POLL_LIMIT_INVALID", message: "支付观察次数配置无效。" });
  }
  if (!Number.isInteger(nativeReturnTimeoutMs) || nativeReturnTimeoutMs < 1 || nativeReturnTimeoutMs > 300_000) {
    throw new MobileApiError({ kind: "configuration", code: "PAYMENT_NATIVE_TIMEOUT_INVALID", message: "支付返回等待配置无效。" });
  }
  let state: PaymentConfirmationState = initialPaymentConfirmationState;
  let disposed = false, busy = false, epoch = 0;
  let appActive = true, nativeReturnPending = false;
  let foregroundRecovery: "read" | "refresh" | null = null;
  let observation: AbortController | null = null;
  const listeners = new Set<() => void>();
  const adapter = options.adapter ?? physicalPaymentAdapter;
  const repository = createPaymentRepository(options.client, options.sessionBinding, () => disposed || !appActive ? null : options.currentSessionBinding());
  const wechatpay = options.wechatpay ? Object.freeze({ ...options.wechatpay }) : null;
  const actions = wechatpay ? createWechatpayActionRepository(options.client, repository, {
    ...wechatpay, sessionBinding: options.sessionBinding,
    currentSessionBinding: () => disposed || observation?.signal.aborted ? null : options.currentSessionBinding(), now: options.now,
  }) : null;
  const alipay = options.alipay ? Object.freeze({ ...options.alipay }) : null;
  const alipayActions = alipay ? createAlipayActionRepository(options.client, repository, {
    ...alipay, sessionBinding: options.sessionBinding,
    currentSessionBinding: () => disposed || observation?.signal.aborted ? null : options.currentSessionBinding(), now: options.now,
  }) : null;
  function nativeAvailable(provider: string): boolean {
    return (provider !== "wechatpay" || (actions !== null && typeof adapter.launchWechatpay === "function"))
      && (provider !== "alipay" || (alipayActions !== null && typeof adapter.launchAlipay === "function"))
      && adapter.availability(provider).status === "available";
  }

  function publish(next: PaymentConfirmationState) {
    state = next;
    for (const listener of listeners) listener();
  }
  function validSession(): boolean {
    if (disposed) return false;
    if (options.sessionBinding.length >= 16 && options.currentSessionBinding() === options.sessionBinding) return true;
    disposed = true; epoch++; observation?.abort();
    publish({ ...initialPaymentConfirmationState, phase: "unavailable" }); listeners.clear();
    return false;
  }
  function current(ticket: number): boolean { return validSession() && epoch === ticket; }
  function accept(authority: PaymentAuthorityRead, recovered?: RecoveredPaymentIntent, returned?: PaymentReturnObservation) {
    if (authority.order.id !== options.orderId) throw new MobileApiError({ kind: "protocol", code: "PAYMENT_ORDER_TARGET_MISMATCH", message: "支付状态不属于当前订单。" });
    assertPaymentAuthorityProgress(state.authority, authority);
    const attempt = recovered?.attempt ?? (state.attempt ? authority.attempts.find(item => item.id === state.attempt?.id) ?? state.attempt : null);
    if (state.attempt && attempt) assertPaymentAttemptProgress(state.attempt, attempt);
    if (attempt && !authority.hasMoreAttempts && !authority.attempts.some(item => item.id === attempt.id)) {
      throw new MobileApiError({ kind: "protocol", code: "PAYMENT_INTENT_MISSING_FROM_AUTHORITY", message: "订单支付意图尚无法核对，请重新读取订单。" });
    }
    publish({ ...state, authority, attempt, lastReturn: returned ?? state.lastReturn, phase: paymentIsSettled(authority) ? "settled" : "confirming",
      ...(recovered ? { creationUnconfirmed: false, canRetryUnconfirmed: false } : {}), failure: null, pauseReason: null });
  }
  function pause(reason: PaymentConfirmationState["pauseReason"]): PaymentConfirmationOutcome {
    publish({ ...state, phase: "paused", pauseReason: reason }); return "paused";
  }
  async function observe(authority: PaymentAuthorityRead, ticket: number, signal: AbortSignal, returned?: PaymentReturnObservation): Promise<PaymentConfirmationOutcome> {
    accept(authority, undefined, returned);
    for (let count = 0; count <= maximumPolls; count++) {
      if (!current(ticket)) return "discarded";
      if (state.authority?.order.paymentAnomaly) return pause("attention-required");
      if (state.phase === "settled") return "settled";
      if (count === maximumPolls) return pause("attempt-limit");
      await (options.wait ?? waitForPaymentPoll)(1500, signal);
      if (!current(ticket)) return "discarded";
      const next = await repository.getAuthority(options.orderId);
      if (!current(ticket)) return "discarded";
      accept(next);
    }
    return "paused";
  }
  async function run(operation: (ticket: number, signal: AbortSignal) => Promise<PaymentConfirmationOutcome>): Promise<PaymentConfirmationOutcome> {
    if (!validSession() || busy || !appActive) return "blocked";
    busy = true;
    const ticket = ++epoch;
    const abort = new AbortController(); observation = abort;
    try {
      return await operation(ticket, abort.signal);
    } catch (error) {
      if (!current(ticket)) return "discarded";
      const failure = paymentConfirmationFailure(error, state.creationUnconfirmed);
      publish({ ...state, phase: "paused", pauseReason: "error", failure,
        canRetryUnconfirmed: state.creationUnconfirmed && (failure.recovery === "same-key" || (state.canRetryUnconfirmed && failure.recovery === "read")) });
      return "paused";
    } finally {
      busy = false;
      if (epoch === ticket) observation = null;
      recoverForeground();
    }
  }
  function unavailable(code: string): PaymentConfirmationOutcome {
    publish({ ...state, phase: "unavailable", failure: { code, message: "当前支付能力尚未开放，请保留订单稍后查看。", traceId: null, recovery: "read" } });
    return "blocked";
  }
  async function launchVerifiedAttempt(
    reference: PaymentIntentReference,
    authority: PaymentAuthorityRead,
    attempt: PaymentAuthorityRead["attempts"][number],
    ticket: number,
    signal: AbortSignal,
  ): Promise<PaymentConfirmationOutcome> {
    if (!authority.gateway.configured || !authority.gateway.providers.includes(reference.provider)) return unavailable("PAYMENT_PROVIDER_UNAVAILABLE");
    const now = (options.now ?? Date.now)();
    if (authority.order.status !== "pending_payment" || authority.order.paymentStatus !== "unpaid"
      || attempt.status !== "pending" || !attempt.providerPaymentId || !Number.isFinite(now)
      || authority.order.paymentDueAt === null || Date.parse(authority.order.paymentDueAt) <= now
      || (attempt.providerExpiresAt !== null && Date.parse(attempt.providerExpiresAt) <= now)) return pause("intent-not-launchable");
    if (!nativeAvailable(reference.provider)) return unavailable("PAYMENT_NATIVE_UNAVAILABLE");
    let action: WechatpayActionRead | AlipayActionRead | null = null;
    if (reference.provider === "wechatpay" && actions) {
      action = await actions.read(reference);
      if (!current(ticket)) return "discarded";
      if (action.status !== "ready") {
        const latest = await repository.getAuthority(options.orderId);
        if (!current(ticket)) return "discarded";
        return observe(latest, ticket, signal);
      }
    }
    if (reference.provider === "alipay" && alipayActions) {
      action = await alipayActions.read(reference);
      if (!current(ticket)) return "discarded";
      if (action.status !== "ready") {
        const latest = await repository.getAuthority(options.orderId);
        if (!current(ticket)) return "discarded";
        return observe(latest, ticket, signal);
      }
    }
    publish({ ...state, phase: "launching", lastReturn: null });
    if (!current(ticket)) return "discarded";
    // Subscribers and elapsed reads may change admission/session/time. Check at the actual handoff boundary.
    const availableAtHandoff = nativeAvailable(reference.provider);
    if (!current(ticket)) return "discarded";
    if (!availableAtHandoff) return unavailable("PAYMENT_NATIVE_UNAVAILABLE");
    const input = { productKind: "physical-order" as const, orderId: options.orderId, attemptId: attempt.id, provider: reference.provider };
    const checked = reference.provider === "wechatpay" && action && wechatpay ? decodeWechatpayAction(action, {
      ...wechatpay, orderId: options.orderId, attemptId: attempt.id, providerPaymentId: attempt.providerPaymentId,
    }, (options.now ?? Date.now)()) : null;
    let launch = () => adapter.launch(input);
    if (reference.provider === "wechatpay") {
      const launchWechatpay = adapter.launchWechatpay;
      if (checked?.status !== "ready" || typeof launchWechatpay !== "function") return unavailable("PAYMENT_NATIVE_UNAVAILABLE");
      const handoff = Object.freeze({ ...input, provider: "wechatpay" as const, action: checked.action });
      launch = () => launchWechatpay.call(adapter, handoff);
    }
    if (reference.provider === "alipay") {
      const checkedAlipay = action && alipay ? decodeAlipayAction(action, { ...alipay, orderId: options.orderId, attemptId: attempt.id,
        idempotencyKey: reference.idempotencyKey, providerPaymentId: attempt.providerPaymentId, amountMinor: attempt.amountMinor,
        currency: attempt.currency, orderDueAt: authority.order.paymentDueAt }, (options.now ?? Date.now)()) : null;
      const launchAlipay = adapter.launchAlipay;
      if (checkedAlipay?.status !== "ready" || typeof launchAlipay !== "function") return unavailable("PAYMENT_NATIVE_UNAVAILABLE");
      const handoff = Object.freeze({ ...input, provider: "alipay" as const, action: checkedAlipay.action });
      launch = () => launchAlipay.call(adapter, handoff);
    }
    if (!current(ticket)) return "discarded";
    const returned = await waitForNativeReturn(
      () => { nativeReturnPending = true; return launch(); },
      nativeReturnTimeoutMs, signal,
    );
    if (!current(ticket)) return "discarded";
    nativeReturnPending = false;
    // Publish the wallet observation together with the validated post-return order, never the pre-launch snapshot.
    publish({ ...state, phase: "confirming" });
    if (!current(ticket)) return "discarded";
    const refreshed = await repository.refresh(options.orderId);
    if (!current(ticket)) return "discarded";
    return observe(refreshed, ticket, signal, returned);
  }
  async function createAndLaunch(reference: PaymentIntentReference, ticket: number, signal: AbortSignal): Promise<PaymentConfirmationOutcome> {
    publish({ ...state, phase: "creating", creationUnconfirmed: true, canRetryUnconfirmed: false, failure: null });
    if (!current(ticket)) return "discarded";
    const recovered = await repository.createIntent(reference);
    if (!current(ticket)) return "discarded";
    accept(recovered.authority, recovered);
    if (!current(ticket)) return "discarded";
    if (state.phase === "settled") return "settled";
    if (recovered.authority.order.paymentAnomaly) return pause("attention-required");
    return launchVerifiedAttempt(reference, recovered.authority, recovered.attempt, ticket, signal);
  }
  function resume(): Promise<PaymentConfirmationOutcome> {
    return run(async (ticket, signal) => {
      publish({ ...state, phase: "reading" });
      if (!current(ticket)) return "discarded";
      if (state.reference) {
        const read = await recoverForRead(state.reference, ticket);
        if (!read || !current(ticket)) return "discarded";
        accept(read.authority, read.recovered);
        if (!current(ticket)) return "discarded";
        if (read.missing) {
          if (read.authority.order.paymentAnomaly) return pause("attention-required");
          if (state.phase === "settled") return "settled";
          throw read.missing;
        }
        return observe(read.authority, ticket, signal);
      }
      const authority = await repository.getAuthority(options.orderId);
      if (!current(ticket)) return "discarded";
      return observe(authority, ticket, signal);
    });
  }

  async function recoverForRead(reference: PaymentIntentReference, ticket: number): Promise<{
    readonly authority: PaymentAuthorityRead; readonly recovered?: RecoveredPaymentIntent; readonly missing?: MobileApiError;
  } | null> {
    try {
      const recovered = await repository.recoverIntent(reference);
      return { authority: recovered.authority, recovered };
    } catch (error) {
      // A missing lookup is not an absent creation receipt. Only this read path can fall back to order facts.
      if (!(error instanceof PaymentIntentLookupNotFoundError) || error.kind !== "server" || error.status !== 404 || error.code !== "PAYMENT_INTENT_NOT_FOUND") throw error;
      if (!current(ticket)) return null;
      return { authority: await repository.getAuthority(options.orderId), missing: error };
    }
  }

  function checkProvider(): Promise<PaymentConfirmationOutcome> {
    return run(async (ticket, signal) => {
      publish({ ...state, phase: "reading" });
      if (!current(ticket)) return "discarded";
      const authority = await repository.refresh(options.orderId);
      if (!current(ticket)) return "discarded";
      return observe(authority, ticket, signal);
    });
  }
  function load(): Promise<PaymentConfirmationOutcome> {
    return run(async ticket => {
      publish({ ...state, phase: "reading" });
      if (!current(ticket)) return "discarded";
      const read = state.reference ? await recoverForRead(state.reference, ticket) : null;
      if (!current(ticket)) return "discarded";
      const authority = read?.authority ?? await repository.getAuthority(options.orderId);
      if (!current(ticket)) return "discarded";
      accept(authority, read?.recovered);
      if (!current(ticket)) return "discarded";
      if (authority.order.paymentAnomaly) return pause("attention-required");
      if (read?.missing && state.phase !== "settled") throw read.missing;
      return state.phase === "settled" ? "settled" : pause(authority.order.paymentAnomaly ? "attention-required" : null);
    });
  }
  function recoverForeground(): void {
    if (!appActive || busy || !foregroundRecovery || !validSession()) return;
    const recovery = foregroundRecovery; foregroundRecovery = null; nativeReturnPending = false;
    // Only a handoff actually dispatched by this controller authorizes a return query.
    // Every other foreground restoration is an original-reference GET, never creation or launch.
    void (recovery === "refresh" ? checkProvider() : load());
  }
  function stopObservation(): void {
    epoch++; observation?.abort();
    publish({ ...state, phase: "paused", pauseReason: "client-stopped", canRetryUnconfirmed: (state.creationUnconfirmed && state.phase === "creating") || state.canRetryUnconfirmed });
  }

  return {
    providerAvailable(provider: string): boolean { return validSession() && nativeAvailable(provider); },
    setAppActive(active: boolean): void {
      if (!validSession() || appActive === active) return;
      appActive = active;
      if (!active) {
        foregroundRecovery = nativeReturnPending ? "refresh" : "read";
        if (state.phase !== "settled") stopObservation();
      } else recoverForeground();
    },
    getState(): PaymentConfirmationState { validSession(); return state; },
    getRecoveryReference(): PaymentRecoveryReference | null {
      return validSession() && state.reference ? { sessionBinding: options.sessionBinding, intent: { ...state.reference }, creationUnconfirmed: state.creationUnconfirmed } : null;
    },
    subscribe(listener: () => void): () => void {
      if (validSession()) listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    load,
    begin(provider: string): Promise<PaymentConfirmationOutcome> {
      if (!validSession() || busy || state.reference) return Promise.resolve("blocked");
      return run(async (ticket, signal) => {
        publish({ ...state, phase: "reading", failure: null });
        if (!current(ticket)) return "discarded";
        const authority = await repository.getAuthority(options.orderId);
        if (!current(ticket)) return "discarded";
        accept(authority);
        if (!current(ticket)) return "discarded";
        if (state.phase === "settled") return "settled";
        if (authority.order.paymentAnomaly) return pause("attention-required");
        if (authority.order.status !== "pending_payment" || authority.order.paymentStatus !== "unpaid") return pause("intent-not-launchable");
        // An existing or truncated intent history cannot authorize another payment creation.
        if (authority.hasMoreAttempts || authority.attempts.some(item => item.status === "pending")) return pause("intent-not-launchable");
        if (!authority.gateway.configured || !authority.gateway.providers.includes(provider)) return unavailable("PAYMENT_PROVIDER_UNAVAILABLE");
        if (!nativeAvailable(provider)) return unavailable("PAYMENT_NATIVE_UNAVAILABLE");
        const reference = { orderId: options.orderId, provider, idempotencyKey: createSessionBoundIdempotencyKey(options.sessionBinding, "payment-intent-create") };
        state = { ...state, reference };
        return createAndLaunch(reference, ticket, signal);
      });
    },
    retryUnconfirmed(): Promise<PaymentConfirmationOutcome> {
      if (!validSession() || busy || !state.reference || !state.creationUnconfirmed || !state.canRetryUnconfirmed
        || (state.authority && (paymentIsSettled(state.authority) || state.authority.order.paymentAnomaly))) return Promise.resolve("blocked");
      const reference = state.reference;
      if (!nativeAvailable(reference.provider)) return Promise.resolve(unavailable("PAYMENT_NATIVE_UNAVAILABLE"));
      return run((ticket, signal) => createAndLaunch(reference, ticket, signal));
    },
    relaunchExisting(): Promise<PaymentConfirmationOutcome> {
      if (!validSession() || busy || !state.reference || state.creationUnconfirmed || state.reference.provider !== "alipay"
        || (state.authority && (paymentIsSettled(state.authority) || state.authority.order.paymentAnomaly))) return Promise.resolve("blocked");
      const reference = state.reference;
      if (!nativeAvailable(reference.provider)) return Promise.resolve(unavailable("PAYMENT_NATIVE_UNAVAILABLE"));
      return run(async (ticket, signal) => {
        publish({ ...state, phase: "reading", failure: null });
        if (!current(ticket)) return "discarded";
        const read = await recoverForRead(reference, ticket);
        if (!read || !current(ticket)) return "discarded";
        accept(read.authority, read.recovered);
        if (!current(ticket)) return "discarded";
        if (state.phase === "settled") return "settled";
        if (read.authority.order.paymentAnomaly) return pause("attention-required");
        const pendingAttempt = read.recovered?.attempt
          ?? read.authority.attempts.find(item => item.status === "pending" && item.provider === reference.provider && item.providerPaymentId !== null);
        if (!pendingAttempt) return pause("intent-not-launchable");
        return launchVerifiedAttempt(reference, read.authority, pendingAttempt, ticket, signal);
      });
    },
    restore(recovery: PaymentRecoveryReference): Promise<PaymentConfirmationOutcome> {
      if (!validSession() || busy || state.reference || recovery.sessionBinding !== options.sessionBinding || recovery.intent.orderId !== options.orderId || typeof recovery.creationUnconfirmed !== "boolean") return Promise.resolve("blocked");
      state = { ...state, reference: { ...recovery.intent }, creationUnconfirmed: recovery.creationUnconfirmed, canRetryUnconfirmed: recovery.creationUnconfirmed };
      return resume();
    },
    resume,
    checkProvider,
    pause(): void {
      if (!validSession() || state.phase === "settled") return;
      foregroundRecovery = null; nativeReturnPending = false;
      stopObservation();
    },
    dispose(): void {
      disposed = true; epoch++; observation?.abort(); observation = null; foregroundRecovery = null; nativeReturnPending = false;
      state = initialPaymentConfirmationState; listeners.clear();
    },
  };
}

function waitForNativeReturn(launch: () => Promise<unknown>, timeoutMs: number, signal: AbortSignal): Promise<PaymentReturnObservation> {
  if (signal.aborted) return Promise.resolve("unknown");
  return new Promise(resolve => {
    let settled = false;
    const finish = (value: PaymentReturnObservation) => {
      if (settled) return;
      settled = true; clearTimeout(timer); signal.removeEventListener("abort", aborted); resolve(value);
    };
    const aborted = () => finish("unknown");
    const timer = setTimeout(() => finish("unknown"), timeoutMs);
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) { aborted(); return; }
    // Both thrown and rejected native errors are visible as unknown; no collection is inferred.
    try { void launch().then(value => finish(returnObservation(value)), () => finish("unknown")); }
    catch { finish("unknown"); }
  });
}

function waitForPaymentPoll(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const complete = () => { clearTimeout(timer); signal.removeEventListener("abort", complete); resolve(); };
    const timer = setTimeout(complete, delayMs);
    signal.addEventListener("abort", complete, { once: true });
    if (signal.aborted) complete();
  });
}
