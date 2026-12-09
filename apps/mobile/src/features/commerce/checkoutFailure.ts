import { isMobileApiError } from "../../platform/network/apiError.ts";
import { classifyCommerceMutationFailure, type CommerceMutationFailure } from "../../shared/commerce/commerceMutationState.ts";
import { checkoutCopy as copy } from "../../shared/messages/checkout.ts";

/** A pricing read cannot create an order, including when its response times out. */
export function classifyCheckoutPreflightFailure(error: unknown, direct: boolean): CommerceMutationFailure & { readonly requestId: string | null } {
  const failure = classifyCommerceMutationFailure(error);
  const incompatibleDirect = direct && isMobileApiError(error) && error.kind === "server" && error.status === 400
    && error.code === "INVALID_RESOURCE_ID" && /^购物车版本标识无效[。.]?$/u.test(error.message);
  const variantUnavailable = isMobileApiError(error) && error.code === "CHECKOUT_VARIANT_UNAVAILABLE";
  const unknown = !isMobileApiError(error);
  return { ...failure,
    message: variantUnavailable ? copy.variantUnavailableBody : incompatibleDirect ? copy.serviceRetry : unknown || failure.kind === "offline" ? copy.quoteRetry : failure.message,
    retryPolicy: incompatibleDirect || unknown ? "same-key" : failure.retryPolicy,
    requestId: isMobileApiError(error) ? error.requestId ?? error.traceId : null,
  };
}

export function presentCheckoutFailure(failure: CommerceMutationFailure & { readonly phase: "preflight" | "create" }, pending: boolean) {
  if (failure.code === "CHECKOUT_VARIANT_UNAVAILABLE") return { title: copy.variantUnavailableTitle, message: copy.variantUnavailableBody };
  if (failure.phase === "preflight") return { title: failure.code === "INVALID_RESOURCE_ID" ? copy.serviceUnavailable : copy.quoteFailed, message: failure.message };
  return pending ? { title: copy.submissionUnconfirmed, message: copy.submissionRecovery }
    : { title: copy.submissionFailed, message: failure.message };
}
