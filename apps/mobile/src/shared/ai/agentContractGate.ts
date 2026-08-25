import type { RuntimeReadinessAssessment } from "../api/runtimeReadinessTypes.ts";
import { resolveMobileAgentCategoryRelease } from "./agentContractDecoder.ts";
import type {
  MobileAgentCategoryRelease,
  MobileAgentIntegrationManifest,
} from "./agentContractTypes.ts";

export type MobileAgentTaskGateBlockerCode =
  | "AI_RUNTIME_NOT_READY"
  | "CONTRACT_PRE_INTEGRATION_ONLY"
  | "REAL_USER_TRAFFIC_DISABLED"
  | "PRODUCTION_UNAVAILABLE"
  | "TASK_CONTROLS_CONTRACT_ONLY"
  | "BILLING_CONTRACT_ONLY"
  | "CATEGORY_NOT_REGISTERED"
  | "CATEGORY_CONCEPT_TEST_ONLY"
  | "CATEGORY_CLOSED_BETA_ONLY";

export type MobileAgentTaskGateAssessment =
  | {
      readonly status: "ready";
      readonly release: Extract<MobileAgentCategoryRelease, { readonly level: "app_ready" }>;
    }
  | {
      readonly status: "blocked";
      readonly release: MobileAgentCategoryRelease;
      readonly blockers: readonly MobileAgentTaskGateBlockerCode[];
    };

export type AssessMobileAgentTaskGateOptions = {
  readonly manifest: MobileAgentIntegrationManifest;
  readonly runtimeReadiness: RuntimeReadinessAssessment;
  readonly categoryId: string;
};

export function assessMobileAgentTaskGate(
  options: AssessMobileAgentTaskGateOptions,
): MobileAgentTaskGateAssessment {
  const { manifest, runtimeReadiness } = options;
  const release = resolveMobileAgentCategoryRelease(manifest, options.categoryId);
  const blockers: MobileAgentTaskGateBlockerCode[] = [];

  if (runtimeReadiness.status !== "ready" || runtimeReadiness.scope !== "ai") {
    blockers.push("AI_RUNTIME_NOT_READY");
  }
  if (manifest.releaseScope === "pre_integration_only") blockers.push("CONTRACT_PRE_INTEGRATION_ONLY");
  if (!manifest.realUserTrafficAllowed) blockers.push("REAL_USER_TRAFFIC_DISABLED");
  if (!manifest.capabilities.productionAvailable) blockers.push("PRODUCTION_UNAVAILABLE");
  blockers.push("TASK_CONTROLS_CONTRACT_ONLY");
  blockers.push("BILLING_CONTRACT_ONLY");

  if (release.level === "unregistered") blockers.push("CATEGORY_NOT_REGISTERED");
  if (release.level === "concept_test") blockers.push("CATEGORY_CONCEPT_TEST_ONLY");
  if (release.level === "closed_beta") blockers.push("CATEGORY_CLOSED_BETA_ONLY");

  return blockers.length > 0 || release.level !== "app_ready"
    ? { status: "blocked", release, blockers }
    : { status: "ready", release };
}
