import { candidate, candidateRuntimeAllowed } from "../../../config/alipay-main-candidate.cjs";
import { candidate as androidCandidate, androidCandidateRuntimeAllowed } from "../../../config/alipay-android-candidate.cjs";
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
/** Each platform has its own exact candidate (iOS ADR-0010, Android ADR-0011); neither admits the other. */
export function isMainAlipayCandidateAvailable(options: Pick<MainAlipayRuntimeOptions, "module" | "platform" | "apiBaseUrl" | "now">) {
  if (!options.module || typeof options.module.configuration !== "function") return false;
  const now = (options.now ?? Date.now)();
  return options.platform === "android"
    ? androidCandidateRuntimeAllowed(options.module.configuration(), options.platform, options.apiBaseUrl, now)
    : candidateRuntimeAllowed(options.module.configuration(), options.platform, options.apiBaseUrl, now);
}
export function createMainAlipayRuntime(options: MainAlipayRuntimeOptions) {
  const binding = options.binding;
  if (!binding || !isMainAlipayCandidateAvailable(options)) return paymentRuntime;
  const adapter = createAlipayCandidateAdapter({ module: options.module, sessionBinding: binding,
    currentSessionBinding: options.currentSessionBinding, privacyAccepted: options.privacyAccepted,
    candidateAllowed: () => isMainAlipayCandidateAvailable(options), now: options.now });
  const selected = options.platform === "android" ? androidCandidate : candidate;
  return createAlipayPaymentRuntime({ enabled: true, apiBaseUrl: selected.apiBaseUrl, alipay: selected.alipay }, { client: options.client, adapter });
}
