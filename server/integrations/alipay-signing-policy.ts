import { alipayCanonical, type AlipaySigningFields } from "./alipay-signing.ts";

export interface AlipaySigningPolicy {
  readonly appId: string; readonly sellerId: string; readonly notifyUrl: string;
  readonly maxAmountMinor: number; readonly allowRefunds: boolean;
  readonly singleRefund?: Readonly<{ outTradeNo: string; amountMinor: number }>;
}
const reject = () => Object.assign(new Error("签名请求未通过策略校验"), { code: "ALIPAY_SIGNING_POLICY_REJECTED" });
function exact(value: unknown, fields: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== [...fields].sort().join(",")) throw reject();
}
const date = (at: number) => new Date(at + 8 * 3600000).toISOString().slice(0, 19).replace("T", " ");
function text(value: unknown, max: number): asserts value is string {
  if (typeof value !== "string" || !value || value.trim() !== value || Buffer.byteLength(value) > max || Array.from(value).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) || Buffer.from(value).toString() !== value) throw reject();
}
export function captureSigningPolicy(input: AlipaySigningPolicy): AlipaySigningPolicy {
  const hasException = Object.hasOwn(input, "singleRefund");
  exact(input, ["appId", "sellerId", "notifyUrl", "maxAmountMinor", "allowRefunds", ...(hasException ? ["singleRefund"] : [])]);
  if (typeof input.appId !== "string" || typeof input.sellerId !== "string" || !/^[0-9]{16,32}$/u.test(input.appId) || !/^2088[0-9]{12}$/u.test(input.sellerId) ||
    !Number.isSafeInteger(input.maxAmountMinor) || input.maxAmountMinor < 1 || input.maxAmountMinor > 200000 || typeof input.allowRefunds !== "boolean") throw reject();
  const url = new URL(input.notifyUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search || url.href !== input.notifyUrl || input.notifyUrl.length > 255) throw reject();
  if (hasException) {
    const permit = input.singleRefund;
    exact(permit, ["outTradeNo", "amountMinor"]);
    if (input.allowRefunds || typeof permit.outTradeNo !== "string" || !/^[a-f0-9]{32}$/u.test(permit.outTradeNo) ||
        !Number.isSafeInteger(permit.amountMinor) || permit.amountMinor < 1 || permit.amountMinor > input.maxAmountMinor) throw reject();
    return Object.freeze({ ...input, singleRefund: Object.freeze({ ...permit }) });
  }
  return Object.freeze({ ...input });
}

/** Independent admission at the key boundary. The caller cannot select a merchant, algorithm, URL or arbitrary method. */
export function validateAlipaySigningFields(input: unknown, policy: AlipaySigningPolicy, at = Date.now()): AlipaySigningFields {
  if (!Number.isSafeInteger(at) || at < 0) throw reject();
  const method = input && typeof input === "object" && "method" in input ? input.method : undefined;
  const app = method === "alipay.trade.app.pay", query = method === "alipay.trade.query", refundQuery = method === "alipay.trade.fastpay.refund.query";
  const refund = method === "alipay.trade.refund";
  if (!app && !query && !refundQuery && !(refund && (policy.allowRefunds || policy.singleRefund))) throw reject();
  exact(input, ["app_id", "method", "charset", "sign_type", "timestamp", "version", "biz_content", app ? "notify_url" : "format"]);
  if (Object.values(input).some(value => typeof value !== "string") || input.app_id !== policy.appId || input.charset !== "utf-8" || input.sign_type !== "RSA2" || input.version !== "1.0" ||
    (app ? input.notify_url !== policy.notifyUrl : input.format !== "JSON")) throw reject();
  const timestamp = input.timestamp as string, signedAt = Date.parse(timestamp.replace(" ", "T") + "+08:00");
  if (!Number.isFinite(signedAt) || date(signedAt) !== timestamp || Math.abs(at - signedAt) > 5000) throw reject();
  const fields = Object.freeze({ ...input }) as AlipaySigningFields;
  if (Buffer.byteLength(alipayCanonical(fields)) > 4096) throw reject();
  const raw = fields.biz_content!, biz: unknown = JSON.parse(raw);
  // Duplicate properties, alternative encodings and hidden business fields are not admitted.
  if (JSON.stringify(biz) !== raw) throw reject();
  if (app) exact(biz, ["out_trade_no", "total_amount", "subject", "product_code", "seller_id", "time_expire"]);
  else if (query) exact(biz, ["out_trade_no"]);
  else if (refundQuery) exact(biz, ["out_trade_no", "out_request_no"]);
  else exact(biz, ["out_trade_no", "out_request_no", "refund_amount", ...(biz && typeof biz === "object" && "refund_reason" in biz ? ["refund_reason"] : [])]);
  if (typeof biz.out_trade_no !== "string" || !/^[a-f0-9]{32}$/u.test(biz.out_trade_no)) throw reject();
  if (!app && !query && (typeof biz.out_request_no !== "string" || !/^[a-f0-9]{32}$/u.test(biz.out_request_no))) throw reject();
  if (app || (!query && !refundQuery)) {
    const money = app ? biz.total_amount : biz.refund_amount;
    if (typeof money !== "string" || !/^(?:0|[1-9][0-9]{0,6})\.[0-9]{2}$/u.test(money)) throw reject();
    const [whole, fraction] = money.split("."), minor = Number(whole) * 100 + Number(fraction);
    if (minor < 1 || minor > policy.maxAmountMinor) throw reject();
    if (refund && !policy.allowRefunds &&
        (policy.singleRefund?.outTradeNo !== biz.out_trade_no || policy.singleRefund?.amountMinor !== minor)) throw reject();
  }
  if (app) {
    text(biz.subject, 128);
    if (biz.seller_id !== policy.sellerId || biz.product_code !== "QUICK_MSECURITY_PAY" || typeof biz.time_expire !== "string") throw reject();
    const expires = Date.parse(biz.time_expire.replace(" ", "T") + ":00+08:00");
    if (!Number.isFinite(expires) || date(expires).slice(0, 16) !== biz.time_expire || expires - at < 50000 || expires - at > 86400000) throw reject();
  } else if (biz.refund_reason !== undefined) text(biz.refund_reason, 256);
  return fields;
}
