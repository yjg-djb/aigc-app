import { useCallback, useEffect, useRef, useState } from "react";

import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { commerceRepository } from "../../shared/commerce/commerce.ts";
import type { CommerceOrderReceipt, CommercePreflightReceipt } from "../../shared/commerce/commerceRepository.ts";
import { classifyCommerceMutationFailure, type CommerceMutationFailure } from "../../shared/commerce/commerceMutationState.ts";
import type { CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
import {
  assertAuthoritativeOrder,
  assertCheckoutAuthority,
  assertCheckoutPreflight,
  type CommerceCheckoutSnapshot,
} from "./checkoutModel.ts";

type CheckoutFailure = CommerceMutationFailure & {
  readonly phase: "preflight" | "create";
  readonly requestId: string | null;
};

export type CheckoutControllerState =
  | { readonly status: "idle" }
  | { readonly status: "preflighting" }
  | { readonly status: "preflight-ready"; readonly snapshot: CommerceCheckoutSnapshot; readonly receipt: CommercePreflightReceipt }
  | { readonly status: "creating"; readonly snapshot: CommerceCheckoutSnapshot; readonly receipt: CommercePreflightReceipt }
  | { readonly status: "failure"; readonly failure: CheckoutFailure }
  | {
      readonly status: "success";
      readonly order: CommerceOrder;
      readonly orderReceipt: CommerceOrderReceipt;
      readonly preflightReceipt: CommercePreflightReceipt;
    };

type PendingCreate = {
  readonly idempotencyKey: string;
  readonly snapshot: CommerceCheckoutSnapshot;
  readonly preflightReceipt: CommercePreflightReceipt;
  readonly authorityChecked: boolean;
};

export function useCheckoutController(
  sessionBinding: string | null,
  onRefreshAuthority: () => void,
) {
  const [state, setState] = useState<CheckoutControllerState>({ status: "idle" });
  const [hasPendingCreate, setHasPendingCreate] = useState(false);
  const mounted = useRef(true);
  const lastPreflight = useRef<CommerceCheckoutSnapshot | null>(null);
  const preflightInFlight = useRef<object | null>(null);
  const pendingCreate = useRef<PendingCreate | null>(null);

  useEffect(() => () => { mounted.current = false; }, []);

  const publish = useCallback((next: CheckoutControllerState) => {
    if (mounted.current) setState(next);
  }, []);

  const rememberPending = useCallback((pending: PendingCreate | null) => {
    pendingCreate.current = pending;
    if (mounted.current) setHasPendingCreate(pending !== null);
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

  const executeCreate = useCallback(async (pending: PendingCreate) => {
    const expectedBinding = sessionBinding;
    if (!expectedBinding) return;
    publish({ status: "creating", snapshot: pending.snapshot, receipt: pending.preflightReceipt });
    try {
      let activePending = pending;
      if (!activePending.authorityChecked) {
        const [cart, addresses] = await Promise.all([commerceRepository.listCart(), commerceRepository.listAddresses()]);
        if (!mounted.current || pendingCreate.current?.idempotencyKey !== pending.idempotencyKey) return;
        assertCheckoutAuthority(activePending.snapshot, cart, addresses);
        activePending = { ...activePending, authorityChecked: true };
        rememberPending(activePending);
      }
      const orderReceipt = await commerceRepository.createOrderWithReceipt(activePending.snapshot.input, activePending.idempotencyKey);
      if (!mounted.current) return;
      const authoritativeOrder = await commerceRepository.getOrder(orderReceipt.order.id);
      if (!mounted.current) return;
      assertAuthoritativeOrder(activePending.snapshot, activePending.preflightReceipt.preflight, orderReceipt.order, authoritativeOrder);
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
    if (pendingCreate.current) return;
    await executePreflight(snapshot);
  }, [executePreflight]);

  const createOrder = useCallback(async () => {
    if (pendingCreate.current || state.status !== "preflight-ready" || !state.receipt.preflight.ready || !sessionBinding) return;
    const pending: PendingCreate = {
      idempotencyKey: createSessionBoundIdempotencyKey(sessionBinding, "commerce-order-create"),
      snapshot: state.snapshot,
      preflightReceipt: state.receipt,
      authorityChecked: false,
    };
    rememberPending(pending);
    await executeCreate(pending);
  }, [executeCreate, rememberPending, sessionBinding, state]);

  const retry = useCallback(async () => {
    if (pendingCreate.current) {
      await executeCreate(pendingCreate.current);
      return;
    }
    if (lastPreflight.current) await executePreflight(lastPreflight.current);
  }, [executeCreate, executePreflight]);

  const reset = useCallback(() => {
    if (pendingCreate.current) return;
    lastPreflight.current = null;
    setState({ status: "idle" });
  }, []);

  return {
    state,
    busy: state.status === "preflighting" || state.status === "creating",
    payloadLocked: hasPendingCreate,
    preflight,
    createOrder,
    retry,
    reset,
  } as const;
}
