export const MOBILE_AGENT_CONTRACT_VERSION = "1.0.0" as const;

export const MOBILE_AGENT_TASK_STATUSES = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelling",
  "cancelled",
] as const;

export type MobileAgentTaskStatus = typeof MOBILE_AGENT_TASK_STATUSES[number];
export type MobileAgentCapabilityLevel = "concept_test" | "closed_beta" | "app_ready";
export type MobileAgentFeatureAvailability = "active" | "contract_only" | "unavailable";

export type MobileAgentClosedBetaCapability = {
  readonly categoryId: string;
  readonly level: "closed_beta";
  readonly trialScope: "visual_concept_only";
  readonly exactFitOrEngineeringClaims: false;
  readonly supplierSampleRequired: boolean;
  readonly requiredGates: readonly string[];
};

export type MobileAgentReferenceUnderstanding = {
  readonly creativeAgentMode: "presence_signal_only";
  readonly imageAgentMode: "provider_render_passthrough";
  readonly verifiedSemanticVisionAvailable: false;
  readonly manualSemanticInjectionIsAutomatic: false;
  readonly limitations: readonly string[];
};

export type MobileAgentCategoryCapabilities = {
  readonly manifestVersion: typeof MOBILE_AGENT_CONTRACT_VERSION;
  readonly contractVersion: typeof MOBILE_AGENT_CONTRACT_VERSION;
  readonly publicClaimThreshold: "app_ready";
  readonly productionAvailable: false;
  readonly closedBeta: readonly MobileAgentClosedBetaCapability[];
  readonly conceptTestCategoryIds: readonly string[];
  readonly appReadyCategoryIds: readonly string[];
  readonly referenceUnderstanding: MobileAgentReferenceUnderstanding;
};

export type MobileAgentIntegrationManifest = {
  readonly contractVersion: typeof MOBILE_AGENT_CONTRACT_VERSION;
  readonly releaseScope: "pre_integration_only";
  readonly realUserTrafficAllowed: false;
  readonly taskStatuses: readonly MobileAgentTaskStatus[];
  readonly internalStatusMapping: Readonly<Record<string, MobileAgentTaskStatus>>;
  readonly taskControls: {
    readonly cancel: {
      readonly availability: "contract_only";
      readonly semantics: "cooperative_checkpoint";
    };
    readonly resume: {
      readonly availability: "contract_only";
      readonly semantics: "create_new_task_from_last_safe_checkpoint";
      readonly sourceTaskIsImmutable: true;
      readonly newTaskIdRequired: true;
    };
  };
  readonly idempotency: {
    readonly required: true;
    readonly scope: "authenticated_user+operation+idempotency_key";
    readonly sameKeySameBody: "return_original_task";
    readonly sameKeyDifferentBody: "IDEMPOTENCY_CONFLICT";
    readonly minimumRetentionHours: number;
    readonly mustNotDoubleCharge: true;
  };
  readonly billing: {
    readonly availability: "contract_only";
    readonly authoritativeOwner: "app_account_service";
    readonly currency: "IDO_CREDIT";
    readonly engineMustNotSelfCharge: true;
  };
  readonly assetPolicy: {
    readonly resultReferenceScheme: "https_only";
    readonly inlineDataAllowed: false;
    readonly clientMustRefreshExpiredReference: true;
  };
  readonly errorCodes: readonly string[];
  readonly orchestration: {
    readonly creativeToDisplay: readonly string[];
    readonly displayRequiresConfirmedDesign: true;
    readonly displayRequiresIdentityFingerprint: true;
    readonly promptOnlyDisplayForbidden: true;
  };
  readonly capabilities: MobileAgentCategoryCapabilities;
};

export type MobileAgentJsonSchema = Readonly<Record<string, unknown>> & {
  readonly title: string;
};

export type MobileAgentSchemaBundle = {
  readonly contractVersion: typeof MOBILE_AGENT_CONTRACT_VERSION;
  readonly createTaskRequest: MobileAgentJsonSchema;
  readonly confirmDesignRequest: MobileAgentJsonSchema;
  readonly cancelTaskRequest: MobileAgentJsonSchema;
  readonly resumeTaskRequest: MobileAgentJsonSchema;
  readonly taskSnapshot: MobileAgentJsonSchema;
  readonly confirmedDesignRecordInternal: MobileAgentJsonSchema;
};

export type MobileAgentCategoryRelease =
  | MobileAgentClosedBetaCapability
  | { readonly categoryId: string; readonly level: "concept_test" }
  | { readonly categoryId: string; readonly level: "app_ready" }
  | { readonly categoryId: string; readonly level: "unregistered" };
