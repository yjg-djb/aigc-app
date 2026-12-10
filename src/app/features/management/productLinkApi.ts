import { apiRequest } from "../../services/httpClient";

export type StoreLinkPolicy = "buyers_and_authorized" | "authorized_only" | "open";
export type ProductLinkOverride = "inherit" | "buyers_and_authorized" | "authorized_only" | "open" | "disabled";
export type EffectiveProductLinkPolicy = "buyers_and_authorized" | "authorized_only" | "open" | "disabled";

export interface StoreProductLinkProductRow {
  product_id: string;
  name: string;
  cover_url: string | null;
  status: string;
  override_policy: ProductLinkOverride;
  effective_policy: EffectiveProductLinkPolicy;
  linked_creation_count: number;
}

export interface StoreProductLinkSettings {
  store_id: string;
  default_policy: StoreLinkPolicy;
  version: number;
  updated_at: string | null;
  pending_request_count: number;
  active_authorization_count: number;
  linked_creation_count: number;
  products: StoreProductLinkProductRow[];
}

export interface StoreProductLinkAuthItem {
  id: string;
  store_id: string;
  product_id: string | null;
  product_name: string | null;
  scope: "store" | "product";
  creator_user_id: string;
  creator_display_name: string;
  creator_avatar_url: string | null;
  creator_title: string | null;
  creator_specialties: string[];
  creator_real_name_verified: boolean;
  creator_certified: boolean;
  creator_published_works: number;
  status: "pending" | "approved" | "rejected" | "revoked";
  note: string;
  expires_at: string | null;
  reviewed_at: string | null;
  review_reason: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface StoreLinkedCreationItem {
  creation_id: string;
  title: string;
  cover_url: string | null;
  author_id: string;
  author_name: string;
  published_at: string | null;
  store_products: Array<{ id: string; name: string }>;
  link_source: "store_member" | "authorized" | "verified_buyer" | "open_or_legacy";
}

export function getStoreProductLinkSettings(): Promise<StoreProductLinkSettings> {
  return apiRequest<StoreProductLinkSettings>("/api/merchant/store/product-links/settings", { method: "GET" });
}

export function updateStoreLinkPolicy(defaultPolicy: StoreLinkPolicy): Promise<StoreProductLinkSettings> {
  return apiRequest<StoreProductLinkSettings>("/api/merchant/store/product-links/policy", {
    method: "PATCH",
    body: JSON.stringify({ default_policy: defaultPolicy }),
  });
}

export function updateStoreProductLinkOverride(
  productId: string,
  policy: ProductLinkOverride,
): Promise<StoreProductLinkSettings> {
  return apiRequest<StoreProductLinkSettings>(
    `/api/merchant/store/product-links/products/${encodeURIComponent(productId)}/policy`,
    {
      method: "PUT",
      body: JSON.stringify({ policy }),
    },
  );
}

export async function listStoreLinkAuthorizations(
  status: "pending" | "approved" | "rejected" | "revoked" | "all" = "pending",
): Promise<StoreProductLinkAuthItem[]> {
  const res = await apiRequest<{ items: StoreProductLinkAuthItem[] }>(
    `/api/merchant/store/product-links/authorizations?status=${encodeURIComponent(status)}`,
    { method: "GET" },
  );
  return res.items ?? [];
}

export function reviewStoreLinkAuthorization(
  authId: string,
  input: {
    decision: "approve" | "reject" | "revoke";
    reason?: string;
    expires_days?: number | null;
    expected_version: number;
    idempotency_key: string;
  },
): Promise<{ item: StoreProductLinkAuthItem; replayed: boolean }> {
  const { idempotency_key, ...payload } = input;
  return apiRequest<{ item: StoreProductLinkAuthItem; replayed: boolean }>(
    `/api/merchant/store/product-links/authorizations/${encodeURIComponent(authId)}`,
    {
      method: "PATCH",
      headers: { "Idempotency-Key": idempotency_key },
      body: JSON.stringify(payload),
    },
  );
}

export async function listStoreLinkedCreations(limit = 50): Promise<StoreLinkedCreationItem[]> {
  const res = await apiRequest<{ items: StoreLinkedCreationItem[] }>(
    `/api/merchant/store/product-links/creations?limit=${limit}`,
    { method: "GET" },
  );
  return res.items ?? [];
}

export function unlinkStoreCreationProducts(
  creationId: string,
  reason: string,
  idempotencyKey: string,
): Promise<{ creation_id: string; removed_product_ids: string[]; replayed: boolean }> {
  return apiRequest<{ creation_id: string; removed_product_ids: string[]; replayed: boolean }>(
    `/api/merchant/store/product-links/creations/${encodeURIComponent(creationId)}/unlink`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ reason }),
    },
  );
}
