import type { CommerceOrderStatus, CommercePaymentStatus } from "../commerce/commerceTypes.ts";

export type PaymentAttemptStatus = "pending" | "succeeded" | "failed" | "partially_refunded" | "refunded";

/** Public, non-secret facts only. Provider-specific signed clientAction is deliberately not exposed. */
export type PaymentAttempt = {
  readonly id: string;
  readonly orderId: string;
  readonly provider: string;
  readonly providerPaymentId: string | null;
  readonly amountMinor: number;
  readonly currency: string;
  readonly status: PaymentAttemptStatus;
  readonly providerExpiresAt: string | null;
  readonly failureCode: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type PaymentOrderAuthority = {
  readonly id: string;
  readonly orderNo: string;
  readonly status: CommerceOrderStatus;
  readonly paymentStatus: CommercePaymentStatus;
  readonly totalMinor: number;
  readonly currency: string;
  readonly paymentDueAt: string | null;
  readonly paymentAnomaly: string | null;
};

export type PaymentAuthority = {
  readonly order: PaymentOrderAuthority;
  readonly attempts: readonly PaymentAttempt[];
  readonly hasMoreAttempts: boolean;
};

export type PaymentGatewayAvailability = {
  readonly configured: boolean;
  readonly providers: readonly string[];
};

export type PaymentAuthorityRead = PaymentAuthority & { readonly gateway: PaymentGatewayAvailability };

export type PaymentIntentReference = {
  readonly orderId: string;
  readonly provider: string;
  readonly idempotencyKey: string;
};

export type RecoveredPaymentIntent = {
  readonly attempt: PaymentAttempt;
  readonly authority: PaymentAuthorityRead;
};
