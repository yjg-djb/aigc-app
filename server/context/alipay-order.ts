import type { ProviderIntentRequest } from "./payment.ts";
import type { AlipayMerchant, createAlipayAppOrderSigner } from "../integrations/alipay-app-order.ts";

export type AlipayPreparedOrder = ReturnType<ReturnType<typeof createAlipayAppOrderSigner>["prepareIntent"]>;
export interface AlipayOrderScope {
  readonly userId: string;
  readonly fingerprint: string;
  readonly contextHash: string;
  readonly merchant: AlipayMerchant;
  readonly request: ProviderIntentRequest;
}
/** Server-private signed cashier instruction, not a provider receipt or proof of payment. */
export interface AlipayOrderJournal { readonly version: 1; readonly contextHash: string; readonly command: AlipayPreparedOrder; }
export type AlipayOrderRecovery = { readonly status: "ready"; readonly command: AlipayPreparedOrder; readonly replayed: boolean }
  | { readonly status: "reconciliation_required"; readonly command: null; readonly replayed: boolean };
export interface AlipayOrderRepository {
  prepare(scope: AlipayOrderScope, issue: (databaseNow: number) => AlipayPreparedOrder | Promise<AlipayPreparedOrder>): Promise<AlipayOrderRecovery>;
  recover(scope: AlipayOrderScope): Promise<AlipayOrderRecovery>;
}
