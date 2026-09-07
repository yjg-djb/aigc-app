import type { AlipayRefundRequest, AlipayRefundObservation } from "../integrations/alipay-refund.ts";

/** Internal worker policy. No account-facing route accepts these values. */
export interface AlipayRefundPolicy { readonly appId: string; readonly sellerId: string; readonly keyMode: "public_key"; readonly signatureKeySha256: string; readonly signingKeySha256: string; readonly reason: string; }
export interface AlipayRefundPrepared {
  readonly version: 1;
  readonly refundId: string;
  readonly paymentFactId: string;
  readonly request: AlipayRefundRequest;
  readonly policy: AlipayRefundPolicy;
  readonly fingerprint: string;
}
export interface AlipayRefundCheckpoint {
  readonly prepared: AlipayRefundPrepared;
  readonly dispatched: boolean;
  readonly observation: AlipayRefundObservation | null;
  readonly revision: number;
}
export interface AlipayRefundCommandRepository {
  prepare(refundId: string, policy: AlipayRefundPolicy): Promise<AlipayRefundCheckpoint>;
  claim(prepared: AlipayRefundPrepared): Promise<{ readonly claimed: boolean; readonly checkpoint: AlipayRefundCheckpoint }>;
  save(prepared: AlipayRefundPrepared, kind: "accepted" | "observed", observation: AlipayRefundObservation): Promise<AlipayRefundCheckpoint>;
}
