/** Candidate handoff data. The signed string is a credential, never evidence of payment. */
export interface AlipayAppPaymentAction {
  readonly version: 1;
  readonly type: "alipay_app";
  readonly localPaymentId: string;
  readonly orderId: string;
  readonly idempotencyKey: string;
  readonly providerPaymentId: string;
  /** Original signing time; reading does not renew the string. */
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly parameters: Readonly<{ orderString: string }>;
}
export type AlipayAppActionReadResult =
  | { readonly status: "ready"; readonly action: AlipayAppPaymentAction }
  | { readonly status: "reconciliation_required"; readonly action: null };
