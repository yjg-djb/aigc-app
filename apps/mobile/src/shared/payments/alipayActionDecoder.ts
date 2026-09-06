import { MobileApiError } from "../../platform/network/apiError.ts";
import type { AlipayAppAction } from "../../platform/payments/alipayAppAction.ts";
export type AlipayActionRead = { readonly status: "ready"; readonly action: AlipayAppAction } | { readonly status: "reconciliation_required"; readonly action: null };
export type AlipayActionBinding = {
  readonly appId: string; readonly sellerId: string; readonly notifyUrl: string;
  readonly orderId: string; readonly attemptId: string; readonly idempotencyKey: string; readonly providerPaymentId: string;
  readonly amountMinor: number; readonly currency: string; readonly orderDueAt: string;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
function invalid(): never { throw new MobileApiError({ kind: "protocol", code: "INVALID_ALIPAY_ACTION", message: "支付调起参数无法验证，请重新确认订单。" }); }
function record(value: unknown, keys: readonly string[]): Readonly<Record<string, unknown>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const names = Object.keys(value); if (names.length !== keys.length || names.some(name => !keys.includes(name))) return invalid();
  return value as Readonly<Record<string, unknown>>;
}
function text(value: unknown, pattern: RegExp): string { return typeof value === "string" && pattern.test(value) ? value : invalid(); }
function instant(value: unknown): string {
  if (typeof value !== "string" || value.length !== 24 || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) return invalid(); return value;
}
const china = (at: number) => new Date(at + 8 * 3600000).toISOString().slice(0, 19).replace("T", " ");
/** Structural and original-request checks only. Trust comes from the authenticated platform API, not client RSA verification. */
export function decodeAlipayAction(value: unknown, expected: AlipayActionBinding, now: number): AlipayActionRead {
  if (!Number.isSafeInteger(now) || now < 0) return invalid();
  const result = record(value, ["status", "action"]);
  if (result.status === "reconciliation_required" && result.action === null) return { status: "reconciliation_required", action: null };
  if (result.status !== "ready") return invalid();
  const a = record(result.action, ["version", "type", "localPaymentId", "orderId", "idempotencyKey", "providerPaymentId", "issuedAt", "expiresAt", "parameters"]);
  const p = record(a.parameters, ["orderString"]), localPaymentId = text(a.localPaymentId, uuid), orderId = text(a.orderId, uuid), idempotencyKey = text(a.idempotencyKey, uuid);
  const appId = text(expected.appId, /^[0-9]{16,32}$/u), sellerId = text(expected.sellerId, /^2088[0-9]{12}$/u), outTradeNo = localPaymentId.replace(/-/gu, "");
  const providerPaymentId = `${appId}:${sellerId}:${outTradeNo}`;
  if (a.version !== 1 || a.type !== "alipay_app" || localPaymentId !== expected.attemptId || orderId !== expected.orderId || idempotencyKey !== expected.idempotencyKey
    || a.providerPaymentId !== providerPaymentId || providerPaymentId !== expected.providerPaymentId || expected.currency !== "CNY"
    || !Number.isSafeInteger(expected.amountMinor) || expected.amountMinor < 1 || expected.amountMinor > 10_000_000_000) return invalid();
  const issuedAt = instant(a.issuedAt), expiresAt = instant(a.expiresAt), issued = Date.parse(issuedAt), expires = Date.parse(expiresAt), due = Date.parse(instant(expected.orderDueAt));
  if (issued > now || expires <= issued || expires - issued > 86400000 || expires - now < 5000 || expires !== Math.floor(due / 60000) * 60000) return invalid();
  if (typeof p.orderString !== "string" || !p.orderString || p.orderString.length > 8192) return invalid();
  const orderString = p.orderString, names = ["app_id", "biz_content", "charset", "method", "notify_url", "sign_type", "timestamp", "version", "sign"], parts = orderString.split("&");
  if (parts.length !== names.length) return invalid();
  const fields: Record<string, string> = {};
  try {
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!, at = part.indexOf("="), name = names[i]!;
      if (at < 1 || part.slice(0, at) !== name) return invalid();
      const decoded = decodeURIComponent(part.slice(at + 1));
      if (`${name}=${encodeURIComponent(decoded)}` !== part) return invalid(); fields[name] = decoded;
    }
  } catch { return invalid(); }
  if (fields.app_id !== appId || fields.charset !== "utf-8" || fields.method !== "alipay.trade.app.pay" || fields.notify_url !== expected.notifyUrl
    || fields.sign_type !== "RSA2" || fields.version !== "1.0" || fields.timestamp !== china(issued)) return invalid();
  text(fields.sign, /^[A-Za-z0-9+/]{341}[AQgw]==$/u);
  let biz: Readonly<Record<string, unknown>>;
  try { biz = record(JSON.parse(fields.biz_content!), ["out_trade_no", "total_amount", "subject", "product_code", "seller_id", "time_expire"]); } catch { return invalid(); }
  const subject = biz.subject;
  if (typeof subject !== "string" || !subject || subject !== subject.trim() || [...subject].some(char => char.codePointAt(0)! < 32 || char.codePointAt(0) === 127)) return invalid();
  try { if ((encodeURIComponent(subject).match(/%[0-9A-F]{2}|[^%]/gu) ?? []).length > 128) return invalid(); } catch { return invalid(); }
  const exact = { out_trade_no: outTradeNo, total_amount: `${Math.floor(expected.amountMinor / 100)}.${String(expected.amountMinor % 100).padStart(2, "0")}`, subject,
    product_code: "QUICK_MSECURITY_PAY", seller_id: sellerId, time_expire: china(expires).slice(0, 16) };
  // Exact business encoding also rejects duplicate JSON keys and unintended SDK options; retain original bytes.
  if (JSON.stringify(exact) !== fields.biz_content) return invalid();
  return { status: "ready", action: Object.freeze({ version: 1, type: "alipay_app", localPaymentId, orderId, idempotencyKey, providerPaymentId, issuedAt, expiresAt, parameters: Object.freeze({ orderString }) }) };
}
