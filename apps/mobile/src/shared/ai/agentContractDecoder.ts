import { MobileApiError } from "../../platform/network/apiError.ts";
import {
  MOBILE_AGENT_CONTRACT_VERSION,
  MOBILE_AGENT_TASK_STATUSES,
  type MobileAgentCategoryCapabilities,
  type MobileAgentCategoryRelease,
  type MobileAgentClosedBetaCapability,
  type MobileAgentIntegrationManifest,
  type MobileAgentJsonSchema,
  type MobileAgentSchemaBundle,
  type MobileAgentTaskStatus,
} from "./agentContractTypes.ts";

type UnknownRecord = Record<string, unknown>;

const CATEGORY_ID = /^[a-z_]+\.[a-z_]+$/u;

function invalid(path: string): never {
  throw new MobileApiError({
    kind: "protocol",
    code: "INVALID_MOBILE_AGENT_CONTRACT_RESPONSE",
    message: "Agent 接入合同返回的数据格式无效。",
    details: { path },
  });
}

function record(value: unknown, path: string): UnknownRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as UnknownRecord
    : invalid(path);
}

function array(value: unknown, path: string): readonly unknown[] {
  return Array.isArray(value) ? value : invalid(path);
}

function text(value: unknown, path: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : invalid(path);
}

function literal<T extends string | boolean>(value: unknown, expected: T, path: string): T {
  return value === expected ? expected : invalid(path);
}

function positiveInteger(value: unknown, path: string, minimum = 1): number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum ? value : invalid(path);
}

function uniqueTextArray(value: unknown, path: string, minimumLength = 0): readonly string[] {
  const result = array(value, path).map((item, index) => text(item, `${path}[${index}]`));
  return result.length >= minimumLength && new Set(result).size === result.length ? result : invalid(path);
}

function categoryId(value: unknown, path: string): string {
  const result = text(value, path);
  return CATEGORY_ID.test(result) ? result : invalid(path);
}

function categoryIds(value: unknown, path: string): readonly string[] {
  const result = array(value, path).map((item, index) => categoryId(item, `${path}[${index}]`));
  return new Set(result).size === result.length ? result : invalid(path);
}

function decodeClosedBeta(value: unknown, path: string): MobileAgentClosedBetaCapability {
  const source = record(value, path);
  return {
    categoryId: categoryId(source.category_id, `${path}.category_id`),
    level: literal(source.level, "closed_beta", `${path}.level`),
    trialScope: literal(source.trial_scope, "visual_concept_only", `${path}.trial_scope`),
    exactFitOrEngineeringClaims: literal(
      source.exact_fit_or_engineering_claims,
      false,
      `${path}.exact_fit_or_engineering_claims`,
    ),
    supplierSampleRequired: typeof source.supplier_sample_required === "boolean"
      ? source.supplier_sample_required
      : invalid(`${path}.supplier_sample_required`),
    requiredGates: uniqueTextArray(source.required_gates, `${path}.required_gates`, 1),
  };
}

function assertReleasePartitions(capabilities: MobileAgentCategoryCapabilities): void {
  const closedBeta = capabilities.closedBeta.map(({ categoryId: id }) => id);
  const all = [
    ...closedBeta,
    ...capabilities.conceptTestCategoryIds,
    ...capabilities.appReadyCategoryIds,
  ];
  if (new Set(all).size !== all.length) invalid("manifest.capabilities.release_partitions");
}

function decodeCategoryCapabilities(value: unknown): MobileAgentCategoryCapabilities {
  const source = record(value, "manifest.capabilities");
  const reference = record(source.reference_understanding, "manifest.capabilities.reference_understanding");
  const capabilities: MobileAgentCategoryCapabilities = {
    manifestVersion: literal(
      source.manifest_version,
      MOBILE_AGENT_CONTRACT_VERSION,
      "manifest.capabilities.manifest_version",
    ),
    contractVersion: literal(
      source.contract_version,
      MOBILE_AGENT_CONTRACT_VERSION,
      "manifest.capabilities.contract_version",
    ),
    publicClaimThreshold: literal(
      source.public_claim_threshold,
      "app_ready",
      "manifest.capabilities.public_claim_threshold",
    ),
    productionAvailable: literal(
      source.production_available,
      false,
      "manifest.capabilities.production_available",
    ),
    closedBeta: array(source.closed_beta, "manifest.capabilities.closed_beta")
      .map((item, index) => decodeClosedBeta(item, `manifest.capabilities.closed_beta[${index}]`)),
    conceptTestCategoryIds: categoryIds(
      source.concept_test_category_ids,
      "manifest.capabilities.concept_test_category_ids",
    ),
    appReadyCategoryIds: categoryIds(
      source.app_ready_category_ids,
      "manifest.capabilities.app_ready_category_ids",
    ),
    referenceUnderstanding: {
      creativeAgentMode: literal(
        reference.creative_agent_mode,
        "presence_signal_only",
        "manifest.capabilities.reference_understanding.creative_agent_mode",
      ),
      imageAgentMode: literal(
        reference.image_agent_mode,
        "provider_render_passthrough",
        "manifest.capabilities.reference_understanding.image_agent_mode",
      ),
      verifiedSemanticVisionAvailable: literal(
        reference.verified_semantic_vision_available,
        false,
        "manifest.capabilities.reference_understanding.verified_semantic_vision_available",
      ),
      manualSemanticInjectionIsAutomatic: literal(
        reference.manual_semantic_injection_is_automatic,
        false,
        "manifest.capabilities.reference_understanding.manual_semantic_injection_is_automatic",
      ),
      limitations: uniqueTextArray(
        reference.limitations,
        "manifest.capabilities.reference_understanding.limitations",
        1,
      ),
    },
  };
  assertReleasePartitions(capabilities);
  return capabilities;
}

