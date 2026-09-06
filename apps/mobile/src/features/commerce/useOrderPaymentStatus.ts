import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { createPaymentConfirmationController } from "../../shared/payments/paymentConfirmationController.ts";
import { initialPaymentConfirmationState, type PaymentConfirmationState } from "../../shared/payments/paymentConfirmationState.ts";
import { paymentRuntime } from "../../shared/payments/paymentRuntime.ts";

type Controller = ReturnType<typeof createPaymentConfirmationController>;
type Target = { readonly binding: string | null; readonly orderId: string };
type Snapshot = Target & { readonly state: PaymentConfirmationState; readonly wechatpayAvailable: boolean; readonly alipayAvailable: boolean };
type Handle = Target & { readonly controller: Controller };

/** User actions and lifecycle share one confirmation owner; mounting never initiates payment. */
export function useOrderPaymentStatus(orderId: string, binding: string | null) {
  const target = useRef<Target>({ orderId, binding });
  const handle = useRef<Handle | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>({ orderId, binding: null, state: initialPaymentConfirmationState, wechatpayAvailable: false, alipayAvailable: false });
  if (snapshot.orderId !== orderId || snapshot.binding !== binding) setSnapshot({ orderId, binding, state: initialPaymentConfirmationState, wechatpayAvailable: false, alipayAvailable: false });

  useLayoutEffect(() => {
    target.current = { orderId, binding };
    if (!binding) return undefined;
    const controller = createPaymentConfirmationController({ ...paymentRuntime, client: mobileApi, orderId, sessionBinding: binding,
      currentSessionBinding: () => target.current.orderId === orderId ? target.current.binding : null, maximumPolls: 6 });
    handle.current = { orderId, binding, controller };
    const unsubscribe = controller.subscribe(() => setSnapshot({ orderId, binding, state: controller.getState(), wechatpayAvailable: controller.providerAvailable("wechatpay"), alipayAvailable: controller.providerAvailable("alipay") }));
    const activity = AppState.addEventListener("change", next => controller.setAppActive(next === "active"));
    controller.setAppActive(AppState.currentState === "active");
    void controller.load();
    return () => {
      if (target.current.orderId === orderId && target.current.binding === binding) target.current = { orderId, binding: null };
      unsubscribe(); activity.remove(); controller.dispose();
      if (handle.current?.controller === controller) handle.current = null;
    };
  }, [orderId, binding]);

  const act = useCallback((operation: "load" | "resume" | "pause" | "begin" | "retryUnconfirmed", provider: "wechatpay" | "alipay" = "wechatpay") => {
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
  const state = binding && snapshot.orderId === orderId && snapshot.binding === binding ? snapshot.state : initialPaymentConfirmationState;
  const wechatpayAvailable = Boolean(binding && snapshot.orderId === orderId && snapshot.binding === binding && snapshot.wechatpayAvailable);
  const alipayAvailable = Boolean(binding && snapshot.orderId === orderId && snapshot.binding === binding && snapshot.alipayAvailable);
  return { state, read, observe, pause, begin, retry, wechatpayAvailable, alipayAvailable };
}
