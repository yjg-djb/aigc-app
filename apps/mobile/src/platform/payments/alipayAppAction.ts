/** Original server-signed cashier data, never payment authority or a persistence record. */
export type AlipayAppAction = {
  readonly version: 1;
  readonly type: "alipay_app";
  readonly localPaymentId: string;
  readonly orderId: string;
  readonly idempotencyKey: string;
  readonly providerPaymentId: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly parameters: Readonly<{ orderString: string }>;
};
