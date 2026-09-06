import type { ProviderIntentRequest } from "./payment.ts";
import type { WechatpaySignedAppOrder } from "../integrations/wechatpay-app-order.ts";
import type { WechatpayAppOrderReceipt } from "../integrations/wechatpay-app-order-exchange.ts";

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
