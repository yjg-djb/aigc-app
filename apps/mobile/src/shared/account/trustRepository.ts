import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";

export interface ConsumerIdentityStatus {
  readonly id?: string;
  readonly level: "L1" | "L2";
  readonly status: "unverified" | "pending" | "approved" | "rejected";
  readonly masked_real_name: string | null;
  readonly masked_id_number: string | null;
  readonly front_file_id: string | null;
  readonly back_file_id: string | null;
  readonly provider: string;
  readonly submitted_at: string | null;
  readonly reviewed_at: string | null;
  readonly reject_reason: string | null;
  readonly version: number;
}

export interface ConsumerCreatorStatus {
  readonly id?: string;
  readonly status: "none" | "pending" | "approved" | "rejected";
  readonly display_title: string | null;
  readonly bio: string | null;
  readonly specialties: readonly string[];
  readonly portfolio_note: string | null;
  readonly submitted_at: string | null;
  readonly reviewed_at: string | null;
  readonly reject_reason: string | null;
  readonly requires_real_name: boolean;
}

export interface ConsumerAiQuotaInfo {
  readonly level: "L1" | "L2";
  readonly tier?: "unverified" | "verified" | "buyer" | "vip" | "restricted";
  readonly tier_label?: string;
  readonly daily_limit?: number;
  readonly daily_used?: number;
  readonly daily_remaining?: number;
  readonly day?: string;
  readonly resets_at?: string;
  readonly unverified_daily_limit?: number;
  readonly verified_daily_limit?: number;
  readonly buyer_daily_limit?: number;
  readonly vip_daily_limit?: number;
  readonly is_buyer?: boolean;
  readonly requires_real_name_for_quota?: boolean;
  readonly zero_order_risk_flagged?: boolean;
  readonly risk_degraded?: boolean;
  readonly monthly_limit: number;
  readonly monthly_used: number;
  readonly monthly_remaining: number;
  readonly unverified_monthly_limit: number;
  readonly verified_monthly_limit: number;
  readonly month: string;
  readonly can_upgrade_by_real_name: boolean;
}

export interface ConsumerRiskStatus {
  readonly pending_payment_orders: number;
  readonly max_pending_payment_orders: number;
  readonly cancels_24h: number;
  readonly cancel_cooldown_threshold: number;
  readonly cancel_cooldown_active: boolean;
  readonly cooldown_until: string | null;
  readonly l2_exempts_cooldown: boolean;
}

export interface ConsumerTrustSnapshot {
  readonly identity: ConsumerIdentityStatus;
  readonly creator: ConsumerCreatorStatus;
  readonly ai_quota: ConsumerAiQuotaInfo | null;
  readonly risk_status: ConsumerRiskStatus;
}

export interface PublicStoreCompliance {
  readonly store_id: string;
  readonly store_name: string;
  readonly store_type: string;
  readonly entity_type: string;
  readonly entity_name: string | null;
  readonly masked_credit_code: string | null;
  readonly qualification_type: string | null;
  readonly qualification_expires_at: string | null;
  readonly qualification_verified: boolean;
  readonly qualification_state: "current" | "expiring" | "expired" | "missing";
}

export interface PublicCreatorBadge {
  readonly certified: boolean;
  readonly display_title: string | null;
  readonly specialties: readonly string[];
  readonly certified_at: string | null;
}

export async function getConsumerTrust(client: MobileApiClient, binding: string): Promise<ConsumerTrustSnapshot> {
  return client.request<ConsumerTrustSnapshot>("/api/account/trust", {
    auth: "required",
    replayPolicy: "never",
    expectedSessionBinding: binding,
  });
}

export async function uploadRealNameFile(
  client: MobileApiClient,
  binding: string,
  purpose: "id_front" | "id_back",
  bytes: Uint8Array,
  contentType: string,
  fileName: string,
  consentAccepted: boolean,
): Promise<{ readonly id: string; readonly purpose: string; readonly file_name: string }> {
  if (!consentAccepted) {
    throw new Error("请先勾选同意实名认证与个人信息脱敏保护说明后再上传证件照片。");
  }
  const normalizedType: "image/jpeg" | "image/png" | "image/webp" =
    contentType === "image/png" ? "image/png" : contentType === "image/webp" ? "image/webp" : "image/jpeg";
  const key = createSessionBoundIdempotencyKey(binding, "trust-id-upload");
  const res = await client.requestWithMetadata<{ readonly id: string; readonly purpose: string; readonly file_name: string }>(
    `/api/account/real-name/files?purpose=${encodeURIComponent(purpose)}`,
    {
      auth: "required",
      method: "POST",
      replayPolicy: "never",
      expectedSessionBinding: binding,
      idempotencyKey: key,
      headers: { "X-Trust-Consent": "accepted" },
      binaryUpload: { bytes, contentType: normalizedType, fileName },
    },
  );
  return res.data;
}

