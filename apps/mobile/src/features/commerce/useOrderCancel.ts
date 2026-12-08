import { useCallback, useEffect, useRef, useState } from "react";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundFingerprintIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { createSessionBoundCommerceOrderCancelRepository, type CommerceOrderCancelRepository } from "../../shared/commerce/commerceSessionRepository.ts";

export type OrderCancelState =
  | { readonly status: "idle" }
  | { readonly status: "cancelling"; readonly orderId: string }
  | { readonly status: "failed"; readonly orderId: string; readonly message: string; readonly traceId: string | null };

type RepositoryFactory = (binding: string, current: () => string | null) => CommerceOrderCancelRepository;
const defaultRepository: RepositoryFactory = (binding, current) => createSessionBoundCommerceOrderCancelRepository(mobileApi, binding, current);

/**
 * Buyer unpaid-order cancellation for one order screen. The idempotency key is derived from the session and order,
 * so a retry after an unknown outcome replays the same server receipt instead of creating a conflicting write.
 * Success or a 409 conflict re-reads the order so UI always reflects authoritative server state.
 */
export function useOrderCancel(onAuthoritativeReread: () => void, createRepository: RepositoryFactory = defaultRepository) {
  const session = useMobileSession();
  const binding = resolveCommerceReadSession(session).binding;
  const liveBinding = useRef(binding);
  useEffect(() => { liveBinding.current = binding; }, [binding]);
  const inFlight = useRef(false);
  const [state, setState] = useState<OrderCancelState>({ status: "idle" });

  const reset = useCallback(() => {
    if (!inFlight.current) setState({ status: "idle" });
  }, []);

  const cancel = useCallback(async (orderId: string, reason = "买家主动取消待支付订单") => {
    if (inFlight.current || !binding) return;
    inFlight.current = true;
    setState({ status: "cancelling", orderId });
    try {
      const key = createSessionBoundFingerprintIdempotencyKey(binding, "commerce-order-cancel", orderId);
      await createRepository(binding, () => liveBinding.current === binding ? binding : null).cancelOrder(orderId, key, reason);
      if (liveBinding.current !== binding) return;
      setState({ status: "idle" });
      onAuthoritativeReread();
    } catch (error) {
      if (liveBinding.current !== binding) return;
      const message = isMobileApiError(error) ? error.message : "取消订单结果未知，请刷新订单确认。";
      setState({ status: "failed", orderId, message, traceId: isMobileApiError(error) ? error.traceId : null });
      if (isMobileApiError(error) && error.status === 409) onAuthoritativeReread();
    } finally {
      inFlight.current = false;
    }
  }, [binding, createRepository, onAuthoritativeReread]);

  return { state, cancel, reset, available: Boolean(binding) };
}
