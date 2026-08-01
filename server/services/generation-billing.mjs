import crypto from "node:crypto";
import {
  AI_DAILY_GENERATION_LIMIT,
  AI_MAX_ACTIVE_GENERATIONS,
  AI_PRODUCT_GENERATION_CREDITS,
  AI_SCENE_GENERATION_CREDITS,
  AI_STARTER_CREDITS,
  AI_WORKER_DEPLOYMENT_SCOPE,
  configured,
  IMAGE_AI_PROVIDER,
  selectedImageModel,
} from "../config.mjs";
import {
  readLocalDb,
  supabaseRpc,
  writeLocalDb,
} from "../repositories/data.mjs";

const ACTIVE_GENERATION_STATUSES = new Set([
  "queued",
  "processing",
  "cancel_requested",
]);
const BILLING_ERROR_MESSAGES = {
  AI_CREDITS_INSUFFICIENT: "本周期 AI 额度不足，请等待额度刷新或调整额度方案",
  AI_PRICE_CHANGED: "本次生成额度价格已更新，请刷新后确认新价格",
  AI_PRICE_NOT_CONFIGURED: "当前生成类型尚未配置额度价格",
  AI_CREDIT_ACCOUNT_MISSING: "当前账号的 AI 额度账户尚未就绪",
  AI_BILLING_SCHEMA_UNAVAILABLE: "AI 额度服务正在升级，请稍后重试",
};
const BILLING_SCHEMA_ERROR_CODES = new Set([
  "42P01",
  "42883",
  "PGRST202",
  "PGRST204",
  "PGRST205",
]);
let localBillingQueue = Promise.resolve();

function serializeLocalBilling(task) {
  const run = localBillingQueue.then(task, task);
  localBillingQueue = run.catch(() => undefined);
  return run;
}

