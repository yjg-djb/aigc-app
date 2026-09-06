import type { WechatpayAppOrderReceipt } from "../integrations/wechatpay-app-order-exchange.ts";
import type { WechatpayPrepayScope } from "./wechatpay-prepay.ts";

/** Candidate wire contract. An action is a handoff credential, never a payment fact. */
export interface WechatpayAppPaymentAction {
  readonly version: 1;
  readonly type: "wechatpay_app";
  readonly localPaymentId: string;
  readonly orderId: string;
  readonly providerPaymentId: string;
  readonly issuedAt: string;
  /** Local do-not-use-after deadline; does not revoke the provider's prepay session. */
  readonly expiresAt: string;
  readonly parameters: Readonly<{
    appId: string;
    partnerId: string;
    prepayId: string;
    packageValue: "Sign=WXPay";
    nonceStr: string;
    timeStamp: string;
    sign: string;
  }>;
}
export type WechatpayAppActionReadResult =
  | { readonly status: "ready"; readonly action: WechatpayAppPaymentAction }
  | { readonly status: "reconciliation_required"; readonly action: null };

export interface WechatpayAppActionRepository {
  /** Invoke only synchronous signing while current payment/order rows remain locked.
   * Implementations must not call network code or persist the returned action. */
  readAction(scope: WechatpayPrepayScope,
    issue: (receipt: WechatpayAppOrderReceipt) => WechatpayAppPaymentAction | null): Promise<WechatpayAppPaymentAction | null>;
}
