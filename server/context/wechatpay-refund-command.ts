import type { WechatpayRefundRequest, WechatpayRefundObservation } from "../integrations/wechatpay-refund.ts";

/** Internal worker policy. No account-facing route accepts these values. */
export interface WechatpayRefundPolicy { readonly merchantId: string; readonly notifyUrl: string; readonly reason: string; }
export interface WechatpayRefundPrepared {
  readonly version: 1;
  readonly refundId: string;
  readonly paymentFactId: string;
  readonly request: WechatpayRefundRequest;
  readonly policy: WechatpayRefundPolicy;
  readonly fingerprint: string;
}
export interface WechatpayRefundCheckpoint {
  readonly prepared: WechatpayRefundPrepared;
  readonly dispatched: boolean;
  readonly observation: WechatpayRefundObservation | null;
  readonly revision: number;
}
export interface WechatpayRefundCommandRepository {
  prepare(refundId: string, policy: WechatpayRefundPolicy): Promise<WechatpayRefundCheckpoint>;
  claim(prepared: WechatpayRefundPrepared): Promise<{ readonly claimed: boolean; readonly checkpoint: WechatpayRefundCheckpoint }>;
  save(prepared: WechatpayRefundPrepared, kind: "accepted" | "observed", observation: WechatpayRefundObservation): Promise<WechatpayRefundCheckpoint>;
}
