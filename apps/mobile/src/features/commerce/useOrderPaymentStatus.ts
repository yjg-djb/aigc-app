import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { createPaymentConfirmationController, type PaymentRecoveryReference } from "../../shared/payments/paymentConfirmationController.ts";
import { initialPaymentConfirmationState, type PaymentConfirmationState } from "../../shared/payments/paymentConfirmationState.ts";
import { paymentRuntime, type PaymentRuntime } from "../../shared/payments/paymentRuntime.ts";
import type { PaymentRecoveryOwner } from "../../shared/payments/paymentRecoveryOwner.ts";

type Controller = ReturnType<typeof createPaymentConfirmationController>;
type Target = { readonly binding: string | null; readonly orderId: string; readonly runtime: PaymentRuntime; readonly recovery?: PaymentRecoveryReference };
type Snapshot = Target & { readonly state: PaymentConfirmationState; readonly wechatpayAvailable: boolean; readonly alipayAvailable: boolean };
type Handle = Target & { readonly controller: Controller };

/** User actions and lifecycle share one confirmation owner; mounting never initiates payment. */
export function useOrderPaymentStatus(orderId: string, binding: string | null, runtime: PaymentRuntime = paymentRuntime, recovery?: PaymentRecoveryReference, owner?: PaymentRecoveryOwner) {
  const target = useRef<Target>({ orderId, binding, runtime, recovery });
  const handle = useRef<Handle | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>({ orderId, binding: null, runtime, recovery, state: initialPaymentConfirmationState, wechatpayAvailable: false, alipayAvailable: false });
  if (snapshot.orderId !== orderId || snapshot.binding !== binding || snapshot.runtime !== runtime || snapshot.recovery !== recovery) setSnapshot({ orderId, binding, runtime, recovery, state: initialPaymentConfirmationState, wechatpayAvailable: false, alipayAvailable: false });

  useLayoutEffect(() => {
    target.current = { orderId, binding, runtime, recovery };
    if (!binding) return undefined;
    const controller = createPaymentConfirmationController({ ...runtime, client: runtime.client ?? mobileApi, orderId, sessionBinding: binding,
      currentSessionBinding: () => (!owner || owner.matches(binding)) && target.current.orderId === orderId && target.current.runtime === runtime && target.current.recovery === recovery ? target.current.binding : null, maximumPolls: 6 });
    handle.current = { orderId, binding, runtime, recovery, controller };
    const unsubscribe = controller.subscribe(() => {
      owner?.save(orderId, controller.getRecoveryReference());
      setSnapshot({ orderId, binding, runtime, recovery, state: controller.getState(), wechatpayAvailable: controller.providerAvailable("wechatpay"), alipayAvailable: controller.providerAvailable("alipay") });
    });
    const activity = AppState.addEventListener("change", next => controller.setAppActive(next === "active"));
    controller.setAppActive(AppState.currentState === "active");
    const retained = recovery ?? owner?.read(orderId);
    if (retained) void controller.restore(retained); else void controller.load();
    return () => {
      owner?.save(orderId, controller.getRecoveryReference());
      if (handle.current?.controller === controller) target.current = { orderId, binding: null, runtime, recovery };
      unsubscribe(); activity.remove(); controller.dispose();
      if (handle.current?.controller === controller) handle.current = null;
    };
  }, [orderId, binding, runtime, recovery, owner]);

  const act = useCallback((operation: "load" | "resume" | "pause" | "begin" | "retryUnconfirmed" | "relaunchExisting", provider: "wechatpay" | "alipay" = "wechatpay") => {
    const value = handle.current;
    if (value && value.binding === target.current.binding && value.orderId === target.current.orderId) {
      if (operation === "begin") void value.controller.begin(provider);
      else void value.controller[operation]();
    }
  }, []);
  const read = useCallback(() => act("load"), [act]);
  const observe = useCallback(() => act("resume"), [act]);
  const pause = useCallback(() => act("pause"), [act]);
  const begin = useCallback((provider: "wechatpay" | "alipay" = "wechatpay") => act("begin", provider), [act]);
  const retry = useCallback(() => act("retryUnconfirmed"), [act]);
  const continuePending = useCallback(() => act("relaunchExisting"), [act]);
  const syncAvailability = useCallback(() => {
    const value = handle.current;
    if (!value || value.binding !== target.current.binding || value.orderId !== target.current.orderId) return;
    const nextWechat = value.controller.providerAvailable("wechatpay");
    const nextAlipay = value.controller.providerAvailable("alipay");
    setSnapshot(current => (
      current.wechatpayAvailable === nextWechat && current.alipayAvailable === nextAlipay
        ? current
        : { ...current, wechatpayAvailable: nextWechat, alipayAvailable: nextAlipay }
    ));
  }, []);
  const getRecoveryReference = useCallback(() => handle.current?.controller.getRecoveryReference() ?? null, []);
  const matches = Boolean(binding && snapshot.orderId === orderId && snapshot.binding === binding && snapshot.runtime === runtime && snapshot.recovery === recovery);
  const state = matches ? snapshot.state : initialPaymentConfirmationState;
  const wechatpayAvailable = matches && snapshot.wechatpayAvailable;
  const alipayAvailable = matches && snapshot.alipayAvailable;
  return { state, read, observe, pause, begin, retry, continuePending, syncAvailability, getRecoveryReference, wechatpayAvailable, alipayAvailable };
}
