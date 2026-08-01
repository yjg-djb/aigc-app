import { apiRequest } from "./client";
import type { MarketApiProduct, PlatformBatchActionResult, ProductGovernanceAppeal } from "./types";

export function batchReviewProducts(
  items: Array<{ product_id: string; review_version_id: string }>,
  decision: "approve" | "reject",
  reason = "",
  idempotencyKey: string = crypto.randomUUID(),
): Promise<PlatformBatchActionResult> {
  return apiRequest<PlatformBatchActionResult>("/api/admin/product-reviews/batch", {
    method:"POST",
    body:JSON.stringify({ items, decision, reason, idempotency_key:idempotencyKey }),
  });
}

export function governProduct(
  productId: string,
  action: "force_offline" | "restore" | "appeal_reject",
  reason: string,
  appealId?: string,
  idempotencyKey: string = crypto.randomUUID(),
): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>(`/api/admin/product-governance/${encodeURIComponent(productId)}`, {
    method:"PATCH",
    body:JSON.stringify({ action, reason, appeal_id:appealId || null, idempotency_key:idempotencyKey }),
  });
}

export function submitProductGovernanceAppeal(
  productId: string,
  reason: string,
  idempotencyKey: string = crypto.randomUUID(),
): Promise<ProductGovernanceAppeal> {
  return apiRequest<ProductGovernanceAppeal>(`/api/merchant/products/${encodeURIComponent(productId)}/appeals`, {
    method:"POST",
    body:JSON.stringify({ reason, idempotency_key:idempotencyKey }),
  });
}
