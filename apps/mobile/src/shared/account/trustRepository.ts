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
): Promise<{ readonly id: string; readonly purpose: string; readonly file_name: string }> {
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
