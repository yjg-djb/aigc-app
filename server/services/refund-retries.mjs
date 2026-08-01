import {
  AI_WORKER_DEPLOYMENT_SCOPE,
  configured,
  PAYMENT_REFUND_RETRY_LEASE_MS,
} from "../config.mjs";
import { supabaseRpc } from "../repositories/data.mjs";
import { resolveRefundProviderState } from "./refund-provider.mjs";
import { dispatchConfiguredRefund } from "./refund-results.mjs";

export async function processNextRefundRetry({ workerId } = {}) {
  const providerState = resolveRefundProviderState();
  if (!configured.database || !providerState.configured) return null;
  const rows = await supabaseRpc("claim_payment_refund_retry", {
    p_worker_id:workerId,
    p_deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
    p_provider:providerState.provider,
    p_lease_seconds:Math.max(30, Math.round(PAYMENT_REFUND_RETRY_LEASE_MS / 1000)),
  });
  const refund = rows?.[0];
  if (!refund) return null;
  let result;
  try {
    result = await dispatchConfiguredRefund(refund.after_sale_id, {
      expectedProvider:refund.provider,
    });
  } catch (error) {
    throw Object.assign(error instanceof Error ? error : new Error("退款自动补偿失败"), {
      refundId:refund.id,
    });
  }
  return {
    refundId:refund.id,
    afterSaleId:refund.after_sale_id,
    attemptCount:refund.attempt_count,
    status:result.status,
  };
}
