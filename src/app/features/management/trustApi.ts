import { apiRequest } from "../../services/httpClient";

export interface TrustAiQuotaSettings {
  unverified_monthly_limit: number;
  verified_monthly_limit: number;
  version: number;
  updated_at: string;
}

export interface RealNameReviewItem {
  id: string;
  user_id: string;
  display_name: string;
  status: "pending" | "approved" | "rejected";
  masked_real_name: string;
  masked_id_number: string;
  front_file_id: string | null;
  back_file_id: string | null;
  provider: string;
  submitted_at: string;
  reviewed_at: string | null;
  reject_reason: string | null;
  version: number;
}

export interface CreatorCertReviewItem {
  id: string;
  user_id: string;
  display_name: string;
  status: "pending" | "approved" | "rejected";
  display_title: string;
  bio: string;
  specialties: string[];
  portfolio_note: string;
  real_name_verified: boolean;
  submitted_at: string;
  reviewed_at: string | null;
  reject_reason: string | null;
  version: number;
}

export interface AdminUserTrustSummary {
  user_id: string;
  identity: {
    id?: string;
    level: "L1" | "L2";
    status: string;
    masked_real_name?: string;
    masked_id_number?: string;
    front_file_id?: string | null;
    back_file_id?: string | null;
    submitted_at?: string | null;
    reviewed_at?: string | null;
    reject_reason?: string | null;
    version?: number;
  };
  creator: {
    id?: string;
    status: string;
    display_title?: string;
    specialties?: string[];
    submitted_at?: string | null;
    reviewed_at?: string | null;
    version?: number;
  };
  risk_controls: {
    restrict_review_direct: boolean;
    restrict_fast_refund: boolean;
    restrict_checkout: boolean;
    risk_note: string;
    version: number;
    updated_at: string | null;
  };
  risk_metrics: {
    after_sales_30d: number;
    paid_orders_30d: number;
    refund_rate_30d: number;
    cancels_24h: number;
    pending_payment_orders: number;
  };
}

export interface StoreQualificationRenewalRecord {
  id: string;
  store_id: string;
  entity_type: "company" | "sole_proprietor";
  entity_name: string;
  credit_code: string;
  legal_rep_name: string;
  license_file_id: string | null;
  requested_expires_at: string;
  note: string;
  status: "pending" | "approved" | "rejected";
  reviewed_at: string | null;
  review_reason: string | null;
  created_at: string;
  updated_at: string;
}

export async function uploadStoreLicenseFile(file: File, idempotencyKey?: string): Promise<{ id: string; file_name: string }> {
  const bytes = await file.arrayBuffer();
  const key = idempotencyKey || crypto.randomUUID();
  return apiRequest<{ id: string; file_name: string }>("/api/merchant/qualification-files", {
    method: "POST",
    headers: {
      "Content-Type": file.type || "image/jpeg",
      "X-File-Name": encodeURIComponent(file.name || "business-license.jpg"),
      "Idempotency-Key": key,
    },
    body: bytes,
  });
}

export async function listStoreRenewals(): Promise<StoreQualificationRenewalRecord[]> {
  const data = await apiRequest<{ items?: StoreQualificationRenewalRecord[] }>("/api/merchant/store/qualification-renewals");
  return Array.isArray(data?.items) ? data.items : [];
}

export async function submitStoreRenewal(input: {
  entity_type: "company" | "sole_proprietor";
  entity_name: string;
  credit_code: string;
  legal_rep_name: string;
  license_file_id: string | null;
  requested_expires_at: string;
  note: string;
  idempotency_key: string;
}): Promise<StoreQualificationRenewalRecord> {
  const { idempotency_key, ...payload } = input;
  const data = await apiRequest<{ item: StoreQualificationRenewalRecord }>("/api/merchant/store/qualification-renewals", {
    method: "POST",
    headers: { "Idempotency-Key": idempotency_key },
    body: JSON.stringify(payload),
  });
  return data.item;
}

