import { candidate, productionCandidate, candidateRuntimeAllowed } from "../../../config/alipay-main-candidate.cjs";
import { candidate as androidCandidate, productionCandidate as androidProductionCandidate, androidCandidateRuntimeAllowed } from "../../../config/alipay-android-candidate.cjs";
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
/** Each platform has its own exact candidate (iOS and Android, ADR-0013); neither admits the other. */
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
  const selected = options.platform === "android"
    ? (options.apiBaseUrl === androidProductionCandidate.apiBaseUrl ? androidProductionCandidate : androidCandidate)
    : (options.apiBaseUrl === productionCandidate.apiBaseUrl ? productionCandidate : candidate);
  return createAlipayPaymentRuntime({ enabled: true, apiBaseUrl: selected.apiBaseUrl, alipay: selected.alipay }, { client: options.client, adapter });
}
