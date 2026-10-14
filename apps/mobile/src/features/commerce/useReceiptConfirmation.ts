import { useCallback, useRef, useState } from "react";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundFingerprintIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { createSessionBoundCommerceReceiptRepository, type CommerceReceiptRepository } from "../../shared/commerce/commerceSessionRepository.ts";

export type ReceiptConfirmationState =
  | { readonly status: "idle" }
  | { readonly status: "confirming"; readonly fulfillmentId: string }
  | { readonly status: "failed"; readonly fulfillmentId: string; readonly message: string; readonly traceId: string | null };

type RepositoryFactory = (binding: string, current: () => string | null) => CommerceReceiptRepository;
const defaultRepository: RepositoryFactory = (binding, current) => createSessionBoundCommerceReceiptRepository(mobileApi, binding, current);

/**
 * Buyer receipt confirmation for one order screen. The key is derived from the session and fulfilment,
 * so a retry after an unknown outcome replays the same server receipt instead of creating a new write.
 * Success or a state conflict re-reads the order; the screen never marks anything completed locally.
 */
export function useReceiptConfirmation(onAuthoritativeReread: () => void, createRepository: RepositoryFactory = defaultRepository) {
  const session = useMobileSession();
  const binding = resolveCommerceReadSession(session).binding;
  const liveBinding = useRef(binding);
  liveBinding.current = binding;
  const inFlight = useRef(false);
  const [state, setState] = useState<ReceiptConfirmationState>({ status: "idle" });
  const confirm = useCallback(async (fulfillmentId: string) => {
    if (inFlight.current || !binding) return;
    inFlight.current = true;
    setState({ status: "confirming", fulfillmentId });
    try {
      const key = createSessionBoundFingerprintIdempotencyKey(binding, "commerce-receipt-confirm", fulfillmentId);
      await createRepository(binding, () => liveBinding.current === binding ? binding : null).confirmReceipt(fulfillmentId, key);
      if (liveBinding.current !== binding) return;
      setState({ status: "idle" });
      onAuthoritativeReread();
    } catch (error) {
      if (liveBinding.current !== binding) return;
      const message = isMobileApiError(error) ? error.message : "确认收货结果未知，请重新确认。";
      setState({ status: "failed", fulfillmentId, message, traceId: isMobileApiError(error) ? error.traceId : null });
      // Already completed elsewhere (auto-confirmation, another device): show the server state.
      if (isMobileApiError(error) && error.status === 409) onAuthoritativeReread();
    } finally {
      inFlight.current = false;
    }
  }, [binding, createRepository, onAuthoritativeReread]);
  return { state, confirm, available: Boolean(binding) };
}
