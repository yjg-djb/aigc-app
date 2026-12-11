import { MobileApiError } from "../../platform/network/apiError.ts";
import type {
  AiDesignSession,
  AiDisplayAngle,
  AiDisplaySession,
  AiGenerationBudget,
  AiGenerationJob,
  AiGenerationKind,
  AiGenerationStatus,
} from "./aiTypes.ts";

type UnknownRecord = Record<string, unknown>;

function invalid(path: string): never {
  throw new MobileApiError({
    kind: "protocol",
    code: "INVALID_AI_API_RESPONSE",
    message: "AI 服务返回的数据格式无效。",
    details: { path },
  });
}

function record(value: unknown, path: string): UnknownRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return invalid(path);
  return value as UnknownRecord;
}

function array(value: unknown, path: string): readonly unknown[] {
  return Array.isArray(value) ? value : invalid(path);
}

function text(value: unknown, path: string): string {
  return typeof value === "string" ? value : invalid(path);
}

function nonEmptyText(value: unknown, path: string): string {
  const result = text(value, path).trim();
  return result ? result : invalid(path);
}

function nullableText(value: unknown, path: string): string | null {
  return value === null || value === undefined ? null : text(value, path);
}

function booleanValue(value: unknown, path: string): boolean {
  return typeof value === "boolean" ? value : invalid(path);
}

function numberValue(value: unknown, path: string, minimum = 0): number {
  return typeof value === "number" && Number.isFinite(value) && value >= minimum ? value : invalid(path);
}

function integer(value: unknown, path: string, minimum = 0): number {
  const result = numberValue(value, path, minimum);
  return Number.isInteger(result) ? result : invalid(path);
}

function dateText(value: unknown, path: string): string {
  const result = nonEmptyText(value, path);
  return Number.isFinite(new Date(result).getTime()) ? result : invalid(path);
}

function nullableDateText(value: unknown, path: string): string | null {
  return value === null || value === undefined ? null : dateText(value, path);
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  return typeof value === "string" && allowed.includes(value as T) ? value as T : invalid(path);
}

function unknownRecord(value: unknown, path: string): Readonly<Record<string, unknown>> {
  return record(value, path);
}

function jobStatus(value: unknown, path: string): AiGenerationStatus {
  const status = enumValue(value, ["queued", "processing", "completed", "failed", "cancel_requested", "cancelled"], path);
  if (status === "processing") return "running";
  if (status === "completed") return "succeeded";
  if (status === "cancel_requested") return "cancelling";
  return status;
}

export function decodeAiGenerationJob(value: unknown, path = "generation"): AiGenerationJob {
  const source = record(value, path);
  const billing = record(source.billing, `${path}.billing`);
  const status = jobStatus(source.status, `${path}.status`);
  const imageUrl = nullableText(source.imageUrl, `${path}.imageUrl`);
  const errorMessage = nullableText(source.errorMessage, `${path}.errorMessage`);
  const retryable = booleanValue(source.retryable, `${path}.retryable`);
  const attemptCount = integer(source.attemptCount, `${path}.attemptCount`);
  const startedAt = nullableDateText(source.startedAt, `${path}.startedAt`);
  const cancelRequestedAt = nullableDateText(source.cancelRequestedAt, `${path}.cancelRequestedAt`);
  const completedAt = nullableDateText(source.completedAt, `${path}.completedAt`);
  const active=status==="queued"||status==="running"||status==="cancelling";
  const valid=attemptCount<=3&&(
    status==="queued"&&imageUrl===null&&errorMessage===null&&retryable&&!cancelRequestedAt&&!completedAt
    ||status==="running"&&imageUrl===null&&errorMessage===null&&retryable&&Boolean(startedAt)&&!cancelRequestedAt&&!completedAt
    ||status==="cancelling"&&imageUrl===null&&errorMessage===null&&retryable&&Boolean(startedAt)&&Boolean(cancelRequestedAt)&&!completedAt
    ||status==="succeeded"&&Boolean(imageUrl?.trim())&&errorMessage===null&&!retryable&&!cancelRequestedAt&&Boolean(completedAt)
    ||status==="failed"&&imageUrl===null&&Boolean(errorMessage?.trim())&&Boolean(completedAt)
    ||status==="cancelled"&&imageUrl===null&&errorMessage===null&&!retryable&&Boolean(cancelRequestedAt)&&Boolean(completedAt)
  );
  if(!valid||active&&completedAt)invalid(`${path}.authority`);
  return {
    id: nonEmptyText(source.generationId, `${path}.generationId`),
    status,
    mode: enumValue(source.mode, ["live", "demo"], `${path}.mode`),
    model: nonEmptyText(source.model, `${path}.model`),
    imageUrl,
    errorMessage,
    retryable,
    attemptCount,
    createdAt: dateText(source.createdAt, `${path}.createdAt`),
    updatedAt: dateText(source.updatedAt, `${path}.updatedAt`),
    startedAt,
    cancelRequestedAt,
    completedAt,
    billing: {
      estimatedCredits: integer(billing.estimatedCredits, `${path}.billing.estimatedCredits`),
      priceVersion: nonEmptyText(billing.priceVersion, `${path}.billing.priceVersion`),
      failurePolicy: enumValue(billing.failurePolicy, ["provider_invoked", "delivered"], `${path}.billing.failurePolicy`),
    },
  };
}

