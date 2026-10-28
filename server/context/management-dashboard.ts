import type { IdentityPrincipal } from "./account.ts";

export interface ManagementMetric { key: string; label: string; value: number; definition: string }
export interface ManagementDashboard {
  scope: "merchant" | "platform";
  store_id: string | null;
  checked_at: string;
  period: "current_snapshot";
  metrics: ManagementMetric[];
  /** Store dashboards: today (Asia/Shanghai) and the store qualification's expiry. */
  today?: { orders: number; sales: number; currency: "CNY" };
  qualification_expires_at?: string | null;
}
export interface ManagementDashboardRepository {
  readMerchant(accountId: IdentityPrincipal["accountId"], storeId: string | null): Promise<ManagementDashboard>;
}
