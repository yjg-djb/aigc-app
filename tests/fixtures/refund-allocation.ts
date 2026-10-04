import type { AllocationProposal, AllocationSnapshot } from "../../src/app/features/admin/refund-allocation/contract";
export const allocationId = (suffix: number) => `a4300000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
export const actorId = allocationId(1), reviewerId = allocationId(2), refundId = allocationId(3), proposalId = allocationId(4), key = allocationId(5);
export const snapshot: AllocationSnapshot = {
  source: { refundId, afterSaleId: allocationId(6), orderId: allocationId(7), fulfillmentId: allocationId(8), paymentId: allocationId(9), currency: "CNY", provider: "alipay", paymentAmountMinor: 10000, amountMinor: 2000, inventoryFingerprint: "a".repeat(64),
    items: [{ orderItemId: allocationId(10), lineTotalMinor: 3000 }, { orderItemId: allocationId(11), lineTotalMinor: 7000 }] }, sourceFingerprint: "b".repeat(64), proposals: [],
};
export const lines = [{ orderItemId: allocationId(10), amountMinor: 2000 }, { orderItemId: allocationId(11), amountMinor: 0 }];
export const reason = "根据原退款材料逐项确认金额", evidenceRef = "internal-evidence-20261004", reviewNote = "已独立核对原始凭证与退款金额";
export const proposal: AllocationProposal = { id: proposalId, refundId, source: snapshot.source, sourceFingerprint: snapshot.sourceFingerprint, items: lines, reason, evidenceRef, requestedBy: actorId,
  status: "pending", reviewedBy: null, reviewNote: null, createdAt: "2026-10-04T01:00:00.000Z", reviewedAt: null };
export const approved: AllocationProposal = { ...proposal, status: "approved", reviewedBy: reviewerId, reviewNote, reviewedAt: "2026-10-04T02:00:00.000Z" };
export const access = { userId: actorId, permissions: ["platform.finance.read", "platform.finance.manage"], source: "postgres", aal: "aal2" };
export function deferred<T>() { let resolve!: (value: T) => void, reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