function decodeTaskStatuses(value: unknown): readonly MobileAgentTaskStatus[] {
  const statuses = uniqueTextArray(value, "manifest.task_statuses");
  if (
    statuses.length !== MOBILE_AGENT_TASK_STATUSES.length
    || statuses.some((status, index) => status !== MOBILE_AGENT_TASK_STATUSES[index])
  ) {
    return invalid("manifest.task_statuses");
  }
  return MOBILE_AGENT_TASK_STATUSES;
}

function decodeStatusMapping(value: unknown): Readonly<Record<string, MobileAgentTaskStatus>> {
  const source = record(value, "manifest.internal_status_mapping");
  const expected = {
    queued: "queued",
    running: "running",
    completed: "succeeded",
    failed: "failed",
    cancel_requested: "cancelling",
    cancelled: "cancelled",
  } as const;
  for (const [internal, mobile] of Object.entries(expected)) {
    literal(source[internal], mobile, `manifest.internal_status_mapping.${internal}`);
  }
  return expected;
}

export function decodeMobileAgentIntegrationManifest(value: unknown): MobileAgentIntegrationManifest {
  const source = record(value, "manifest");
  const controls = record(source.task_controls, "manifest.task_controls");
  const cancel = record(controls.cancel, "manifest.task_controls.cancel");
  const resume = record(controls.resume, "manifest.task_controls.resume");
  const idempotency = record(source.idempotency, "manifest.idempotency");
  const billing = record(source.billing, "manifest.billing");
  const assetPolicy = record(source.asset_policy, "manifest.asset_policy");
  const orchestration = record(source.orchestration, "manifest.orchestration");

  return {
    contractVersion: literal(source.contract_version, MOBILE_AGENT_CONTRACT_VERSION, "manifest.contract_version"),
    releaseScope: literal(source.release_scope, "pre_integration_only", "manifest.release_scope"),
    realUserTrafficAllowed: literal(
      source.real_user_traffic_allowed,
      false,
      "manifest.real_user_traffic_allowed",
    ),
    taskStatuses: decodeTaskStatuses(source.task_statuses),
    internalStatusMapping: decodeStatusMapping(source.internal_status_mapping),
    taskControls: {
      cancel: {
        availability: literal(cancel.availability, "contract_only", "manifest.task_controls.cancel.availability"),
        semantics: literal(cancel.semantics, "cooperative_checkpoint", "manifest.task_controls.cancel.semantics"),
      },
      resume: {
        availability: literal(resume.availability, "contract_only", "manifest.task_controls.resume.availability"),
        semantics: literal(
          resume.semantics,
          "create_new_task_from_last_safe_checkpoint",
          "manifest.task_controls.resume.semantics",
        ),
        sourceTaskIsImmutable: literal(
          resume.source_task_is_immutable,
          true,
          "manifest.task_controls.resume.source_task_is_immutable",
        ),
        newTaskIdRequired: literal(
          resume.new_task_id_required,
          true,
          "manifest.task_controls.resume.new_task_id_required",
        ),
      },
    },
    idempotency: {
      required: literal(idempotency.required, true, "manifest.idempotency.required"),
      scope: literal(
        idempotency.scope,
        "authenticated_user+operation+idempotency_key",
        "manifest.idempotency.scope",
      ),
      sameKeySameBody: literal(
        idempotency.same_key_same_body,
        "return_original_task",
        "manifest.idempotency.same_key_same_body",
      ),
      sameKeyDifferentBody: literal(
        idempotency.same_key_different_body,
        "IDEMPOTENCY_CONFLICT",
        "manifest.idempotency.same_key_different_body",
      ),
      minimumRetentionHours: positiveInteger(
        idempotency.minimum_retention_hours,
        "manifest.idempotency.minimum_retention_hours",
        24,
      ),
      mustNotDoubleCharge: literal(
        idempotency.must_not_double_charge,
        true,
        "manifest.idempotency.must_not_double_charge",
      ),
    },
    billing: {
      availability: literal(billing.availability, "contract_only", "manifest.billing.availability"),
      authoritativeOwner: literal(
        billing.authoritative_owner,
        "app_account_service",
        "manifest.billing.authoritative_owner",
      ),
      currency: literal(billing.currency, "IDO_CREDIT", "manifest.billing.currency"),
      engineMustNotSelfCharge: literal(
        billing.engine_must_not_self_charge,
        true,
        "manifest.billing.engine_must_not_self_charge",
      ),
    },
    assetPolicy: {
      resultReferenceScheme: literal(
        assetPolicy.result_reference_scheme,
        "https_only",
        "manifest.asset_policy.result_reference_scheme",
      ),
      inlineDataAllowed: literal(
        assetPolicy.inline_data_allowed,
        false,
        "manifest.asset_policy.inline_data_allowed",
      ),
      clientMustRefreshExpiredReference: literal(
        assetPolicy.client_must_refresh_expired_reference,
        true,
        "manifest.asset_policy.client_must_refresh_expired_reference",
      ),
    },
    errorCodes: uniqueTextArray(source.error_codes, "manifest.error_codes", 1),
    orchestration: {
      creativeToDisplay: uniqueTextArray(
        orchestration.creative_to_display,
        "manifest.orchestration.creative_to_display",
        1,
      ),
      displayRequiresConfirmedDesign: literal(
        orchestration.display_requires_confirmed_design,
        true,
        "manifest.orchestration.display_requires_confirmed_design",
      ),
      displayRequiresIdentityFingerprint: literal(
        orchestration.display_requires_identity_fingerprint,
        true,
        "manifest.orchestration.display_requires_identity_fingerprint",
      ),
      promptOnlyDisplayForbidden: literal(
        orchestration.prompt_only_display_forbidden,
        true,
        "manifest.orchestration.prompt_only_display_forbidden",
      ),
    },
    capabilities: decodeCategoryCapabilities(source.capabilities),
  };
}

