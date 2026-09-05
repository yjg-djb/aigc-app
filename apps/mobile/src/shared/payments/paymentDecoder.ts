import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PaymentAttempt, PaymentAuthority, PaymentAuthorityRead, PaymentOrderAuthority } from "./paymentTypes.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const PROVIDER = /^[a-z0-9][a-z0-9_-]{0,39}$/u;

function invalid(path: string): never {
  throw new MobileApiError({ kind: "protocol", code: "INVALID_PAYMENT_API_RESPONSE", message: "支付服务返回的数据无法验证，请重新读取订单。", details: { path } });
}
function record(value: unknown, path: string): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Readonly<Record<string, unknown>> : invalid(path);
}
function text(value: unknown, path: string, maximum = 200): string {
  return typeof value === "string" && value.length > 0 && value.length <= maximum && value === value.trim()
    && ![...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ? value : invalid(path);
}
function nullableText(value: unknown, path: string, maximum = 200): string | null {
  return value === null ? null : text(value, path, maximum);
}
function uuid(value: unknown, path: string): string {
  const result = text(value, path);
  return UUID.test(result) ? result.toLowerCase() : invalid(path);
}
function provider(value: unknown, path: string): string {
  const result = text(value, path);
  return PROVIDER.test(result) ? result : invalid(path);
}
function currency(value: unknown, path: string): string {
  const result = text(value, path);
  return /^[A-Z]{3}$/u.test(result) ? result : invalid(path);
}
function minor(value: unknown, path: string): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid(path);
}
function date(value: unknown, path: string): string {
  const result = text(value, path);
  const parsed = Date.parse(result);
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/u.test(result) && Number.isFinite(parsed)
    && new Date(parsed).toISOString().slice(0, 19) === result.slice(0, 19) ? result : invalid(path);
}
function nullableDate(value: unknown, path: string): string | null {
  return value === null ? null : date(value, path);
}
function boolean(value: unknown, path: string): boolean {
  return typeof value === "boolean" ? value : invalid(path);
}
function choice<T extends string>(value: unknown, values: readonly T[], path: string): T {
  return typeof value === "string" && values.includes(value as T) ? value as T : invalid(path);
}

export function decodePaymentAttempt(value: unknown, path = "paymentAttempt"): PaymentAttempt {
  const source = record(value, path);
  const result: PaymentAttempt = {
    id: uuid(source.id, `${path}.id`), orderId: uuid(source.orderId, `${path}.orderId`),
    provider: provider(source.provider, `${path}.provider`), providerPaymentId: nullableText(source.providerPaymentId, `${path}.providerPaymentId`, 240),
    amountMinor: minor(source.amountMinor, `${path}.amountMinor`), currency: currency(source.currency, `${path}.currency`),
    status: choice(source.status, ["pending", "succeeded", "failed", "partially_refunded", "refunded"], `${path}.status`),
    providerExpiresAt: nullableDate(source.providerExpiresAt, `${path}.providerExpiresAt`),
    failureCode: nullableText(source.failureCode, `${path}.failureCode`),
    createdAt: date(source.createdAt, `${path}.createdAt`), updatedAt: date(source.updatedAt, `${path}.updatedAt`),
  };
  if (Date.parse(result.updatedAt) < Date.parse(result.createdAt)) return invalid(`${path}.updatedAt`);
  return result;
}

function decodeOrder(value: unknown): PaymentOrderAuthority {
  const source = record(value, "payment.order");
  return {
    id: uuid(source.id, "payment.order.id"), orderNo: text(source.orderNo, "payment.order.orderNo"),
    status: choice(source.status, ["pending_payment", "paid", "processing", "shipped", "completed", "cancelled", "refunded"], "payment.order.status"),
    paymentStatus: choice(source.paymentStatus, ["unpaid", "paid", "refunding", "refunded", "failed"], "payment.order.paymentStatus"),
    totalMinor: minor(source.totalMinor, "payment.order.totalMinor"), currency: currency(source.currency, "payment.order.currency"),
    paymentDueAt: nullableDate(source.paymentDueAt, "payment.order.paymentDueAt"), paymentAnomaly: nullableText(source.paymentAnomaly, "payment.order.paymentAnomaly"),
  };
}

export function decodePaymentAuthority(value: unknown): PaymentAuthority {
  const source = record(value, "payment");
  const order = decodeOrder(source.order);
  if (!Array.isArray(source.attempts) || source.attempts.length > 20) return invalid("payment.attempts");
  const attempts = source.attempts.map((item, index) => decodePaymentAttempt(item, `payment.attempts[${index}]`));
  const hasMoreAttempts = boolean(source.hasMoreAttempts, "payment.hasMoreAttempts");
  if (new Set(attempts.map(item => item.id)).size !== attempts.length || (hasMoreAttempts && attempts.length !== 20)) return invalid("payment.attempts");
  for (const attempt of attempts) {
    if (attempt.orderId !== order.id || attempt.amountMinor !== order.totalMinor || attempt.currency !== order.currency) return invalid("payment.attempts.orderBinding");
  }
  return { order, attempts, hasMoreAttempts };
}

export function decodePaymentAuthorityRead(value: unknown): PaymentAuthorityRead {
  const authority = decodePaymentAuthority(value);
  const gateway = record(record(value, "payment").gateway, "payment.gateway");
  if (!Array.isArray(gateway.providers) || gateway.providers.length > 32) return invalid("payment.gateway.providers");
  const providers = gateway.providers.map((item, index) => provider(item, `payment.gateway.providers[${index}]`));
  if (new Set(providers).size !== providers.length) return invalid("payment.gateway.providers");
  return { ...authority, gateway: { configured: boolean(gateway.configured, "payment.gateway.configured"), providers } };
}