export function decodeAiGenerationBudget(value: unknown): AiGenerationBudget {
  const source = record(value, "budget");
  const allowance = source.experience === undefined ? null : record(source.experience, "budget.experience");
  const experience: AiGenerationBudget["experience"] = allowance ? {
    version: integer(allowance.version, "experience.version", 1), feature: enumValue(allowance.feature, ["creation", "display"], "experience.feature"),
    dailyLimit: integer(allowance.dailyLimit, "experience.dailyLimit"),
    dailyRemaining: integer(allowance.dailyRemaining, "experience.dailyRemaining"), bonusRemaining: integer(allowance.bonusRemaining, "experience.bonusRemaining"),
    resetsAt: dateText(allowance.resetsAt, "experience.resetsAt"), activeCount: integer(allowance.activeCount, "experience.activeCount"), activeLimit: integer(allowance.activeLimit, "experience.activeLimit"),
    blockedReason: allowance.blockedReason === null ? null : enumValue<"AI_ACTIVE_LIMIT_EXCEEDED" | "AI_EXPERIENCE_RATE_LIMIT">(allowance.blockedReason, ["AI_ACTIVE_LIMIT_EXCEEDED", "AI_EXPERIENCE_RATE_LIMIT"], "experience.blockedReason"),
    retryAt: allowance.retryAt === null ? null : dateText(allowance.retryAt, "experience.retryAt"),
  } : undefined;
  const budget: AiGenerationBudget = {
    ...(experience ? {experience} : {}),
    availableCredits: integer(source.availableCredits, "budget.availableCredits"),
    reservedCredits: integer(source.reservedCredits, "budget.reservedCredits"),
    lifetimeChargedCredits: integer(source.lifetimeChargedCredits, "budget.lifetimeChargedCredits"),
    planKey: nonEmptyText(source.planKey, "budget.planKey"),
    cycleEndsAt: dateText(source.cycleEndsAt, "budget.cycleEndsAt"),
    dailyUsed: integer(source.dailyUsed, "budget.dailyUsed"),
    dailyLimit: integer(source.dailyLimit, "budget.dailyLimit"),
    activeCount: integer(source.activeCount, "budget.activeCount"),
    activeLimit: integer(source.activeLimit, "budget.activeLimit"),
    queueDepth: integer(source.queueDepth, "budget.queueDepth"),
    generationKind: enumValue<AiGenerationKind>(source.generationKind, ["product", "scene"], "budget.generationKind"),
    estimatedCredits: integer(source.estimatedCredits, "budget.estimatedCredits", 1),
    priceVersion: nonEmptyText(source.priceVersion, "budget.priceVersion"),
    failurePolicy: enumValue(source.failurePolicy, ["provider_invoked", "delivered"], "budget.failurePolicy"),
    provider: nonEmptyText(source.provider, "budget.provider"),
    model: nonEmptyText(source.model, "budget.model"),
    canGenerate: booleanValue(source.canGenerate, "budget.canGenerate"),
    blockedReason: source.blockedReason === null
      ? null
      : enumValue<NonNullable<AiGenerationBudget["blockedReason"]>>(
          source.blockedReason,
          [
            "AI_CREDITS_INSUFFICIENT",
            "AI_DAILY_QUOTA_EXCEEDED",
            "AI_ACTIVE_LIMIT_EXCEEDED",
            "AI_EXPERIENCE_LIMIT",
            "AI_EXPERIENCE_RATE_LIMIT",
            "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED",
            "AI_DAILY_IDENTITY_QUOTA_EXCEEDED",
            "AI_REAL_NAME_REQUIRED_FOR_QUOTA",
          ],
          "budget.blockedReason",
        ),
    refreshedAt: dateText(source.refreshedAt, "budget.refreshedAt"),
  };
  if (experience && (experience.dailyRemaining > experience.dailyLimit || experience.feature !== (budget.generationKind === "product" ? "creation" : "display")
    || (experience.activeCount >= experience.activeLimit) !== (experience.blockedReason === "AI_ACTIVE_LIMIT_EXCEEDED")
    || (experience.blockedReason === "AI_EXPERIENCE_RATE_LIMIT" && experience.retryAt === null)
    || Date.parse(experience.resetsAt) <= Date.parse(budget.refreshedAt))) invalid("budget.experience.authority");
  const rawIdentityQuota = source.identityQuota && typeof source.identityQuota === "object" && !Array.isArray(source.identityQuota)
    ? source.identityQuota as Record<string, unknown>
    : null;
  const requiresRealNameForQuota = rawIdentityQuota?.requiresRealNameForQuota === true;
  const hasDailyIdentityField = rawIdentityQuota !== null && typeof rawIdentityQuota.dailyRemaining === "number";
  const dailyIdentityExhausted = hasDailyIdentityField && Number(rawIdentityQuota.dailyRemaining) <= 0;
  const legacyMonthlyExhausted = !hasDailyIdentityField
    && rawIdentityQuota !== null
    && typeof rawIdentityQuota.monthlyRemaining === "number"
    && rawIdentityQuota.monthlyRemaining <= 0;
  const identityBlockedCode: NonNullable<AiGenerationBudget["blockedReason"]> | null = requiresRealNameForQuota
    ? "AI_REAL_NAME_REQUIRED_FOR_QUOTA"
    : dailyIdentityExhausted
      ? "AI_DAILY_IDENTITY_QUOTA_EXCEEDED"
      : legacyMonthlyExhausted
        ? "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED"
        : null;
  const hasPaidCredits = budget.availableCredits >= budget.estimatedCredits && Date.parse(budget.cycleEndsAt) > Date.parse(budget.refreshedAt);
  const expectedBlockedReason = experience
    ? experience.blockedReason ?? (experience.dailyRemaining + experience.bonusRemaining > 0 || hasPaidCredits
      ? null
      : identityBlockedCode ?? "AI_EXPERIENCE_LIMIT")
    : budget.availableCredits < budget.estimatedCredits
      ? "AI_CREDITS_INSUFFICIENT"
      : budget.dailyUsed >= budget.dailyLimit
        ? "AI_DAILY_QUOTA_EXCEEDED"
        : budget.activeCount >= budget.activeLimit
          ? "AI_ACTIVE_LIMIT_EXCEEDED"
          : identityBlockedCode && budget.planKey !== "paid"
            ? identityBlockedCode
            : null;
  if (budget.blockedReason !== expectedBlockedReason || budget.canGenerate !== (expectedBlockedReason === null) || !experience && new Date(budget.cycleEndsAt).getTime() <= new Date(budget.refreshedAt).getTime()) {
    invalid("budget.authority");
  }
  return budget;
}