function decodeJsonSchema(value: unknown, expectedTitle: string, path: string): MobileAgentJsonSchema {
  const schema = record(value, path);
  literal(schema.title, expectedTitle, `${path}.title`);
  return schema as MobileAgentJsonSchema;
}

export function decodeMobileAgentSchemaBundle(value: unknown): MobileAgentSchemaBundle {
  const source = record(value, "schemas");
  return {
    contractVersion: literal(source.contract_version, MOBILE_AGENT_CONTRACT_VERSION, "schemas.contract_version"),
    createTaskRequest: decodeJsonSchema(
      source.create_task_request,
      "MobileCreateTaskRequest",
      "schemas.create_task_request",
    ),
    confirmDesignRequest: decodeJsonSchema(
      source.confirm_design_request,
      "MobileConfirmDesignRequest",
      "schemas.confirm_design_request",
    ),
    cancelTaskRequest: decodeJsonSchema(
      source.cancel_task_request,
      "MobileCancelTaskRequest",
      "schemas.cancel_task_request",
    ),
    resumeTaskRequest: decodeJsonSchema(
      source.resume_task_request,
      "MobileResumeTaskRequest",
      "schemas.resume_task_request",
    ),
    taskSnapshot: decodeJsonSchema(
      source.task_snapshot,
      "MobileTaskSnapshot",
      "schemas.task_snapshot",
    ),
    confirmedDesignRecordInternal: decodeJsonSchema(
      source.confirmed_design_record_internal,
      "ConfirmedDesignRecord",
      "schemas.confirmed_design_record_internal",
    ),
  };
}

export function resolveMobileAgentCategoryRelease(
  manifest: MobileAgentIntegrationManifest,
  categoryIdInput: string,
): MobileAgentCategoryRelease {
  const normalized = categoryIdInput.trim();
  const closedBeta = manifest.capabilities.closedBeta.find(({ categoryId: id }) => id === normalized);
  if (closedBeta) return closedBeta;
  if (manifest.capabilities.conceptTestCategoryIds.includes(normalized)) {
    return { categoryId: normalized, level: "concept_test" };
  }
  if (manifest.capabilities.appReadyCategoryIds.includes(normalized)) {
    return { categoryId: normalized, level: "app_ready" };
  }
  return { categoryId: normalized, level: "unregistered" };
}

export function canClaimMobileAgentProductionReady(
  manifest: MobileAgentIntegrationManifest,
  categoryIdInput: string,
): boolean {
  return manifest.realUserTrafficAllowed
    && manifest.capabilities.productionAvailable
    && resolveMobileAgentCategoryRelease(manifest, categoryIdInput).level === "app_ready";
}
