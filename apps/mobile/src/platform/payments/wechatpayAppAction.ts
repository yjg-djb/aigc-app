/** Short-lived server-issued input to the owned native adapter, never payment authority. */
export type WechatpayAppAction = {
  readonly version: 1;
  readonly type: "wechatpay_app";
  readonly localPaymentId: string;
  readonly orderId: string;
  readonly providerPaymentId: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly parameters: Readonly<{ appId: string; partnerId: string; prepayId: string; packageValue: "Sign=WXPay"; nonceStr: string; timeStamp: string; sign: string }>;
};
