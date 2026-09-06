import { MobileApiError } from "../../platform/network/apiError.ts";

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
export type WechatpayActionRead = { readonly status: "ready"; readonly action: WechatpayAppAction }
  | { readonly status: "reconciliation_required"; readonly action: null };
export type WechatpayActionBinding = {
  readonly appId: string; readonly merchantId: string; readonly orderId: string; readonly attemptId: string; readonly providerPaymentId: string;
};
function invalid(): never {
  throw new MobileApiError({ kind: "protocol", code: "INVALID_WECHATPAY_ACTION", message: "支付调起参数无法验证，请重新确认订单。" });
}
function record(value: unknown, keys: readonly string[]): Readonly<Record<string, unknown>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const names = Object.keys(value);
  if (names.length !== keys.length || names.some(name => !keys.includes(name))) return invalid();
  return value as Readonly<Record<string, unknown>>;
}
function text(value: unknown, pattern: RegExp): string { return typeof value === "string" && pattern.test(value) ? value : invalid(); }
function instant(value: unknown): string {
  if (typeof value !== "string" || value.length !== 24 || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) return invalid();
  return value;
}
/** Shape/binding validation only, not client-side RSA verification or payment confirmation. */
export function decodeWechatpayAction(value: unknown, expected: WechatpayActionBinding, now: number): WechatpayActionRead {
  if (!Number.isSafeInteger(now) || now < 0) return invalid();
  const result = record(value, ["status", "action"]);
  if (result.status === "reconciliation_required" && result.action === null) return { status: "reconciliation_required", action: null };
  if (result.status !== "ready") return invalid();
  const a = record(result.action, ["version", "type", "localPaymentId", "orderId", "providerPaymentId", "issuedAt", "expiresAt", "parameters"]);
  const p = record(a.parameters, ["appId", "partnerId", "prepayId", "packageValue", "nonceStr", "timeStamp", "sign"]);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
  const localPaymentId = text(a.localPaymentId, uuid), orderId = text(a.orderId, uuid);
  const appId = text(p.appId, /^[A-Za-z0-9]{1,32}$/u), partnerId = text(p.partnerId, /^[0-9]{1,32}$/u);
  const providerPaymentId = `${partnerId}:${localPaymentId.replace(/-/gu, "")}`;
  if (a.version !== 1 || a.type !== "wechatpay_app" || p.packageValue !== "Sign=WXPay" || a.providerPaymentId !== providerPaymentId
    || appId !== expected.appId || partnerId !== expected.merchantId || localPaymentId !== expected.attemptId
    || orderId !== expected.orderId || providerPaymentId !== expected.providerPaymentId) return invalid();
  const issuedAt = instant(a.issuedAt), expiresAt = instant(a.expiresAt), issued = Date.parse(issuedAt), expires = Date.parse(expiresAt);
  const timeStamp = text(p.timeStamp, /^[1-9][0-9]{0,9}$/u);
  if (Number(timeStamp) !== Math.floor(issued / 1000) || expires <= issued || expires - issued > 60000
    || issued > now || expires - now < 5000) return invalid();
  // RSA2048 encodes 256 bytes into 344 canonical Base64 characters, including zero padding bits.
  const signature = text(p.sign, /^[A-Za-z0-9+/]{341}[AQgw]==$/u);
  return { status: "ready", action: Object.freeze({ version: 1, type: "wechatpay_app", localPaymentId, orderId, providerPaymentId, issuedAt, expiresAt,
    parameters: Object.freeze({ appId, partnerId, prepayId: text(p.prepayId, /^[A-Za-z0-9_-]{1,64}$/u), packageValue: "Sign=WXPay",
      nonceStr: text(p.nonceStr, /^[A-Za-z0-9]{16,32}$/u), timeStamp, sign: signature }) }) };
}
