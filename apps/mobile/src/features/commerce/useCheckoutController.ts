import { useCallback, useEffect, useRef, useState } from "react";

import { MobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundFingerprintIdempotencyKey, createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { commerceRepository } from "../../shared/commerce/commerce.ts";
import type { CommerceOrderReceipt, CommercePreflightReceipt } from "../../shared/commerce/commerceRepository.ts";
import { classifyCommerceMutationFailure, type CommerceMutationFailure } from "../../shared/commerce/commerceMutationState.ts";
import type { CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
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

function checkoutRecoverySessionId(sessionBinding: string): string {
  return createSessionBoundFingerprintIdempotencyKey(sessionBinding, "commerce-order-create", "checkout-submission-recovery-v1");
}

export function useCheckoutController(
  sessionBinding: string | null,
  onRefreshAuthority: () => void,
) {
  const [state, setState] = useState<CheckoutControllerState>(sessionBinding ? { status: "recovering" } : { status: "idle" });
  const [hasPendingCreate, setHasPendingCreate] = useState(Boolean(sessionBinding));
  const mounted = useRef(true);
  const lastPreflight = useRef<CommerceCheckoutSnapshot | null>(null);
  const preflightInFlight = useRef<object | null>(null);
  const pendingCreate = useRef<PendingCreate | null>(null);
  const pendingRecovery = useRef<PendingRecovery | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const publish = useCallback((next: CheckoutControllerState) => {
    if (mounted.current) setState(next);
  }, []);

  const rememberPending = useCallback((pending: PendingCreate | null) => {
    pendingCreate.current = pending;
    if (mounted.current) setHasPendingCreate(pending !== null || pendingRecovery.current !== null);
  }, []);

  const rememberRecovery = useCallback((pending: PendingRecovery | null) => {
    pendingRecovery.current = pending;
    if (mounted.current) setHasPendingCreate(pending !== null || pendingCreate.current !== null);
  }, []);

  const executePreflight = useCallback(async (snapshot: CommerceCheckoutSnapshot) => {
    if (preflightInFlight.current) return;
    const attempt = {};
    preflightInFlight.current = attempt;
    const expectedBinding = sessionBinding;
    if (!expectedBinding) {
      preflightInFlight.current = null;
      return;
    }
    lastPreflight.current = snapshot;
    publish({ status: "preflighting" });
    try {
      const receipt = await commerceRepository.preflightWithMetadata(snapshot.input);
      if (!mounted.current) return;
      assertCheckoutPreflight(snapshot, receipt.preflight);
      publish({ status: "preflight-ready", snapshot, receipt });
    } catch (error) {
      if (!mounted.current) return;
      const failure = classifyCommerceMutationFailure(error);
      if (failure.retryPolicy === "refresh") onRefreshAuthority();
      publish({ status: "failure", failure: { ...failure, phase: "preflight", requestId: failure.traceId } });
    } finally {
      if (preflightInFlight.current === attempt) preflightInFlight.current = null;
    }
  }, [onRefreshAuthority, publish, sessionBinding]);

  const executeRecovery = useCallback(async (pending: PendingRecovery) => {
    if (!sessionBinding) return;
    publish({ status: "recovering" });
    try {
      const intent = await commerceRepository.getCurrentOrderSubmissionIntent(pending.sessionBindingId);
      if (!mounted.current || pendingRecovery.current?.sessionBindingId !== pending.sessionBindingId) return;
      if (!intent) {
        rememberRecovery(null);
        publish({ status: "idle" });
        return;
      }
      const active = { idempotencyKey: intent.idempotencyKey, sessionBindingId: pending.sessionBindingId };
      rememberRecovery(active);
      if (intent.status === "expired" || intent.status === "failed") {
        await commerceRepository.consumeOrderSubmissionIntent(intent.idempotencyKey, pending.sessionBindingId);
        if (!mounted.current || pendingRecovery.current?.idempotencyKey !== intent.idempotencyKey) return;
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
      if (!mounted.current || pendingRecovery.current?.idempotencyKey !== intent.idempotencyKey) return;
      const authoritativeOrder = await commerceRepository.getOrder(orderReceipt.order.id);
      if (!mounted.current || pendingRecovery.current?.idempotencyKey !== intent.idempotencyKey) return;
      assertRecoveredAuthoritativeOrder(orderReceipt.order, authoritativeOrder);
      await commerceRepository.consumeOrderSubmissionIntent(intent.idempotencyKey, pending.sessionBindingId);
      if (!mounted.current || pendingRecovery.current?.idempotencyKey !== intent.idempotencyKey) return;
      rememberRecovery(null);
      publish({ status: "success", order: authoritativeOrder, orderReceipt, preflightReceipt: null });
    } catch (error) {
      if (!mounted.current || pendingRecovery.current?.sessionBindingId !== pending.sessionBindingId) return;
      const failure = classifyCommerceMutationFailure(error);
      if (failure.retryPolicy !== "same-key") rememberRecovery(null);
      if (failure.retryPolicy === "refresh") onRefreshAuthority();
      publish({ status: "failure", failure: { ...failure, phase: "create", requestId: failure.traceId } });
    }
  }, [onRefreshAuthority, publish, rememberRecovery, sessionBinding]);

  useEffect(() => {
    if (!sessionBinding) {
      rememberRecovery(null);
      publish({ status: "idle" });
      return;
    }
    const pending: PendingRecovery = { idempotencyKey: null, sessionBindingId: checkoutRecoverySessionId(sessionBinding) };
    rememberRecovery(pending);
    void executeRecovery(pending);
  }, [executeRecovery, publish, rememberRecovery, sessionBinding]);

  const executeCreate = useCallback(async (pending: PendingCreate) => {
    const expectedBinding = sessionBinding;
    if (!expectedBinding) return;
    publish({ status: "creating", snapshot: pending.snapshot, receipt: pending.preflightReceipt });
    try {
      let activePending = pending;
      if (!activePending.authorityChecked) {
        const [cart, addresses] = await Promise.all([commerceRepository.listCartSnapshot(), commerceRepository.listAddresses()]);
        if (!mounted.current || pendingCreate.current?.idempotencyKey !== pending.idempotencyKey) return;
        assertCheckoutAuthority(activePending.snapshot, cart, addresses);
        activePending = { ...activePending, authorityChecked: true };
        rememberPending(activePending);
      }
      if (!activePending.intentPrepared) {
        const prepared = await commerceRepository.prepareOrderSubmissionIntent(activePending.snapshot.input, activePending.sessionBindingId, activePending.idempotencyKey);
        if (!mounted.current || pendingCreate.current?.idempotencyKey !== pending.idempotencyKey) return;
        if (prepared.intent.idempotencyKey !== activePending.idempotencyKey || prepared.intent.sessionBindingId !== activePending.sessionBindingId || prepared.intent.status !== "prepared") {
          throw new MobileApiError({ kind: "protocol", code: "CHECKOUT_SUBMISSION_INTENT_RECEIPT_INVALID", message: "服务端结算恢复记录与当前提交不一致，已停止创建订单。" });
        }
        activePending = { ...activePending, intentPrepared: true };
        rememberPending(activePending);
      }
      const orderReceipt = await commerceRepository.commitOrderSubmissionIntent(activePending.idempotencyKey, activePending.sessionBindingId);
      if (!mounted.current || pendingCreate.current?.idempotencyKey !== pending.idempotencyKey) return;
      const authoritativeOrder = await commerceRepository.getOrder(orderReceipt.order.id);
      if (!mounted.current || pendingCreate.current?.idempotencyKey !== pending.idempotencyKey) return;
      assertAuthoritativeOrder(activePending.snapshot, activePending.preflightReceipt.preflight, orderReceipt.order, authoritativeOrder);
      await commerceRepository.consumeOrderSubmissionIntent(activePending.idempotencyKey, activePending.sessionBindingId);
      if (!mounted.current || pendingCreate.current?.idempotencyKey !== pending.idempotencyKey) return;
      rememberPending(null);
      publish({ status: "success", order: authoritativeOrder, orderReceipt, preflightReceipt: activePending.preflightReceipt });
    } catch (error) {
      if (!mounted.current || pendingCreate.current?.idempotencyKey !== pending.idempotencyKey) return;
      const failure = classifyCommerceMutationFailure(error);
      if (failure.retryPolicy !== "same-key") rememberPending(null);
      if (failure.retryPolicy === "refresh") onRefreshAuthority();
      publish({
        status: "failure",
        failure: {
          ...failure,
          phase: "create",
          requestId: failure.traceId,
        },
      });
    }
  }, [onRefreshAuthority, publish, rememberPending, sessionBinding]);

  const preflight = useCallback(async (snapshot: CommerceCheckoutSnapshot) => {
    if (pendingCreate.current || pendingRecovery.current) return;
    await executePreflight(snapshot);
  }, [executePreflight]);

  const createOrder = useCallback(async () => {
    if (pendingCreate.current || pendingRecovery.current || state.status !== "preflight-ready" || !state.receipt.preflight.ready || !sessionBinding) return;
    const pending: PendingCreate = {
      idempotencyKey: createSessionBoundIdempotencyKey(sessionBinding, "commerce-order-create"),
      sessionBindingId: checkoutRecoverySessionId(sessionBinding),
      snapshot: state.snapshot,
      preflightReceipt: state.receipt,
      authorityChecked: false,
      intentPrepared: false,
    };
    rememberPending(pending);
    await executeCreate(pending);
  }, [executeCreate, rememberPending, sessionBinding, state]);

  const retry = useCallback(async () => {
    if (pendingRecovery.current) {
      await executeRecovery(pendingRecovery.current);
      return;
    }
    if (pendingCreate.current) {
      await executeCreate(pendingCreate.current);
      return;
    }
    if (lastPreflight.current) await executePreflight(lastPreflight.current);
  }, [executeCreate, executePreflight, executeRecovery]);

  const reset = useCallback(() => {
    if (pendingCreate.current || pendingRecovery.current) return;
    lastPreflight.current = null;
    setState({ status: "idle" });
  }, []);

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
