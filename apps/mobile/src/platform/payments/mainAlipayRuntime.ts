import { candidate, candidateRuntimeAllowed } from "../../../config/alipay-main-candidate.cjs";
import type { MobileApiClient } from "../network/apiClient.ts";
import { createAlipayCandidateAdapter, type AlipayNativeBridge } from "./createAlipayCandidateAdapter.ts";
import { createAlipayPaymentRuntime, paymentRuntime } from "../../shared/payments/paymentRuntime.ts";

export type MainAlipayRuntimeOptions = {
  readonly module: (AlipayNativeBridge & { configuration(): unknown }) | null;
  readonly platform: string;
  readonly apiBaseUrl: string | null;
  readonly binding: string | null;
  readonly currentSessionBinding: () => string | null;
  readonly privacyAccepted: () => boolean;
  readonly client: MobileApiClient;
  readonly now?: () => number;
};
export function isMainAlipayCandidateAvailable(options: Pick<MainAlipayRuntimeOptions, "module" | "platform" | "apiBaseUrl" | "now">) {
  if (!options.module || typeof options.module.configuration !== "function") return false;
  return candidateRuntimeAllowed(options.module.configuration(), options.platform, options.apiBaseUrl, (options.now ?? Date.now)());
}
export function createMainAlipayRuntime(options: MainAlipayRuntimeOptions) {
  const binding = options.binding;
  if (!binding || !isMainAlipayCandidateAvailable(options)) return paymentRuntime;
  const adapter = createAlipayCandidateAdapter({ module: options.module, sessionBinding: binding,
    currentSessionBinding: options.currentSessionBinding, privacyAccepted: options.privacyAccepted,
    candidateAllowed: () => isMainAlipayCandidateAvailable(options), now: options.now });
  return createAlipayPaymentRuntime({ enabled: true, apiBaseUrl: candidate.apiBaseUrl, alipay: candidate.alipay }, { client: options.client, adapter });
}
