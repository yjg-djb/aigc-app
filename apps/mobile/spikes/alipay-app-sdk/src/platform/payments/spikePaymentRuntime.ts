import type { MobileApiClient } from "../../../../../src/platform/network/apiClient.ts";
import type { PaymentRuntime } from "../../../../../src/shared/payments/paymentRuntime.ts";
import { physicalPaymentAdapter } from "../../../../../src/platform/payments/physicalPaymentAdapter.ts";
import type { AlipaySpikeConfiguration } from "../../../configuration.cjs";
import { createAlipaySpikeAdapter } from "./createAlipaySpikeAdapter.ts";
import { alipayNativeBridge } from "./nativeBridge.ts";

export const alipayNativeIncluded = alipayNativeBridge !== null;
export function createSpikePaymentRuntime(scope: AlipaySpikeConfiguration, client: MobileApiClient, binding: string | null,
  currentSessionBinding: () => string | null, privacyAccepted: () => boolean): PaymentRuntime {
  const merchant = scope.alipay;
  if (!binding || !merchant || !scope.oidcRegistrationVerified || !merchant.testPaymentAuthorized) return { client, adapter: physicalPaymentAdapter };
  return { client, adapter: createAlipaySpikeAdapter({ module: alipayNativeBridge, sessionBinding: binding, currentSessionBinding, privacyAccepted }),
    // The provider-specific route is supported by both the single-Alipay and combined candidate.
    alipay: { appId: merchant.appId, sellerId: merchant.sellerId, notifyUrl: merchant.notifyUrl, actionRoute: "alipay-candidate" } };
}
