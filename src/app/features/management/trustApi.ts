import { apiRequest } from "../../services/httpClient";

export type AiQuotaTier = "unverified" | "verified" | "buyer" | "vip" | "restricted";
export type AiQuotaTierOverride = "auto" | AiQuotaTier;
export type AiQuotaAlertKind = "zero_order_risk" | "buyer_quota_boost";
export type AiQuotaAlertStatus = "open" | "handled" | "dismissed";
export type AiQuotaAlertAction = "upgrade_vip" | "custom_limit" | "degrade_risk" | "exempt_risk" | "dismiss";

export interface TrustAiQuotaSettings {
  unverified_daily_limit: number;
  verified_daily_limit: number;
  buyer_daily_limit: number;
  vip_daily_limit: number;
  zero_order_window_days: number;
  unverified_zero_order_real_name_threshold: number;
  verified_zero_order_risk_alert_threshold: number;
  auto_degrade_zero_order_risk: boolean;
  risk_degraded_daily_limit: number;
  buyer_alert_usage_percent: number;
  unverified_monthly_limit: number;
  verified_monthly_limit: number;
  version: number;
  updated_at: string;
}

export interface TrustAiQuotaAlertRecord {
  id: string;
  user_id: string;
  display_name: string;
  kind: AiQuotaAlertKind;
  alert_day: string;
  status: AiQuotaAlertStatus;
  tier: AiQuotaTier;
  daily_used: number;
  daily_limit: number;
  window_used: number;
  valid_paid_orders: number;
  paid_amount_fen: number;
  message: string;
  handle_action: AiQuotaAlertAction | null;
  handle_note: string;
  handled_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface TrustAiQuotaAlertsResponse {
  items: TrustAiQuotaAlertRecord[];
  counts: {
    open_buyer_boost: number;
    open_zero_order_risk: number;
    open_total: number;
  };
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
  ai_quota?: {
    level: "L1" | "L2";
    tier: AiQuotaTier;
    tier_label: string;
    daily_limit: number;
    daily_used: number;
    daily_remaining: number;
    day: string;
    window_days: number;
    window_used: number;
    valid_paid_orders: number;
    paid_amount_fen: number;
    is_buyer: boolean;
    requires_real_name_for_quota: boolean;
    zero_order_risk_flagged: boolean;
    risk_degraded: boolean;
  } | null;
  risk_controls: {
    restrict_review_direct: boolean;
    restrict_fast_refund: boolean;
    restrict_checkout: boolean;
    risk_note: string;
    ai_quota_tier?: AiQuotaTierOverride;
    ai_daily_limit_override?: number | null;
    ai_risk_exempt?: boolean;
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
  const data = await apiRequest<{ settings?: Partial<TrustAiQuotaSettings> }>("/api/admin/trust/ai-quota");
  const s = data?.settings;
  if (!s) return null;
  const unverified = typeof s.unverified_daily_limit === "number" ? s.unverified_daily_limit : typeof s.unverified_monthly_limit === "number" ? s.unverified_monthly_limit : null;
  const verified = typeof s.verified_daily_limit === "number" ? s.verified_daily_limit : typeof s.verified_monthly_limit === "number" ? s.verified_monthly_limit : null;
  if (unverified === null || verified === null) return null;
  return {
    unverified_daily_limit: unverified,
    verified_daily_limit: verified,
    buyer_daily_limit: typeof s.buyer_daily_limit === "number" ? s.buyer_daily_limit : Math.max(verified, 50),
    vip_daily_limit: typeof s.vip_daily_limit === "number" ? s.vip_daily_limit : Math.max(verified, 100),
    zero_order_window_days: typeof s.zero_order_window_days === "number" ? s.zero_order_window_days : 30,
    unverified_zero_order_real_name_threshold: typeof s.unverified_zero_order_real_name_threshold === "number" ? s.unverified_zero_order_real_name_threshold : 45,
    verified_zero_order_risk_alert_threshold: typeof s.verified_zero_order_risk_alert_threshold === "number" ? s.verified_zero_order_risk_alert_threshold : 150,
    auto_degrade_zero_order_risk: Boolean(s.auto_degrade_zero_order_risk),
    risk_degraded_daily_limit: typeof s.risk_degraded_daily_limit === "number" ? s.risk_degraded_daily_limit : 5,
    buyer_alert_usage_percent: typeof s.buyer_alert_usage_percent === "number" ? s.buyer_alert_usage_percent : 80,
    unverified_monthly_limit: unverified,
    verified_monthly_limit: verified,
    version: typeof s.version === "number" ? s.version : 1,
    updated_at: typeof s.updated_at === "string" ? s.updated_at : new Date().toISOString(),
  };
}

export async function updateTrustAiQuota(input: {
  unverified_daily_limit: number;
  verified_daily_limit: number;
  buyer_daily_limit: number;
  vip_daily_limit: number;
  zero_order_window_days: number;
  unverified_zero_order_real_name_threshold: number;
  verified_zero_order_risk_alert_threshold: number;
  auto_degrade_zero_order_risk: boolean;
  risk_degraded_daily_limit: number;
  buyer_alert_usage_percent: number;
  expected_version: number;
  reason: string;
  idempotency_key: string;
}): Promise<{ replayed: boolean; settings: TrustAiQuotaSettings }> {
  return apiRequest("/api/admin/trust/ai-quota", {
    method: "PATCH",
    headers: { "Idempotency-Key": input.idempotency_key },
    body: JSON.stringify({
      ...input,
      unverified_monthly_limit: input.unverified_daily_limit,
      verified_monthly_limit: input.verified_daily_limit,
    }),
  });
}

export async function listTrustAiQuotaAlerts(params?: {
  kind?: AiQuotaAlertKind | "all";
  status?: AiQuotaAlertStatus | "all";
  limit?: number;
}): Promise<TrustAiQuotaAlertsResponse> {
  const qs = new URLSearchParams();
  qs.set("kind", params?.kind ?? "all");
  qs.set("status", params?.status ?? "open");
  qs.set("limit", String(params?.limit ?? 50));
  const data = await apiRequest<Partial<TrustAiQuotaAlertsResponse>>(`/api/admin/trust/ai-quota-alerts?${qs.toString()}`);
  return {
    items: Array.isArray(data?.items) ? data.items : [],
    counts: {
      open_buyer_boost: Number(data?.counts?.open_buyer_boost ?? 0),
      open_zero_order_risk: Number(data?.counts?.open_zero_order_risk ?? 0),
      open_total: Number(data?.counts?.open_total ?? 0),
    },
  };
}

export async function handleTrustAiQuotaAlert(
  alertId: string,
  body: {
    action: AiQuotaAlertAction;
    daily_limit?: number | null;
    reason: string;
    expected_version: number;
    idempotency_key: string;
  },
): Promise<{ replayed: boolean; item: TrustAiQuotaAlertRecord }> {
  return apiRequest(`/api/admin/trust/ai-quota-alerts/${encodeURIComponent(alertId)}`, {
    method: "PATCH",
    headers: { "Idempotency-Key": body.idempotency_key },
    body: JSON.stringify(body),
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
    ai_quota_tier?: AiQuotaTierOverride;
    ai_daily_limit_override?: number | null;
    ai_risk_exempt?: boolean;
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
