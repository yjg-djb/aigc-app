import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { createPaymentConfirmationController } from "../../shared/payments/paymentConfirmationController.ts";
import { initialPaymentConfirmationState, type PaymentConfirmationState } from "../../shared/payments/paymentConfirmationState.ts";

type Controller = ReturnType<typeof createPaymentConfirmationController>;
type Target = { readonly binding: string | null; readonly orderId: string };
type Snapshot = Target & { readonly state: PaymentConfirmationState };
type Handle = Target & { readonly controller: Controller };

/** Read-only facade. No payment creation, native launch, or provider-query POST is exposed to this page. */
export function useOrderPaymentStatus(orderId: string, binding: string | null) {
  const target = useRef<Target>({ orderId, binding });
  const handle = useRef<Handle | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>({ orderId, binding: null, state: initialPaymentConfirmationState });
  if (snapshot.orderId !== orderId || snapshot.binding !== binding) setSnapshot({ orderId, binding, state: initialPaymentConfirmationState });

  useLayoutEffect(() => {
    target.current = { orderId, binding };
    if (!binding) return undefined;
    const controller = createPaymentConfirmationController({ client: mobileApi, orderId, sessionBinding: binding,
      currentSessionBinding: () => target.current.orderId === orderId ? target.current.binding : null, maximumPolls: 6 });
    handle.current = { orderId, binding, controller };
    const unsubscribe = controller.subscribe(() => setSnapshot({ orderId, binding, state: controller.getState() }));
    const activity = AppState.addEventListener("change", next => { if (next !== "active") controller.pause(); });
    void controller.load();
    return () => {
      if (target.current.orderId === orderId && target.current.binding === binding) target.current = { orderId, binding: null };
      unsubscribe(); activity.remove(); controller.dispose();
      if (handle.current?.controller === controller) handle.current = null;
    };
  }, [orderId, binding]);

  const act = useCallback((operation: "load" | "resume" | "pause") => {
    const value = handle.current;
    if (value && value.binding === target.current.binding && value.orderId === target.current.orderId) void value.controller[operation]();
  }, []);
  const read = useCallback(() => act("load"), [act]);
  const observe = useCallback(() => act("resume"), [act]);
  const pause = useCallback(() => act("pause"), [act]);
  const state = binding && snapshot.orderId === orderId && snapshot.binding === binding ? snapshot.state : initialPaymentConfirmationState;
  return { state, read, observe, pause };
}
