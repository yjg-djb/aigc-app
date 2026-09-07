// Keep the existing WeChat entry point while both channels share the public contract.
export { createRefundReviewApi, decodeRefundOperation, refundReadError, refundWorkLabels } from "./refundReviewApi";
export type { RefundOperation, RefundReviewApi, RefundReviewCommand } from "./refundReviewApi";