export function decodeAiDesignSession(value: unknown): AiDesignSession {
  const source = record(value, "designSession");
  const finalDesign = unknownRecord(source.finalDesign, "designSession.finalDesign");
  const generationJob = source.generationJob === null || source.generationJob === undefined
    ? null
    : decodeAiGenerationJob(source.generationJob, "designSession.generationJob");
  const generationReferenceValues = ["activeGenerationId", "failedGenerationId", "appliedGenerationId", "cancelledGenerationId", "generationId"]
    .map((key) => finalDesign[key]);
  if (generationReferenceValues.some((item) => item !== null && item !== undefined && (typeof item !== "string" || !item.trim()))) invalid("designSession.authority");
  const generationReferences = generationReferenceValues.filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
  if (generationJob ? generationReferences.length === 0 || generationReferences.some((id) => id !== generationJob.id) : generationReferences.length > 0) {
    invalid("designSession.authority");
  }
  return {
    id: nonEmptyText(source.sessionId, "designSession.sessionId"),
    stage: nonEmptyText(source.currentStage, "designSession.currentStage"),
    status: enumValue(source.status, ["active", "completed", "failed", "abandoned"], "designSession.status"),
    template: unknownRecord(source.template, "designSession.template"),
    manufacturingProfile: unknownRecord(source.manufacturingProfile, "designSession.manufacturingProfile"),
    intent: unknownRecord(source.intent, "designSession.intent"),
    strategies: array(source.strategies, "designSession.strategies")
      .map((item, index) => unknownRecord(item, `designSession.strategies[${index}]`)),
    finalDesign,
    version: integer(source.version, "designSession.version", 1),
    generationJob,
    createdAt: dateText(source.createdAt, "designSession.createdAt"),
    updatedAt: dateText(source.updatedAt, "designSession.updatedAt"),
  };
}

