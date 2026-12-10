import { classifyCheckoutPreflightFailure } from "./checkoutFailure.ts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { MobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundFingerprintIdempotencyKey, createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { createSessionBoundCommerceCheckoutRepository, type CommerceCheckoutRepository } from "../../shared/commerce/commerceSessionRepository.ts";
import type { CommerceOrderReceipt, CommercePreflightReceipt } from "../../shared/commerce/commerceRepository.ts";
import { classifyCommerceMutationFailure, type CommerceMutationFailure } from "../../shared/commerce/commerceMutationState.ts";
import type { CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
import { captureCommerceSnapshot } from "../../shared/commerce/commerceSnapshot.ts";
import {
  assertAuthoritativeOrder,
  assertCheckoutAuthority,
  assertCheckoutPreflight,
  assertRecoveredAuthoritativeOrder,
  type CommerceCheckoutSnapshot,
} from "./checkoutModel.ts";

type CheckoutFailure = CommerceMutationFailure & {
  readonly phase: "preflight" | "create";
  readonly requestId: string | null;
};

export type CheckoutControllerState =
  | { readonly status: "idle" }
  | { readonly status: "recovering" }
  | { readonly status: "preflighting" }
  | { readonly status: "preflight-ready"; readonly snapshot: CommerceCheckoutSnapshot; readonly receipt: CommercePreflightReceipt }
  | { readonly status: "creating"; readonly snapshot: CommerceCheckoutSnapshot; readonly receipt: CommercePreflightReceipt }
  | { readonly status: "failure"; readonly failure: CheckoutFailure }
  | {
      readonly status: "success";
      readonly order: CommerceOrder;
      readonly orderReceipt: CommerceOrderReceipt;
      readonly preflightReceipt: CommercePreflightReceipt | null;
    };

type PendingCreate = {
  readonly idempotencyKey: string;
  readonly sessionBindingId: string;
  readonly snapshot: CommerceCheckoutSnapshot;
  readonly preflightReceipt: CommercePreflightReceipt;
  readonly authorityChecked: boolean;
  readonly intentPrepared: boolean;
};

type PendingRecovery = { readonly idempotencyKey: string | null; readonly sessionBindingId: string };
type CheckoutScope = { readonly binding: string; readonly active: () => boolean; readonly repository: CommerceCheckoutRepository };

function checkoutRecoverySessionId(sessionBinding: string, recoveryScope: string): string {
  return createSessionBoundFingerprintIdempotencyKey(sessionBinding, "commerce-order-create", recoveryScope === "cart" ? "checkout-submission-recovery-v1" : `checkout-submission-recovery-v1:${recoveryScope}`);
}

function checkoutWriteFailure(error: unknown, receiptVerified: boolean): CommerceMutationFailure {
  const failure = classifyCommerceMutationFailure(error);
  // A later GET/consume error cannot erase a successfully verified order receipt.
  return receiptVerified && failure.retryPolicy === "none" ? { ...failure, retryPolicy: "same-key" } : failure;
}

export function useCheckoutController(
  sessionBinding: string | null,
  onRefreshAuthority: (reasonCode?: string) => void,
  recoveryScope = "cart",
  autoRefreshOnPreflightConflict = true,
) {
  const [state, setState] = useState<CheckoutControllerState>(sessionBinding ? { status: "recovering" } : { status: "idle" });
  const [hasPendingCreate, setHasPendingCreate] = useState(Boolean(sessionBinding));
  const mounted = useRef(true);
  const lastPreflight = useRef<CommerceCheckoutSnapshot | null>(null);
  const preflightInFlight = useRef<object | null>(null);
  const pendingCreate = useRef<PendingCreate | null>(null);
  const pendingRecovery = useRef<PendingRecovery | null>(null);
  const actionInFlight = useRef<object | null>(null);
  const recoveryStarted = useRef<CheckoutScope | null>(null);
  const [scope, setScope] = useState<CheckoutScope | null>(null);
  const [stateBinding, setStateBinding] = useState(sessionBinding);
  if (stateBinding !== sessionBinding) {
    setStateBinding(sessionBinding);
    setState(sessionBinding ? { status: "recovering" } : { status: "idle" });
    setHasPendingCreate(Boolean(sessionBinding));
  }

  useLayoutEffect(() => {
    mounted.current = true;
    let active = true;
    lastPreflight.current = null; pendingCreate.current = null; pendingRecovery.current = null;
    preflightInFlight.current = null; actionInFlight.current = null;
    const eligible = sessionBinding !== null && sessionBinding.length >= 16;
    setState(eligible ? { status: "recovering" } : { status: "idle" });
    setHasPendingCreate(eligible);
    setScope(eligible ? { binding: sessionBinding, active: () => active,
      repository: createSessionBoundCommerceCheckoutRepository(mobileApi, sessionBinding, () => active ? sessionBinding : null, {
        publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined,
      }) } : null);
    return () => {
      active = false; mounted.current = false;
      lastPreflight.current = null; pendingCreate.current = null; pendingRecovery.current = null;
    };
  }, [sessionBinding, recoveryScope]);

  const isCurrent = useCallback(() => Boolean(scope && mounted.current && scope.binding === sessionBinding && scope.active()), [scope, sessionBinding]);

  const publish = useCallback((next: CheckoutControllerState) => {
    if (isCurrent()) setState(next);
  }, [isCurrent]);

  const rememberPending = useCallback((pending: PendingCreate | null) => {
    if (!isCurrent()) return;
    pendingCreate.current = pending;
    if (mounted.current) setHasPendingCreate(pending !== null || pendingRecovery.current !== null);
  }, [isCurrent]);

  const rememberRecovery = useCallback((pending: PendingRecovery | null) => {
    if (!isCurrent()) return;
    pendingRecovery.current = pending;
    if (mounted.current) setHasPendingCreate(pending !== null || pendingCreate.current !== null);
  }, [isCurrent]);

  const executePreflight = useCallback(async (snapshot: CommerceCheckoutSnapshot) => {
    if (!isCurrent() || !scope || preflightInFlight.current || actionInFlight.current) return;
    const commerceRepository = scope.repository;
    const attempt = {};
    preflightInFlight.current = attempt;
    const expectedBinding = sessionBinding;
    if (!expectedBinding) {
      preflightInFlight.current = null;
      return;
    }
    publish({ status: "preflighting" });
    try {
      const captured = captureCommerceSnapshot(snapshot);
      lastPreflight.current = captured;
      const receipt = captureCommerceSnapshot(await commerceRepository.preflightWithMetadata(captured.input));
      if (!isCurrent()) return;
      assertCheckoutPreflight(captured, receipt.preflight);
      publish({ status: "preflight-ready", snapshot: captured, receipt });
    } catch (error) {
      if (!isCurrent()) return;
      const failure = classifyCheckoutPreflightFailure(error, snapshot.input.source === "direct");
      if (failure.retryPolicy === "refresh" && autoRefreshOnPreflightConflict) onRefreshAuthority(failure.code);
      publish({ status: "failure", failure: { ...failure, phase: "preflight" } });
    } finally {
      if (preflightInFlight.current === attempt) preflightInFlight.current = null;
    }
  }, [autoRefreshOnPreflightConflict, onRefreshAuthority, publish, sessionBinding, scope, isCurrent]);

  const executeRecovery = useCallback(async (pending: PendingRecovery) => {
    if (!isCurrent() || !scope || !sessionBinding || actionInFlight.current || preflightInFlight.current) return;
    const commerceRepository = scope.repository;
    const ticket = {}; actionInFlight.current = ticket;
    let receiptVerified = false;
    publish({ status: "recovering" });
    try {
      const intent = await commerceRepository.getCurrentOrderSubmissionIntent(pending.sessionBindingId);
      if (!isCurrent() || pendingRecovery.current?.sessionBindingId !== pending.sessionBindingId) return;
      if (!intent) {
        rememberRecovery(null);
        publish({ status: "idle" });
        return;
      }
      const active = { idempotencyKey: intent.idempotencyKey, sessionBindingId: pending.sessionBindingId };
      rememberRecovery(active);
      if (intent.status === "expired" || intent.status === "failed") {
        await commerceRepository.consumeOrderSubmissionIntent(intent.idempotencyKey, pending.sessionBindingId);
        if (!isCurrent() || pendingRecovery.current?.idempotencyKey !== intent.idempotencyKey) return;
        rememberRecovery(null);
        onRefreshAuthority();
        publish({
          status: "failure",
          failure: {
            kind: "conflict",
            code: intent.failureCode ?? (intent.status === "expired" ? "CHECKOUT_SUBMISSION_INTENT_EXPIRED" : "CHECKOUT_SUBMISSION_INTENT_FAILED"),
            message: intent.status === "expired" ? "上次未确认的结算提交已经过期，请重新读取购物车并预检。" : "上次结算提交未能完成，请根据最新购物车重新预检。",
            retryPolicy: "refresh",
            traceId: null,
            phase: "create",
            requestId: null,
          },
        });
        return;
      }
      const orderReceipt = await commerceRepository.commitOrderSubmissionIntent(intent.idempotencyKey, pending.sessionBindingId);
      if (!isCurrent() || pendingRecovery.current?.idempotencyKey !== intent.idempotencyKey) return;
      receiptVerified = true;
      if (intent.orderId !== null && intent.orderId !== orderReceipt.order.id) {
        throw new MobileApiError({ kind: "protocol", code: "CHECKOUT_RECOVERY_ORDER_BINDING_INVALID", message: "恢复回执不属于原提交记录中的订单，已停止确认。" });
      }
      const authoritativeOrder = await commerceRepository.getOrder(orderReceipt.order.id);
      if (!isCurrent() || pendingRecovery.current?.idempotencyKey !== intent.idempotencyKey) return;
      assertRecoveredAuthoritativeOrder(orderReceipt.order, authoritativeOrder);
      await commerceRepository.consumeOrderSubmissionIntent(intent.idempotencyKey, pending.sessionBindingId);
      if (!isCurrent() || pendingRecovery.current?.idempotencyKey !== intent.idempotencyKey) return;
      rememberRecovery(null);
      publish({ status: "success", order: authoritativeOrder, orderReceipt, preflightReceipt: null });
    } catch (error) {
      if (!isCurrent() || pendingRecovery.current?.sessionBindingId !== pending.sessionBindingId) return;
      const failure = checkoutWriteFailure(error, receiptVerified);
      if (failure.retryPolicy !== "same-key") rememberRecovery(null);
      if (failure.retryPolicy === "refresh") onRefreshAuthority(failure.code);
      publish({ status: "failure", failure: { ...failure, phase: "create", requestId: failure.traceId } });
    }
    finally { if (actionInFlight.current === ticket) actionInFlight.current = null; }
  }, [onRefreshAuthority, publish, rememberRecovery, sessionBinding, scope, isCurrent]);

  useEffect(() => {
    if (!scope || !isCurrent() || !sessionBinding || recoveryStarted.current === scope) return;
    recoveryStarted.current = scope;
    const pending: PendingRecovery = { idempotencyKey: null, sessionBindingId: checkoutRecoverySessionId(sessionBinding, recoveryScope) };
    rememberRecovery(pending);
    void executeRecovery(pending);
  }, [executeRecovery, rememberRecovery, sessionBinding, recoveryScope, scope, isCurrent]);

  const executeCreate = useCallback(async (pending: PendingCreate) => {
    const expectedBinding = sessionBinding;
    if (!isCurrent() || !scope || !expectedBinding || actionInFlight.current || preflightInFlight.current) return;
    const commerceRepository = scope.repository;
    const ticket = {}; actionInFlight.current = ticket;
    let receiptVerified = false;
    publish({ status: "creating", snapshot: pending.snapshot, receipt: pending.preflightReceipt });
    try {
      let activePending = pending;
      if (!activePending.authorityChecked) {
        const [cart, addresses] = await Promise.all([activePending.snapshot.input.source === "direct" ? Promise.resolve(null) : commerceRepository.listCartSnapshot(), commerceRepository.listAddresses()]);
        if (!isCurrent() || pendingCreate.current?.idempotencyKey !== pending.idempotencyKey) return;
        assertCheckoutAuthority(activePending.snapshot, cart, addresses);
        activePending = { ...activePending, authorityChecked: true };
        rememberPending(activePending);
      }
      if (!activePending.intentPrepared) {
        const prepared = await commerceRepository.prepareOrderSubmissionIntent(activePending.snapshot.input, activePending.sessionBindingId, activePending.idempotencyKey);
        if (!isCurrent() || pendingCreate.current?.idempotencyKey !== pending.idempotencyKey) return;
        if (prepared.intent.idempotencyKey !== activePending.idempotencyKey || prepared.intent.sessionBindingId !== activePending.sessionBindingId || prepared.intent.status !== "prepared") {
          throw new MobileApiError({ kind: "protocol", code: "CHECKOUT_SUBMISSION_INTENT_RECEIPT_INVALID", message: "服务端结算恢复记录与当前提交不一致，已停止创建订单。" });
        }
        activePending = { ...activePending, intentPrepared: true };
        rememberPending(activePending);
      }
      const orderReceipt = await commerceRepository.commitOrderSubmissionIntent(activePending.idempotencyKey, activePending.sessionBindingId);
      if (!isCurrent() || pendingCreate.current?.idempotencyKey !== pending.idempotencyKey) return;
      receiptVerified = true;
      const authoritativeOrder = await commerceRepository.getOrder(orderReceipt.order.id);
      if (!isCurrent() || pendingCreate.current?.idempotencyKey !== pending.idempotencyKey) return;
      assertAuthoritativeOrder(activePending.snapshot, activePending.preflightReceipt.preflight, orderReceipt.order, authoritativeOrder);
      await commerceRepository.consumeOrderSubmissionIntent(activePending.idempotencyKey, activePending.sessionBindingId);
      if (!isCurrent() || pendingCreate.current?.idempotencyKey !== pending.idempotencyKey) return;
      rememberPending(null);
      publish({ status: "success", order: authoritativeOrder, orderReceipt, preflightReceipt: activePending.preflightReceipt });
    } catch (error) {
      if (!isCurrent() || pendingCreate.current?.idempotencyKey !== pending.idempotencyKey) return;
      const failure = checkoutWriteFailure(error, receiptVerified);
      if (failure.retryPolicy !== "same-key") rememberPending(null);
      if (failure.retryPolicy === "refresh") onRefreshAuthority(failure.code);
      publish({
        status: "failure",
        failure: {
          ...failure,
          phase: "create",
          requestId: failure.traceId,
        },
      });
    }
    finally { if (actionInFlight.current === ticket) actionInFlight.current = null; }
  }, [onRefreshAuthority, publish, rememberPending, sessionBinding, scope, isCurrent]);

  const preflight = useCallback(async (snapshot: CommerceCheckoutSnapshot) => {
    if (!isCurrent() || hasPendingCreate || pendingCreate.current || pendingRecovery.current) return;
    await executePreflight(snapshot);
  }, [executePreflight, hasPendingCreate, isCurrent]);

  const createOrder = useCallback(async () => {
    if (!isCurrent() || actionInFlight.current || preflightInFlight.current || pendingCreate.current || pendingRecovery.current || state.status !== "preflight-ready" || !state.receipt.preflight.ready || !sessionBinding) return;
    const pending: PendingCreate = {
      idempotencyKey: createSessionBoundIdempotencyKey(sessionBinding, "commerce-order-create"),
      sessionBindingId: checkoutRecoverySessionId(sessionBinding, recoveryScope),
      snapshot: state.snapshot,
      preflightReceipt: state.receipt,
      authorityChecked: false,
      intentPrepared: false,
    };
    rememberPending(pending);
    await executeCreate(pending);
  }, [executeCreate, rememberPending, sessionBinding, recoveryScope, state, isCurrent]);

  const retry = useCallback(async () => {
    if (!isCurrent()) return;
    if (pendingRecovery.current) {
      await executeRecovery(pendingRecovery.current);
      return;
    }
    if (pendingCreate.current) {
      await executeCreate(pendingCreate.current);
      return;
    }
    if (lastPreflight.current) await executePreflight(lastPreflight.current);
  }, [executeCreate, executePreflight, executeRecovery, isCurrent]);

  const reset = useCallback(() => {
    if (!isCurrent() || preflightInFlight.current || actionInFlight.current || pendingCreate.current || pendingRecovery.current) return;
    lastPreflight.current = null;
    setState({ status: "idle" });
  }, [isCurrent]);

  return {
    state,
    busy: state.status === "recovering" || state.status === "preflighting" || state.status === "creating",
    payloadLocked: hasPendingCreate,
    preflight,
    createOrder,
    retry,
    reset,
  } as const;
}
