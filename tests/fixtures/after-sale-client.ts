import type { AfterSaleRefundEligibility, AfterSaleRequest } from "../../clients/after-sales/contract.ts";
export const orderId = "af110000-0000-4000-8000-000000000001", fulfillmentId = "af110000-0000-4000-8000-000000000002", key = "af110000-0000-4000-8000-000000000003", id = "af110000-0000-4000-8000-000000000004";
export const input = { fulfillmentId, requestType: "refund_only" as const, reason: "Synthetic reviewed reason" };
export const eligibility: AfterSaleRefundEligibility = { order_id: orderId, fulfillment_id: fulfillmentId, currency: "CNY", eligible: true, reason: null,
  available_amount: 15, refunded_amount: 30, pending_refund_amount: 5, active_request_id: null, as_of: "2026-10-04T10:00:00.000Z" };
export const request: AfterSaleRequest = { id, request_no: "AS-SYNTHETIC", order_id: orderId, fulfillment_id: fulfillmentId, request_type: "refund_only", status: "pending_merchant",
  reason: input.reason, requested_amount: 15, approved_amount: null, version: 1, created_at: eligibility.as_of, updated_at: eligibility.as_of, response_due_at: null, return_due_at: null, refund_due_at: null, refund_confirmed_at: null, resolved_at: null, store_name: "Synthetic", fulfillment_status: "paid" };
export function deferred<T>() { let resolve!: (value: T) => void, reject!: (cause: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
