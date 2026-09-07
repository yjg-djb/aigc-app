import type { AlipayRefundPrepared } from "./alipay-refund-command.ts";
import type { AlipayRefundObservation } from "../integrations/alipay-refund.ts";

/** Shared validation at both journal admission and terminal business application. No public observation input. */
export function validateAlipayRefundObservation(prepared: AlipayRefundPrepared, kind: "accepted" | "observed", observation: AlipayRefundObservation, previous: AlipayRefundObservation | null = null): void {
  const request = prepared.request;
  const fail = () => Object.assign(new Error("支付宝退款观察与原命令不一致"), { code: "ALIPAY_REFUND_COMMAND_CONFLICT", statusCode: 409, expose: true, retryable: false });
  const iso = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
  const hash = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
  if (observation.provider !== "alipay" || observation.localRefundId !== request.localRefundId
    || observation.providerPaymentId !== request.providerPaymentId || observation.transactionId !== request.transactionId
    || observation.outRequestNo !== request.localRefundId.replaceAll("-", "") || observation.totalMinor !== request.totalMinor
    || observation.refundMinor !== request.refundMinor || observation.currency !== "CNY"
    || observation.signatureKeySha256 !== prepared.policy.signatureKeySha256 || observation.responseFreshness !== "trusted_direct_exchange"
    || !hash(observation.payloadHash) || !hash(observation.signedBodySha256) || !iso(observation.observedAt)
    || (kind !== "accepted" && kind !== "observed")) throw fail();
  if (kind === "accepted") {
    if (observation.status !== "query_required" || observation.succeededAt !== null
      || !Number.isSafeInteger(observation.cumulativeRefundMinor) || observation.cumulativeRefundMinor! < 0 || observation.cumulativeRefundMinor! > request.totalMinor
      || ![null, "Y", "N"].includes(observation.fundChange)
      || (observation.fundChange === "Y" && observation.cumulativeRefundMinor! < request.refundMinor)) throw fail();
  } else if (observation.status !== "succeeded" || observation.cumulativeRefundMinor !== null || observation.fundChange !== null
    || (observation.succeededAt !== null && (!iso(observation.succeededAt) || Date.parse(observation.succeededAt) > Date.parse(observation.observedAt) + 300000))) throw fail();
  if (previous && (observation.observedAt < previous.observedAt || (previous.status === "succeeded"
    && (observation.status !== "succeeded" || (previous.succeededAt !== null && observation.succeededAt !== previous.succeededAt))))) throw fail();
}