export async function submitRealNameVerification(
  client: MobileApiClient,
  binding: string,
  input: {
    readonly real_name: string;
    readonly id_number: string;
    readonly front_file_id: string | null;
    readonly back_file_id: string | null;
    readonly consent_accepted: boolean;
  },
): Promise<ConsumerTrustSnapshot> {
  return client.request<ConsumerTrustSnapshot>("/api/account/real-name", {
    auth: "required",
    method: "POST",
    replayPolicy: "never",
    expectedSessionBinding: binding,
    body: input,
  });
}

export async function supplementRealNameEvidence(
  client: MobileApiClient,
  binding: string,
  input: {
    readonly front_file_id: string;
    readonly back_file_id: string;
    readonly consent_accepted: boolean;
  },
): Promise<ConsumerTrustSnapshot> {
  return client.request<ConsumerTrustSnapshot>("/api/account/real-name/evidence", {
    auth: "required",
    method: "PATCH",
    replayPolicy: "never",
    expectedSessionBinding: binding,
    body: input,
  });
}

export async function submitCreatorCertification(
  client: MobileApiClient,
  binding: string,
  input: {
    readonly display_title: string;
    readonly bio: string;
    readonly specialties: readonly string[];
    readonly portfolio_note: string;
  },
): Promise<ConsumerTrustSnapshot> {
  return client.request<ConsumerTrustSnapshot>("/api/account/creator-certification", {
    auth: "required",
    method: "POST",
    replayPolicy: "never",
    expectedSessionBinding: binding,
    body: input,
  });
}

export async function getPublicStoreCompliance(client: MobileApiClient, storeId: string): Promise<PublicStoreCompliance | null> {
  try {
    return await client.request<PublicStoreCompliance>(`/api/public/trust/store/${encodeURIComponent(storeId)}`, {
      auth: "optional",
    });
  } catch {
    return null;
  }
}

export async function getPublicCreatorBadge(client: MobileApiClient, userId: string): Promise<PublicCreatorBadge | null> {
  try {
    return await client.request<PublicCreatorBadge>(`/api/public/trust/creator/${encodeURIComponent(userId)}`, {
      auth: "optional",
    });
  } catch {
    return null;
  }
}

export interface ProductLinkabilityItem {
  readonly product_id: string;
  readonly store_id: string | null;
  readonly store_name: string | null;
  readonly product_name: string | null;
  readonly effective_policy: "buyers_and_authorized" | "authorized_only" | "open" | "disabled";
  readonly can_link: boolean;
  readonly reason:
    | "store_owner_or_staff"
    | "authorized"
    | "verified_buyer"
    | "open_policy"
    | "requires_authorization"
    | "product_disabled"
    | "product_unavailable";
  readonly can_request_authorization: boolean;
  readonly auth_status: "pending" | "approved" | "rejected" | "revoked" | null;
  readonly is_verified_buyer: boolean;
  readonly is_store_member: boolean;
}

export interface ConsumerProductLinkRequestItem {
  readonly id: string;
  readonly store_id: string;
  readonly store_name: string;
  readonly product_id: string | null;
  readonly product_name: string | null;
  readonly scope: "store" | "product";
  readonly status: "pending" | "approved" | "rejected" | "revoked";
  readonly note: string;
  readonly expires_at: string | null;
  readonly reviewed_at: string | null;
  readonly review_reason: string | null;
  readonly version: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export async function checkProductLinkability(
  client: MobileApiClient,
  binding: string,
  productIds: readonly string[],
): Promise<readonly ProductLinkabilityItem[]> {
  if (!productIds.length) return [];
  const res = await client.request<{ readonly items: readonly ProductLinkabilityItem[] }>(
    "/api/account/product-links/eligibility",
    {
      auth: "required",
      method: "POST",
      replayPolicy: "never",
      expectedSessionBinding: binding,
      body: { product_ids: productIds },
    },
  );
  return res.items ?? [];
}

export async function listMyProductLinkRequests(
  client: MobileApiClient,
  binding: string,
): Promise<readonly ConsumerProductLinkRequestItem[]> {
  const res = await client.request<{ readonly items: readonly ConsumerProductLinkRequestItem[] }>(
    "/api/account/product-links/requests",
    {
      auth: "required",
      replayPolicy: "never",
      expectedSessionBinding: binding,
    },
  );
  return res.items ?? [];
}

export async function requestProductLinkAuthorization(
  client: MobileApiClient,
  binding: string,
  input: {
    readonly store_id: string;
    readonly product_id?: string | null;
    readonly scope: "store" | "product";
    readonly note?: string;
  },
): Promise<ConsumerProductLinkRequestItem> {
  const res = await client.request<{ readonly item: ConsumerProductLinkRequestItem }>(
    "/api/account/product-links/requests",
    {
      auth: "required",
      method: "POST",
      replayPolicy: "never",
      expectedSessionBinding: binding,
      body: input,
    },
  );
  return res.item;
}