export async function getTrustAiQuota(): Promise<TrustAiQuotaSettings | null> {
  const data = await apiRequest<{ settings?: TrustAiQuotaSettings }>("/api/admin/trust/ai-quota");
  if (!data?.settings || typeof data.settings.unverified_monthly_limit !== "number") return null;
  return data.settings;
}

export async function updateTrustAiQuota(input: {
  unverified_monthly_limit: number;
  verified_monthly_limit: number;
  expected_version: number;
  reason: string;
  idempotency_key: string;
}): Promise<{ replayed: boolean; settings: TrustAiQuotaSettings }> {
  return apiRequest("/api/admin/trust/ai-quota", {
    method: "PATCH",
    headers: { "Idempotency-Key": input.idempotency_key },
    body: JSON.stringify(input),
  });
}

export async function listRealNameVerifications(status: "pending" | "approved" | "rejected" | "all"): Promise<RealNameReviewItem[]> {
  const data = await apiRequest<{ items?: RealNameReviewItem[] }>(`/api/admin/trust/real-name-verifications?status=${encodeURIComponent(status)}&limit=50`);
  return Array.isArray(data?.items) ? data.items : [];
}

export async function reviewRealNameVerification(
  id: string,
  body: { decision: "approve" | "reject"; reason: string; expected_version: number; idempotency_key: string },
): Promise<{ replayed: boolean; item: RealNameReviewItem }> {
  return apiRequest(`/api/admin/trust/real-name-verifications/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Idempotency-Key": body.idempotency_key },
    body: JSON.stringify(body),
  });
}

export async function listCreatorCertifications(status: "pending" | "approved" | "rejected" | "all"): Promise<CreatorCertReviewItem[]> {
  const data = await apiRequest<{ items?: CreatorCertReviewItem[] }>(`/api/admin/trust/creator-certifications?status=${encodeURIComponent(status)}&limit=50`);
  return Array.isArray(data?.items) ? data.items : [];
}

export async function reviewCreatorCertification(
  id: string,
  body: { decision: "approve" | "reject"; reason: string; expected_version: number; idempotency_key: string },
): Promise<{ replayed: boolean; item: CreatorCertReviewItem }> {
  return apiRequest(`/api/admin/trust/creator-certifications/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Idempotency-Key": body.idempotency_key },
    body: JSON.stringify(body),
  });
}

export async function getAdminUserTrust(userId: string): Promise<AdminUserTrustSummary | null> {
  const data = await apiRequest<AdminUserTrustSummary>(`/api/admin/trust/users/${encodeURIComponent(userId)}`);
  if (!data || data.user_id !== userId) return null;
  return data;
}

export async function updateAdminUserRiskControls(
  userId: string,
  body: {
    restrict_review_direct: boolean;
    restrict_fast_refund: boolean;
    restrict_checkout: boolean;
    risk_note: string;
    expected_version: number;
    reason: string;
    idempotency_key: string;
  },
): Promise<{ replayed: boolean; risk_controls: AdminUserTrustSummary["risk_controls"] }> {
  return apiRequest(`/api/admin/trust/users/${encodeURIComponent(userId)}/risk-controls`, {
    method: "PATCH",
    headers: { "Idempotency-Key": body.idempotency_key },
    body: JSON.stringify(body),
  });
}

export async function listAdminStoreRenewals(storeId: string): Promise<StoreQualificationRenewalRecord[]> {
  const data = await apiRequest<{ items?: StoreQualificationRenewalRecord[] }>(
    `/api/admin/store-applications/${encodeURIComponent(storeId)}/qualification-renewals`,
  );
  return Array.isArray(data?.items) ? data.items : [];
}

export async function reviewAdminStoreRenewal(
  storeId: string,
  renewalId: string,
  body: { decision: "approve" | "reject"; reason: string; idempotency_key: string },
): Promise<{ replayed: boolean; item: StoreQualificationRenewalRecord }> {
  return apiRequest(
    `/api/admin/store-applications/${encodeURIComponent(storeId)}/qualification-renewals/${encodeURIComponent(renewalId)}`,
    {
      method: "PATCH",
      headers: { "Idempotency-Key": body.idempotency_key },
      body: JSON.stringify(body),
    },
  );
}