function generationIdMap(value: unknown, path: string): Partial<Readonly<Record<AiDisplayAngle, string>>> {
  const source = record(value, path);
  if (Object.keys(source).some((key) => !["front", "side", "back"].includes(key))) invalid(path);
  const result: Partial<Record<AiDisplayAngle, string>> = {};
  for (const angle of ["front", "side", "back"] as const) {
    if (source[angle] !== undefined) result[angle] = nonEmptyText(source[angle], `${path}.${angle}`);
  }
  return result;
}

function angleMap(value: unknown, path: string): Partial<Readonly<Record<AiDisplayAngle, AiGenerationJob | null>>> {
  const source = record(value, path);
  if (Object.keys(source).some((key) => !["front", "side", "back"].includes(key))) invalid(path);
  const result: Partial<Record<AiDisplayAngle, AiGenerationJob | null>> = {};
  for (const angle of ["front", "side", "back"] as const) {
    if (source[angle] !== undefined) {
      result[angle] = source[angle] === null ? null : decodeAiGenerationJob(source[angle], `${path}.${angle}`);
    }
  }
  return result;
}

export function decodeAiDisplaySession(value: unknown): AiDisplaySession {
  const source = record(value, "displaySession");
  const generationIds = generationIdMap(source.generationIds, "displaySession.generationIds");
  const angles = angleMap(source.angles, "displaySession.angles");
  const ids = Object.values(generationIds);
  if (new Set(ids).size !== ids.length || (["front", "side", "back"] as const).some((angle) => {
    const generationId = generationIds[angle], job = angles[angle];
    return generationId ? !job || job.id !== generationId : job !== null && job !== undefined;
  })) invalid("displaySession.authority");
  return {
    id: nonEmptyText(source.sessionId, "displaySession.sessionId"),
    workKey: nonEmptyText(source.workKey, "displaySession.workKey"),
    title: nonEmptyText(source.title, "displaySession.title"),
    productType: nonEmptyText(source.productType, "displaySession.productType"),
    subjectKind: enumValue(source.subjectKind, ["person", "vehicle", "device", "sport", "scene"], "displaySession.subjectKind"),
    scenePreset: nonEmptyText(source.scenePreset, "displaySession.scenePreset"),
    status: enumValue(source.status, ["active", "completed", "partial", "failed", "cancelled"], "displaySession.status"),
    generationIds,
    angles,
    generationInput: unknownRecord(source.generationInput, "displaySession.generationInput"),
    version: integer(source.version, "displaySession.version", 1),
    createdAt: dateText(source.createdAt, "displaySession.createdAt"),
    updatedAt: dateText(source.updatedAt, "displaySession.updatedAt"),
    completedAt: nullableDateText(source.completedAt, "displaySession.completedAt"),
    expiresAt: dateText(source.expiresAt, "displaySession.expiresAt"),
  };
}

export function decodeNullableAiDisplaySession(value: unknown): AiDisplaySession | null {
  return value === null ? null : decodeAiDisplaySession(value);
}
