import type { ProviderIntentRequest } from "./payment.ts";
import type { WechatpaySignedAppOrder } from "../integrations/wechatpay-app-order.ts";
import type { WechatpayAppOrderReceipt } from "../integrations/wechatpay-app-order-exchange.ts";

/** Version-one creation context shared by creation and later action reads. */
export function wechatpayPrepayContextHash(merchantId: string, appId: string, notifyUrl: string, description: string): string {
  return createHash("sha256").update(JSON.stringify([merchantId, appId, notifyUrl, description])).digest("hex");
}

/** Internal server evidence. Never serialize this journal into client_action or public authority. */
export interface WechatpayPrepayScope {
  readonly userId: string;
  readonly fingerprint: string;
  readonly contextHash: string;
  readonly merchantId: string;
  readonly request: ProviderIntentRequest;
}
export interface WechatpayPrepayJournal {
  readonly version: 1;
  readonly token: string;
  readonly contextHash: string;
  readonly commandHash: string;
  readonly startedAt: string;
  readonly receipt: WechatpayAppOrderReceipt | null;
}
export interface WechatpayPrepayRecovery {
  readonly journal: WechatpayPrepayJournal;
  readonly receiptUsable: boolean;
}
export interface WechatpayPrepayRepository {
  recover(scope: WechatpayPrepayScope): Promise<WechatpayPrepayRecovery | null>;
  begin(scope: WechatpayPrepayScope, command: WechatpaySignedAppOrder): Promise<{ claimed: boolean; recovery: WechatpayPrepayRecovery }>;
  save(scope: WechatpayPrepayScope, token: string, receipt: WechatpayAppOrderReceipt): Promise<WechatpayPrepayRecovery>;
}
import { createHash } from "node:crypto";