function firstRpcRecord(value) {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function generationCredits(kind) {
  return kind === "scene"
    ? AI_SCENE_GENERATION_CREDITS
    : AI_PRODUCT_GENERATION_CREDITS;
}

function priceVersion(kind) {
  return kind === "scene" ? "credits-v1-scene" : "credits-v1-product";
}

function normalizedGenerationKind(value) {
  return value === "scene" ? "scene" : "product";
}

function createBillingError(code, details) {
  const statusCode = code === "AI_PRICE_CHANGED"
    ? 409
    : code === "AI_CREDITS_INSUFFICIENT"
      ? 429
      : 503;
  return Object.assign(
    new Error(BILLING_ERROR_MESSAGES[code] || "AI 额度暂时不可用"),
    {
      statusCode,
      code,
      publicMessage: BILLING_ERROR_MESSAGES[code],
      ...(details ? { details } : {}),
    },
  );
}

export function normalizeGenerationBillingError(error) {
  if (
    Number(error?.statusCode) === 404
    || BILLING_SCHEMA_ERROR_CODES.has(String(error?.code || ""))
  ) {
    return createBillingError("AI_BILLING_SCHEMA_UNAVAILABLE");
  }
  const code = Object.hasOwn(BILLING_ERROR_MESSAGES, error?.message)
    ? error.message
    : error?.code;
  if (!Object.hasOwn(BILLING_ERROR_MESSAGES, code)) return error;
  return createBillingError(code, error?.details);
}

function ensureLocalCreditAccount(db, userId, now = new Date()) {
  db.aiCreditAccounts ||= [];
  db.aiCreditLedger ||= [];
  let account = db.aiCreditAccounts.find(item => item.user_id === userId);
  if (account) return account;
  account = {
    user_id: userId,
    available_credits: AI_STARTER_CREDITS,
    reserved_credits: 0,
    lifetime_charged_credits: 0,
    plan_key: "starter",
    cycle_started_at: now.toISOString(),
    cycle_ends_at: new Date(now.getTime() + 30 * 86400000).toISOString(),
    version: 1,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  };
  db.aiCreditAccounts.push(account);
  db.aiCreditLedger.unshift({
    id: crypto.randomUUID(),
    user_id: userId,
    generation_id: null,
    attempt_count: null,
    event_kind: "grant",
    available_delta: AI_STARTER_CREDITS,
    reserved_delta: 0,
    charged_credits: 0,
    idempotency_key: `starter-credit:${userId}`,
    price_version_key: null,
    reason_code: "STARTER_CREDIT",
    created_at: now.toISOString(),
  });
  return account;
}

function localBudgetSnapshot(db, userId, kind) {
  const now = new Date();
  const account = ensureLocalCreditAccount(db, userId, now);
  const utcDayStart = new Date(now);
  utcDayStart.setUTCHours(0, 0, 0, 0);
  const dailyUsed = (db.generationAdmissions || []).filter(
    item => item.user_id === userId && new Date(item.created_at) >= utcDayStart,
  ).length;
  const activeCount = (db.generations || []).filter(
    item => item.user_id === userId && ACTIVE_GENERATION_STATUSES.has(item.status),
  ).length;
  const queueDepth = (db.generations || []).filter(
    item => (
      item.status === "queued"
      && (item.deployment_scope || AI_WORKER_DEPLOYMENT_SCOPE)
        === AI_WORKER_DEPLOYMENT_SCOPE
    ),
  ).length;
  const estimatedCredits = generationCredits(kind);
  const blockedReason = account.available_credits < estimatedCredits
    ? "AI_CREDITS_INSUFFICIENT"
    : dailyUsed >= AI_DAILY_GENERATION_LIMIT
      ? "AI_DAILY_QUOTA_EXCEEDED"
      : activeCount >= AI_MAX_ACTIVE_GENERATIONS
        ? "AI_ACTIVE_LIMIT_EXCEEDED"
        : null;
  return {
    availableCredits: Number(account.available_credits),
    reservedCredits: Number(account.reserved_credits),
    lifetimeChargedCredits: Number(account.lifetime_charged_credits),
    planKey: account.plan_key,
    cycleEndsAt: account.cycle_ends_at,
    dailyUsed,
    dailyLimit: AI_DAILY_GENERATION_LIMIT,
    activeCount,
    activeLimit: AI_MAX_ACTIVE_GENERATIONS,
    queueDepth,
    generationKind: kind,
    estimatedCredits,
    priceVersion: priceVersion(kind),
    failurePolicy: "provider_invoked",
    provider: IMAGE_AI_PROVIDER,
    model: selectedImageModel,
    canGenerate: !blockedReason,
    blockedReason,
    refreshedAt: now.toISOString(),
  };
}

export async function getGenerationBudget(userId, requestedKind = "product") {
  const kind = normalizedGenerationKind(requestedKind);
  if (configured.database) {
    try {
      return firstRpcRecord(await supabaseRpc("get_ai_generation_budget", {
        p_user_id: userId,
        p_provider: IMAGE_AI_PROVIDER,
        p_model: selectedImageModel,
        p_generation_kind: kind,
        p_deployment_scope: AI_WORKER_DEPLOYMENT_SCOPE,
        p_daily_limit: AI_DAILY_GENERATION_LIMIT,
        p_active_limit: AI_MAX_ACTIVE_GENERATIONS,
      }));
    } catch (error) {
      throw normalizeGenerationBillingError(error);
    }
  }

  return serializeLocalBilling(async () => {
    const db = await readLocalDb();
    const accountExists = (db.aiCreditAccounts || [])
      .some(item => item.user_id === userId);
    const result = localBudgetSnapshot(db, userId, kind);
    if (!accountExists) await writeLocalDb(db);
    return result;
  });
}

function safeTemplateText(value, maximum) {
  return String(value || "").trim().slice(0, maximum);
}

function safeTemplatePreview(value) {
  const preview = safeTemplateText(value, 500);
  return preview.startsWith("/") || /^https:\/\//u.test(preview)
    ? preview
    : null;
}

export function normalizeTemplateUsage(input = {}) {
  const result = {
    templateKey: safeTemplateText(input.templateKey, 160),
    templateTitle: safeTemplateText(input.templateTitle, 120),
    productType: safeTemplateText(input.productType, 80),
    sourceType: safeTemplateText(input.sourceType, 60),
    previewUrl: safeTemplatePreview(input.previewUrl),
  };
  if (
    !result.templateKey
    || !result.templateTitle
    || !result.productType
    || !result.sourceType
  ) {
    throw Object.assign(new Error("模板使用记录缺少必要信息"), {
      statusCode: 400,
      code: "TEMPLATE_USAGE_INVALID_ARGUMENT",
    });
  }
  return result;
}

export async function recordCreativeTemplateUsage(userId, input) {
  const template = normalizeTemplateUsage(input);
  if (configured.database) {
    try {
      return firstRpcRecord(await supabaseRpc("record_creative_template_usage", {
        p_user_id: userId,
        p_template_key: template.templateKey,
        p_template_title: template.templateTitle,
        p_product_type: template.productType,
        p_source_type: template.sourceType,
        p_preview_url: template.previewUrl,
      }));
    } catch (error) {
      throw normalizeGenerationBillingError(error);
    }
  }

  return serializeLocalBilling(async () => {
    const db = await readLocalDb();
    const now = new Date().toISOString();
    db.templateUsages ||= [];
    const index = db.templateUsages.findIndex(
      item => item.user_id === userId && item.template_key === template.templateKey,
    );
    const record = {
      user_id: userId,
      template_key: template.templateKey,
      template_title: template.templateTitle,
      product_type: template.productType,
      source_type: template.sourceType,
      preview_url: template.previewUrl,
      use_count: index >= 0 ? Number(db.templateUsages[index].use_count || 0) + 1 : 1,
      first_used_at: index >= 0 ? db.templateUsages[index].first_used_at : now,
      last_used_at: now,
    };
    if (index >= 0) db.templateUsages[index] = record;
    else db.templateUsages.push(record);
    db.templateUsages = db.templateUsages
      .sort((a, b) => String(b.last_used_at).localeCompare(String(a.last_used_at)))
      .slice(0, 1000);
    await writeLocalDb(db);
    return {
      templateKey: record.template_key,
      templateTitle: record.template_title,
      productType: record.product_type,
      sourceType: record.source_type,
      previewUrl: record.preview_url,
      useCount: record.use_count,
      lastUsedAt: record.last_used_at,
    };
  });
}

export async function listRecentCreativeTemplates(userId, limit = 8) {
  const safeLimit = Math.min(12, Math.max(1, Number(limit) || 8));
  if (configured.database) {
    try {
      const result = await supabaseRpc("get_recent_creative_templates", {
        p_user_id: userId,
        p_limit: safeLimit,
      });
      if (
        Array.isArray(result)
        && result.length === 1
        && Array.isArray(result[0])
      ) {
        return result[0];
      }
      return Array.isArray(result) ? result : [];
    } catch (error) {
      throw normalizeGenerationBillingError(error);
    }
  }
  const db = await readLocalDb();
  return (db.templateUsages || [])
    .filter(item => item.user_id === userId)
    .sort((a, b) => String(b.last_used_at).localeCompare(String(a.last_used_at)))
    .slice(0, safeLimit)
    .map(item => ({
      templateKey: item.template_key,
      templateTitle: item.template_title,
      productType: item.product_type,
      sourceType: item.source_type,
      previewUrl: item.preview_url,
      useCount: Number(item.use_count || 0),
      lastUsedAt: item.last_used_at,
    }));
}

export function reserveLocalGenerationCredits(
  db,
  record,
  expectedPriceVersion,
  attemptCount = 1,
) {
  const kind = normalizedGenerationKind(record.input?.generationKind);
  const currentVersion = priceVersion(kind);
  if (!expectedPriceVersion || expectedPriceVersion !== currentVersion) {
    throw createBillingError("AI_PRICE_CHANGED", currentVersion);
  }
  const now = new Date();
  const account = ensureLocalCreditAccount(db, record.user_id, now);
  const credits = generationCredits(kind);
  if (Number(account.available_credits) < credits) {
    throw createBillingError("AI_CREDITS_INSUFFICIENT");
  }

  db.aiGenerationCreditReservations ||= [];
  db.aiCreditLedger ||= [];
  const existing = db.aiGenerationCreditReservations.find(
    item => item.generation_id === record.id
      && Number(item.attempt_count) === Number(attemptCount),
  );
  if (existing) return existing;

  account.available_credits -= credits;
  account.reserved_credits += credits;
  account.version += 1;
  account.updated_at = now.toISOString();
  const reservation = {
    id: crypto.randomUUID(),
    generation_id: record.id,
    attempt_count: Number(attemptCount),
    user_id: record.user_id,
    price_version_key: currentVersion,
    reserved_credits: credits,
    failure_policy: "provider_invoked",
    status: "reserved",
    provider_invoked: false,
    final_status: null,
    settled_reason: null,
    reserved_at: now.toISOString(),
    settled_at: null,
    updated_at: now.toISOString(),
  };
  db.aiGenerationCreditReservations.unshift(reservation);
  db.aiCreditLedger.unshift({
    id: crypto.randomUUID(),
    user_id: record.user_id,
    generation_id: record.id,
    attempt_count: Number(attemptCount),
    event_kind: "reserve",
    available_delta: -credits,
    reserved_delta: credits,
    charged_credits: 0,
    idempotency_key: `generation:${record.id}:${attemptCount}:reserve`,
    price_version_key: currentVersion,
    reason_code: attemptCount > 1
      ? "GENERATION_RETRY_RESERVED"
      : "GENERATION_RESERVED",
    created_at: now.toISOString(),
  });
  record.input = {
    ...record.input,
    billingProvider: IMAGE_AI_PROVIDER,
    billingPriceVersion: currentVersion,
    billingCredits: credits,
    billingFailurePolicy: "provider_invoked",
  };
  return reservation;
}

export async function settleGenerationCredits({
  generationId,
  attemptCount,
  providerInvoked = false,
  finalStatus,
}) {
  if (configured.database) {
    try {
      return firstRpcRecord(await supabaseRpc("settle_ai_generation_credits", {
        p_generation_id: generationId,
        p_attempt_count: attemptCount || null,
        p_provider_invoked: Boolean(providerInvoked),
        p_final_status: finalStatus,
      }));
    } catch (error) {
      throw normalizeGenerationBillingError(error);
    }
  }

  return serializeLocalBilling(async () => {
    const db = await readLocalDb();
    const reservations = (db.aiGenerationCreditReservations || [])
      .filter(item => (
        item.generation_id === generationId
        && (!attemptCount || Number(item.attempt_count) === Number(attemptCount))
      ))
      .sort((a, b) => Number(b.attempt_count) - Number(a.attempt_count));
    const reservation = reservations[0];
    if (!reservation) return { status: "untracked", generationId };
    if (reservation.status !== "reserved") {
      return {
        status: reservation.status,
        generationId,
        attemptCount: reservation.attempt_count,
        credits: reservation.reserved_credits,
      };
    }

    const account = (db.aiCreditAccounts || [])
      .find(item => item.user_id === reservation.user_id);
    const charge = finalStatus === "completed"
      || (
        providerInvoked
        && reservation.failure_policy === "provider_invoked"
      );
    const reason = finalStatus === "completed"
      ? "GENERATION_COMPLETED"
      : charge && finalStatus === "cancelled"
        ? "CANCELLED_AFTER_PROVIDER_CALL"
        : charge
          ? "FAILED_AFTER_PROVIDER_CALL"
          : finalStatus === "cancelled"
            ? "CANCELLED_BEFORE_PROVIDER_CALL"
            : "FAILED_BEFORE_PROVIDER_CALL";
    if (account) {
      account.available_credits += charge ? 0 : reservation.reserved_credits;
      account.reserved_credits = Math.max(
        0,
        account.reserved_credits - reservation.reserved_credits,
      );
      account.lifetime_charged_credits += charge
        ? reservation.reserved_credits
        : 0;
      account.version += 1;
      account.updated_at = new Date().toISOString();
      const eventKind = charge ? "charge" : "release";
      const key = `generation:${generationId}:${reservation.attempt_count}:${eventKind}`;
      if (!(db.aiCreditLedger || []).some(item => item.idempotency_key === key)) {
        db.aiCreditLedger.unshift({
          id: crypto.randomUUID(),
          user_id: reservation.user_id,
          generation_id: generationId,
          attempt_count: reservation.attempt_count,
          event_kind: eventKind,
          available_delta: charge ? 0 : reservation.reserved_credits,
          reserved_delta: -reservation.reserved_credits,
          charged_credits: charge ? reservation.reserved_credits : 0,
          idempotency_key: key,
          price_version_key: reservation.price_version_key,
          reason_code: reason,
          created_at: new Date().toISOString(),
        });
      }
    }
    reservation.status = charge ? "charged" : "released";
    reservation.provider_invoked = Boolean(providerInvoked);
    reservation.final_status = finalStatus;
    reservation.settled_reason = reason;
    reservation.settled_at = new Date().toISOString();
    reservation.updated_at = reservation.settled_at;
    await writeLocalDb(db);
    return {
      status: reservation.status,
      generationId,
      attemptCount: reservation.attempt_count,
      credits: reservation.reserved_credits,
      reason,
    };
  });
}
