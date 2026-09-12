import { physicalPaymentAdapter } from "../../platform/payments/physicalPaymentAdapter.ts";
import type { PaymentConfirmationOptions } from "./paymentConfirmationController.ts";
import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import type { PhysicalPaymentAdapter } from "../../platform/payments/physicalPaymentAdapter.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";

export type PaymentRuntime = Pick<PaymentConfirmationOptions, "adapter" | "wechatpay" | "alipay"> & { readonly client?: MobileApiClient };

/** Composition boundary remains closed until native admission and candidate environment acceptance. */
export const paymentRuntime: PaymentRuntime = Object.freeze({ adapter: physicalPaymentAdapter });

export type AlipayPaymentRuntimeConfiguration = {
  readonly enabled: true;
  readonly apiBaseUrl: string;
  readonly alipay: { readonly appId: string; readonly sellerId: string; readonly notifyUrl: string };
} | { readonly enabled?: false };

/** Shared single-provider composition. The supplied adapter still owns native admission and
 * consent; assembly never reads an order or launches a wallet. The callback must belong to
 * this API deployment, including its gateway prefix. */
export function createAlipayPaymentRuntime(configuration?: AlipayPaymentRuntimeConfiguration,
  dependencies?: { readonly client: MobileApiClient; readonly adapter: PhysicalPaymentAdapter }): PaymentRuntime {
  if (configuration?.enabled !== true) return paymentRuntime;
  const fail = () => new MobileApiError({ kind: "configuration", code: "ALIPAY_PAYMENT_RUNTIME_INVALID", message: "支付宝支付配置不可用。" });
  const { alipay, apiBaseUrl } = configuration;
  if (!alipay || typeof apiBaseUrl !== "string" || typeof alipay.appId !== "string"
    || typeof alipay.sellerId !== "string" || typeof alipay.notifyUrl !== "string") throw fail();
  let api: URL;
  try { api = new URL(apiBaseUrl); } catch { throw fail(); }
  const normalizedBase = api.href.replace(/\/+$/u, "");
  if (api.protocol !== "https:" || api.username || api.password || api.search || api.hash
    || normalizedBase !== apiBaseUrl || api.pathname.includes("%")
    || !/^[0-9]{16,32}$/u.test(alipay.appId) || !/^2088[0-9]{12}$/u.test(alipay.sellerId)
    || alipay.notifyUrl !== `${normalizedBase}/api/payments/provider-events/alipay` || alipay.notifyUrl.length > 255
    || !dependencies || typeof dependencies.client?.request !== "function" || typeof dependencies.client.requestWithMetadata !== "function"
    || typeof dependencies.adapter?.availability !== "function" || typeof dependencies.adapter.launch !== "function") throw fail();
  return Object.freeze({ client: dependencies.client, adapter: dependencies.adapter,
    alipay: Object.freeze({ appId: alipay.appId, sellerId: alipay.sellerId, notifyUrl: alipay.notifyUrl, actionRoute: "alipay-candidate" as const }),
  });
}

export type PhysicalCommercePaymentRuntimeConfiguration = {
  readonly enabled: true;
  readonly wechatpay: { readonly appId: string; readonly merchantId: string };
  readonly alipay: { readonly appId: string; readonly sellerId: string; readonly notifyUrl: string };
} | { readonly enabled?: false };

/** No environment switch, native implementation or API URL override. Availability remains owned by
 * the explicitly supplied platform adapter; enabling the candidate does not grant SDK admission. */
export function createPhysicalCommercePaymentRuntime(configuration?: PhysicalCommercePaymentRuntimeConfiguration,
  dependencies?: { readonly client: MobileApiClient; readonly adapter: PhysicalPaymentAdapter }): PaymentRuntime {
  if (configuration?.enabled !== true) return paymentRuntime;
  const fail = () => new MobileApiError({ kind: "configuration", code: "PHYSICAL_PAYMENT_RUNTIME_INVALID", message: "候选支付配置不可用。" });
  const { wechatpay, alipay } = configuration;
  if (!wechatpay || !alipay || [wechatpay.appId, wechatpay.merchantId, alipay.appId, alipay.sellerId, alipay.notifyUrl].some(value => typeof value !== "string")) throw fail();
  let notify: URL; try { notify = new URL(alipay.notifyUrl); } catch { throw fail(); }
  if (!/^[A-Za-z0-9]{1,32}$/u.test(wechatpay.appId) || !/^[0-9]{1,32}$/u.test(wechatpay.merchantId)
    || !/^[0-9]{16,32}$/u.test(alipay.appId) || !/^2088[0-9]{12}$/u.test(alipay.sellerId)
    || notify.protocol !== "https:" || notify.href !== alipay.notifyUrl || notify.username || notify.password || notify.search || notify.hash
    || notify.pathname !== "/api/payments/provider-events/alipay" || alipay.notifyUrl.length > 255
    || !dependencies || typeof dependencies.client?.request !== "function" || typeof dependencies.client.requestWithMetadata !== "function"
    || typeof dependencies.adapter?.availability !== "function" || typeof dependencies.adapter.launch !== "function") throw fail();
  // Select fields explicitly: a caller cannot inject action URLs, secondary clients or mutable merchant scopes.
  return Object.freeze({ client: dependencies.client, adapter: dependencies.adapter,
    wechatpay: Object.freeze({ appId: wechatpay.appId, merchantId: wechatpay.merchantId }),
    alipay: Object.freeze({ appId: alipay.appId, sellerId: alipay.sellerId, notifyUrl: alipay.notifyUrl, actionRoute: "physical-commerce-candidate" as const }),
  });
}
