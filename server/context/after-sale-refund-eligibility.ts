export type AfterSaleRefundBlockReason = "AFTER_SALE_INELIGIBLE" | "AFTER_SALE_ALREADY_ACTIVE" | "PAYMENT_SOURCE_NOT_FOUND" | "REFUND_PAYMENT_AMBIGUOUS" | "REFUND_FULFILLMENT_BINDING_CONFLICT" | "AFTER_SALE_NO_REFUNDABLE_AMOUNT";
/** A read snapshot for a fulfillment-level refund application, never a refund authorization. */
export interface AfterSaleRefundEligibility {
  readonly fulfillment_id: string;
  readonly order_id: string;
  readonly currency: string;
  readonly eligible: boolean;
  readonly reason: AfterSaleRefundBlockReason | null;
  readonly available_amount: number | null;
  readonly refunded_amount: number | null;
  readonly pending_refund_amount: number | null;
  readonly active_request_id: string | null;
  readonly as_of: string;
}
