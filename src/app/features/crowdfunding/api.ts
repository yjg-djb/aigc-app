import { apiRequest, apiRequestWithMetadata } from "../../services/httpClient";

/** Crowdfunding phase 1 and community settings (user-approved 2026-11-04). The server owns state; pages reread after each change. */
export type CampaignStatus = "draft" | "reviewing" | "rejected" | "live" | "succeeded" | "failed" | "priced" | "cancelled";
export interface CampaignOption { name: string; values: string[] }
export interface CampaignDraftInput {
  title: string; description: string; category: string; cover_url: string | null; image_urls: string[];
  target_quantity: number; price_min: number; price_max: number; duration_days: number; ship_days: number; per_user_limit: number; options: CampaignOption[];
}
export interface StoreCampaign extends CampaignDraftInput {
  id: string; status: CampaignStatus; version: number; reserved_quantity: number; currency: string;
  starts_at: string | null; ends_at: string | null; pricing_deadline: string | null; final_price: number | null; product_id: string | null; priority_until: string | null;
  review_note: string | null; created_at: string; updated_at: string; store: { id: string; name: string; logo_url: string | null };
  selection_counts: { selection: Record<string, string>; quantity: number }[];
  /** The platform rules this campaign went live with. */
  rules?: CrowdfundingRules | null;
  checks?: { store_open: boolean; category_open: boolean; store_live: number; rules_met: boolean; rules_message: string; live_below_limit: boolean; live_limit: number };
}
export interface CrowdfundingRules {
  reviewRequired: boolean; minDurationDays: number; maxDurationDays: number; minTargetQuantity: number; maxTargetQuantity: number;
  maxPriceSpread: number; maxPerUser: number; maxLivePerStore: number; priorityHours: number; pricingDays: number;
}
export interface CreatorRules { minPublicWorks: number; minAccountDays: number; violationLookbackDays: number; requireVerifiedPhone: boolean; maxOpenProposals: number; proposalClaimWants: number }
export interface CommunitySettings { creator: CreatorRules; crowdfunding: CrowdfundingRules }
export interface CommunitySettingsRecord { settings: CommunitySettings; version: number; updated_at: string | null }

export const campaignStatusLabel: Record<CampaignStatus, string> = {
  draft: "草稿", reviewing: "审核中", rejected: "未通过", live: "众筹中", succeeded: "已达成 · 待定价", failed: "未达成", priced: "已定价上架", cancelled: "已结束",
};

const json = (method: string, body: unknown, headers: Record<string, string> = {}): RequestInit => ({ method, headers, body: JSON.stringify(body) });
export const listStoreCampaigns = () => apiRequest<{ store: { id: string; name: string }; rules: CrowdfundingRules; items: StoreCampaign[] }>("/api/merchant/crowdfunding");
export const getStoreCampaign = (id: string) => apiRequest<StoreCampaign>(`/api/merchant/crowdfunding/${encodeURIComponent(id)}`);
export async function createCampaign(draft: CampaignDraftInput, key: string) {
  return (await apiRequestWithMetadata<StoreCampaign>("/api/merchant/crowdfunding", json("POST", draft, { "Idempotency-Key": key }))).data;
}
export const updateCampaign = (id: string, draft: CampaignDraftInput, version: number) =>
  apiRequest<StoreCampaign>(`/api/merchant/crowdfunding/${encodeURIComponent(id)}`, json("PATCH", { campaign: draft, expected_version: version }));
export const campaignAction = (id: string, action: "submit" | "withdraw" | "end", version: number) =>
  apiRequest<StoreCampaign>(`/api/merchant/crowdfunding/${encodeURIComponent(id)}/${action}`, json("POST", { expected_version: version }));
export const priceCampaign = (id: string, productId: string, version: number) =>
  apiRequest<StoreCampaign>(`/api/merchant/crowdfunding/${encodeURIComponent(id)}/price`, json("POST", { product_id: productId, expected_version: version }));
export type AdminCrowdfundingFilter = "reviewing" | "live" | "ended" | "all";
export const listReviewQueue = (status: AdminCrowdfundingFilter = "reviewing") =>
  apiRequest<{ items: StoreCampaign[] }>(
    status === "reviewing"
      ? "/api/admin/crowdfunding/reviews"
      : `/api/admin/crowdfunding/reviews?status=${encodeURIComponent(status)}`,
  );
export const reviewCampaign = (id: string, action: "approve" | "reject", note: string, version: number) =>
  apiRequest<StoreCampaign>(`/api/admin/crowdfunding/${encodeURIComponent(id)}/review`, json("POST", { action, note, expected_version: version }));
export const cancelCampaign = (id: string, reason: string, version: number) =>
  apiRequest<StoreCampaign>(`/api/admin/crowdfunding/${encodeURIComponent(id)}/cancel`, json("POST", { reason, expected_version: version }));
export const readCommunitySettings = () => apiRequest<CommunitySettingsRecord>("/api/admin/community-settings");
export const saveCommunitySettings = (settings: CommunitySettings, version: number, reason: string) =>
  apiRequest<CommunitySettingsRecord>("/api/admin/community-settings", json("PUT", { settings, expected_version: version, reason }));

export function formatYuan(value: number | null): string { return value === null ? "—" : `¥${value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`; }
export function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
