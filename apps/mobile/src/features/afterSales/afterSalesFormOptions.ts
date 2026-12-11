import type { AfterSaleRequest, AfterSaleType } from "../../../../../clients/after-sales/contract.ts";
import { consumerPages } from "../../shared/messages/consumerPages.ts";

const copy = consumerPages.afterSales;

export const MAX_EVIDENCE_PHOTOS = 3;
export const terminalStatuses: readonly AfterSaleRequest["status"][] = ["refund_confirmed", "resolved", "rejected", "withdrawn"];

export const unshippedTypeOptions: readonly { readonly value: AfterSaleType; readonly label: string }[] = [
  { value: "cancel_refund", label: copy.cancelRefund },
  { value: "refund_only", label: copy.refund },
];

export const typeOptions: readonly { readonly value: AfterSaleType; readonly label: string }[] = [
  { value: "refund_only", label: copy.refund },
  { value: "return_refund", label: copy.returnRefund },
  { value: "exchange", label: copy.exchange },
  { value: "reship", label: copy.replace },
];

export const reasonOptions: readonly { readonly value: string; readonly label: string }[] = [
  { value: "no_longer_needed", label: "不想要了" },
  { value: "size_mismatch", label: "尺码不合适" },
  { value: "quality_issue", label: "质量问题" },
  { value: "not_as_described", label: "与描述不符" },
  { value: "wrong_item", label: "商家发错货" },
  { value: "not_received", label: "未收到货" },
  { value: "other", label: "其他原因" },
];

const eligibilityReasonLabels: Readonly<Record<string, string>> = {
  AFTER_SALE_INELIGIBLE: "当前订单状态暂不可申请售后",
  AFTER_SALE_ALREADY_ACTIVE: "该商品已有处理中的售后，请先查看原申请",
  PAYMENT_SOURCE_NOT_FOUND: "未找到对应的支付记录，请刷新订单后重试",
  REFUND_PAYMENT_AMBIGUOUS: "订单支付记录需人工核对，请联系客服协助",
  REFUND_FULFILLMENT_BINDING_CONFLICT: "订单金额核对异常，请联系客服协助",
  AFTER_SALE_NO_REFUNDABLE_AMOUNT: "该订单已无剩余可退金额",
};

export function formatEligibilityReason(reason: string | null): string | null {
  if (!reason) return null;
  return eligibilityReasonLabels[reason] ?? reason;
}
