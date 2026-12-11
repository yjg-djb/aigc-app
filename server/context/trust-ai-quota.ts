const QUOTA_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function quotaError(message: string, statusCode = 400, code = "TRUST_GOVERNANCE_ERROR") {
  return Object.assign(new Error(message), { statusCode, code, expose: true });
}

function requireQuotaUuid(value: unknown, label = "记录标识"): string {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!QUOTA_UUID_PATTERN.test(normalized)) throw quotaError(`${label}格式无效`, 400, "TRUST_ID_INVALID");
  return normalized;
}

export const TRUST_DEFAULT_UNVERIFIED_AI_DAILY_LIMIT = 15;
export const TRUST_DEFAULT_VERIFIED_AI_DAILY_LIMIT = 30;
export const TRUST_DEFAULT_BUYER_AI_DAILY_LIMIT = 50;
export const TRUST_DEFAULT_VIP_AI_DAILY_LIMIT = 100;
export const TRUST_DEFAULT_ZERO_ORDER_WINDOW_DAYS = 30;
export const TRUST_DEFAULT_UNVERIFIED_ZERO_ORDER_REAL_NAME_THRESHOLD = 45;
export const TRUST_DEFAULT_VERIFIED_ZERO_ORDER_RISK_ALERT_THRESHOLD = 150;
export const TRUST_DEFAULT_AUTO_DEGRADE_ZERO_ORDER_RISK = false;
export const TRUST_DEFAULT_RISK_DEGRADED_DAILY_LIMIT = 5;
export const TRUST_DEFAULT_BUYER_ALERT_USAGE_PERCENT = 80;
export const TRUST_MAX_AI_DAILY_LIMIT = 10_000;
export const TRUST_MAX_ZERO_ORDER_THRESHOLD = 100_000;

export type AiQuotaTier = "unverified" | "verified" | "buyer" | "vip" | "restricted";
export type AiQuotaTierOverride = "auto" | AiQuotaTier;
export type AiQuotaAlertKind = "zero_order_risk" | "buyer_quota_boost";
export type AiQuotaAlertStatus = "open" | "handled" | "dismissed";
export type AiQuotaAlertAction = "upgrade_vip" | "custom_limit" | "degrade_risk" | "exempt_risk" | "dismiss";

export const AI_QUOTA_TIER_LABELS: Readonly<Record<AiQuotaTier, string>> = Object.freeze({
  unverified: "L1 未实名体验",
  verified: "L2 已实名用户",
  buyer: "L3 真实下单用户",
  vip: "L4 核心 VIP 客户",
  restricted: "风控限流档",
});

export interface TrustAiQuotaSettings {
  readonly unverified_daily_limit: number;
  readonly verified_daily_limit: number;
  readonly buyer_daily_limit: number;
  readonly vip_daily_limit: number;
  readonly zero_order_window_days: number;
  readonly unverified_zero_order_real_name_threshold: number;
  readonly verified_zero_order_risk_alert_threshold: number;
  readonly auto_degrade_zero_order_risk: boolean;
  readonly risk_degraded_daily_limit: number;
  readonly buyer_alert_usage_percent: number;
  /** Legacy compatibility aliases synced with unverified/verified daily limits. */
  readonly unverified_monthly_limit: number;
  readonly verified_monthly_limit: number;
  readonly version: number;
  readonly updated_at: string;
}

export interface TrustAiQuotaUpdateInput {
  readonly unverified_daily_limit: number;
  readonly verified_daily_limit: number;
  readonly buyer_daily_limit: number;
  readonly vip_daily_limit: number;
  readonly zero_order_window_days: number;
  readonly unverified_zero_order_real_name_threshold: number;
  readonly verified_zero_order_risk_alert_threshold: number;
  readonly auto_degrade_zero_order_risk: boolean;
  readonly risk_degraded_daily_limit: number;
  readonly buyer_alert_usage_percent: number;
  readonly unverified_monthly_limit: number;
  readonly verified_monthly_limit: number;
  readonly expected_version: number;
  readonly reason: string;
  readonly idempotency_key: string;
}

export interface TrustAiQuotaAlertRecord {
  readonly id: string;
  readonly user_id: string;
  readonly display_name: string;
  readonly kind: AiQuotaAlertKind;
  readonly alert_day: string;
  readonly status: AiQuotaAlertStatus;
  readonly tier: AiQuotaTier;
  readonly daily_used: number;
  readonly daily_limit: number;
  readonly window_used: number;
  readonly valid_paid_orders: number;
  readonly paid_amount_fen: number;
  readonly message: string;
  readonly handle_action: AiQuotaAlertAction | null;
  readonly handle_note: string;
  readonly handled_at: string | null;
  readonly version: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface TrustAiQuotaAlertHandleInput {
  readonly action: AiQuotaAlertAction;
  readonly daily_limit: number | null;
  readonly reason: string;
  readonly expected_version: number;
  readonly idempotency_key: string;
}

export function defaultTrustAiQuotaSettings(updatedAt = new Date().toISOString()): TrustAiQuotaSettings {
  return {
    unverified_daily_limit: TRUST_DEFAULT_UNVERIFIED_AI_DAILY_LIMIT,
    verified_daily_limit: TRUST_DEFAULT_VERIFIED_AI_DAILY_LIMIT,
    buyer_daily_limit: TRUST_DEFAULT_BUYER_AI_DAILY_LIMIT,
    vip_daily_limit: TRUST_DEFAULT_VIP_AI_DAILY_LIMIT,
    zero_order_window_days: TRUST_DEFAULT_ZERO_ORDER_WINDOW_DAYS,
    unverified_zero_order_real_name_threshold: TRUST_DEFAULT_UNVERIFIED_ZERO_ORDER_REAL_NAME_THRESHOLD,
    verified_zero_order_risk_alert_threshold: TRUST_DEFAULT_VERIFIED_ZERO_ORDER_RISK_ALERT_THRESHOLD,
    auto_degrade_zero_order_risk: TRUST_DEFAULT_AUTO_DEGRADE_ZERO_ORDER_RISK,
    risk_degraded_daily_limit: TRUST_DEFAULT_RISK_DEGRADED_DAILY_LIMIT,
    buyer_alert_usage_percent: TRUST_DEFAULT_BUYER_ALERT_USAGE_PERCENT,
    unverified_monthly_limit: TRUST_DEFAULT_UNVERIFIED_AI_DAILY_LIMIT,
    verified_monthly_limit: TRUST_DEFAULT_VERIFIED_AI_DAILY_LIMIT,
    version: 1,
    updated_at: updatedAt,
  };
}

export function parseAiQuotaTierOverride(raw: unknown): AiQuotaTierOverride {
  const value = String(raw ?? "auto").trim().toLowerCase();
  if (value === "auto" || value === "unverified" || value === "verified" || value === "buyer" || value === "vip" || value === "restricted") {
    return value;
  }
  throw quotaError("用户 AI 额度等级配置无效", 400, "USER_RISK_CONTROL_INVALID");
}

export function parseAiDailyLimitOverride(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num < 0 || num > TRUST_MAX_AI_DAILY_LIMIT) {
    throw quotaError(`单用户自定义每日 AI 额度须为 0 至 ${TRUST_MAX_AI_DAILY_LIMIT} 的整数`, 400, "USER_RISK_CONTROL_INVALID");
  }
  return num;
}

export function normalizeTrustAiQuotaUpdate(body: unknown, headerKey?: unknown): TrustAiQuotaUpdateInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw quotaError("AI 额度与风控配置格式无效", 400, "TRUST_AI_QUOTA_INVALID");
  }
  const source = body as Record<string, unknown>;
  const unverified = Number(source.unverified_daily_limit ?? source.unverified_monthly_limit);
  const verified = Number(source.verified_daily_limit ?? source.verified_monthly_limit);
  const buyer = source.buyer_daily_limit === undefined
    ? Math.max(verified, TRUST_DEFAULT_BUYER_AI_DAILY_LIMIT)
    : Number(source.buyer_daily_limit);
  const vip = source.vip_daily_limit === undefined
    ? Math.max(buyer, TRUST_DEFAULT_VIP_AI_DAILY_LIMIT)
    : Number(source.vip_daily_limit);
  const windowDays = source.zero_order_window_days === undefined
    ? TRUST_DEFAULT_ZERO_ORDER_WINDOW_DAYS
    : Number(source.zero_order_window_days);
  const unverifiedZeroThreshold = source.unverified_zero_order_real_name_threshold === undefined
    ? TRUST_DEFAULT_UNVERIFIED_ZERO_ORDER_REAL_NAME_THRESHOLD
    : Number(source.unverified_zero_order_real_name_threshold);
  const verifiedZeroThreshold = source.verified_zero_order_risk_alert_threshold === undefined
    ? TRUST_DEFAULT_VERIFIED_ZERO_ORDER_RISK_ALERT_THRESHOLD
    : Number(source.verified_zero_order_risk_alert_threshold);
  const autoDegrade = source.auto_degrade_zero_order_risk === undefined
    ? TRUST_DEFAULT_AUTO_DEGRADE_ZERO_ORDER_RISK
    : Boolean(source.auto_degrade_zero_order_risk);
  const degradedLimit = source.risk_degraded_daily_limit === undefined
    ? TRUST_DEFAULT_RISK_DEGRADED_DAILY_LIMIT
    : Number(source.risk_degraded_daily_limit);
  const buyerAlertPercent = source.buyer_alert_usage_percent === undefined
    ? TRUST_DEFAULT_BUYER_ALERT_USAGE_PERCENT
    : Number(source.buyer_alert_usage_percent);

  const expectedVersion = Number(source.expected_version);
  const reason = String(source.reason ?? "").normalize("NFKC").trim();
  const bodyKey = requireQuotaUuid(source.idempotency_key, "幂等键");
  const normalizedHeader = headerKey ? requireQuotaUuid(Array.isArray(headerKey) ? headerKey[0] : headerKey, "请求头幂等键") : bodyKey;
  if (normalizedHeader !== bodyKey) {
    throw quotaError("请求头与请求体的幂等键不一致", 400, "TRUST_IDEMPOTENCY_KEY_MISMATCH");
  }
  const checkDaily = (val: number, label: string) => {
    if (!Number.isSafeInteger(val) || val < 0 || val > TRUST_MAX_AI_DAILY_LIMIT) {
      throw quotaError(`${label}须为 0 至 ${TRUST_MAX_AI_DAILY_LIMIT} 的整数`, 400, "TRUST_AI_QUOTA_INVALID");
    }
  };
  checkDaily(unverified, "未实名用户每日免费 AI 次数");
  checkDaily(verified, "已实名用户每日免费 AI 次数");
  checkDaily(buyer, "真实下单用户每日免费 AI 次数");
  checkDaily(vip, "核心 VIP 用户每日免费 AI 次数");
  if (verified < unverified) {
    throw quotaError("已实名用户每日免费 AI 次数不能低于未实名用户", 400, "TRUST_AI_QUOTA_INVALID");
  }
  if (buyer < verified) {
    throw quotaError("真实下单用户每日免费 AI 次数不能低于已实名用户", 400, "TRUST_AI_QUOTA_INVALID");
  }
  if (vip < buyer) {
    throw quotaError("核心 VIP 用户每日免费 AI 次数不能低于真实下单用户", 400, "TRUST_AI_QUOTA_INVALID");
  }
  if (!Number.isSafeInteger(windowDays) || windowDays < 1 || windowDays > 365) {
    throw quotaError("无单风控统计窗口须为 1 至 365 天", 400, "TRUST_AI_QUOTA_INVALID");
  }
  if (!Number.isSafeInteger(unverifiedZeroThreshold) || unverifiedZeroThreshold < 0 || unverifiedZeroThreshold > TRUST_MAX_ZERO_ORDER_THRESHOLD) {
    throw quotaError("未实名无单要求实名阈值须为 0 至 100000 的整数（0 表示关闭）", 400, "TRUST_AI_QUOTA_INVALID");
  }
  if (!Number.isSafeInteger(verifiedZeroThreshold) || verifiedZeroThreshold < 0 || verifiedZeroThreshold > TRUST_MAX_ZERO_ORDER_THRESHOLD) {
    throw quotaError("实名无单风控提示阈值须为 0 至 100000 的整数（0 表示关闭）", 400, "TRUST_AI_QUOTA_INVALID");
  }
  if (!Number.isSafeInteger(degradedLimit) || degradedLimit < 0 || degradedLimit > 1000) {
    throw quotaError("风控限流每日次数须为 0 至 1000 的整数", 400, "TRUST_AI_QUOTA_INVALID");
  }
  if (!Number.isSafeInteger(buyerAlertPercent) || buyerAlertPercent < 50 || buyerAlertPercent > 100) {
    throw quotaError("真实下单用户提额提醒比例须为 50% 至 100%", 400, "TRUST_AI_QUOTA_INVALID");
  }
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    throw quotaError("配置版本号无效，请刷新后重试", 400, "TRUST_AI_QUOTA_VERSION_INVALID");
  }
  if (reason.length < 4 || reason.length > 500) {
    throw quotaError("变更原因须为 4 至 500 个字符", 400, "TRUST_REASON_INVALID");
  }
  return {
    unverified_daily_limit: unverified,
    verified_daily_limit: verified,
    buyer_daily_limit: buyer,
    vip_daily_limit: vip,
    zero_order_window_days: windowDays,
    unverified_zero_order_real_name_threshold: unverifiedZeroThreshold,
    verified_zero_order_risk_alert_threshold: verifiedZeroThreshold,
    auto_degrade_zero_order_risk: autoDegrade,
    risk_degraded_daily_limit: degradedLimit,
    buyer_alert_usage_percent: buyerAlertPercent,
    unverified_monthly_limit: unverified,
    verified_monthly_limit: verified,
    expected_version: expectedVersion,
    reason,
    idempotency_key: bodyKey,
  };
}

export function normalizeTrustAiQuotaAlertHandleInput(body: unknown, headerKey?: unknown): TrustAiQuotaAlertHandleInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw quotaError("提醒处理参数格式无效", 400, "TRUST_ALERT_INPUT_INVALID");
  }
  const source = body as Record<string, unknown>;
  const action = String(source.action ?? "").trim();
  if (action !== "upgrade_vip" && action !== "custom_limit" && action !== "degrade_risk" && action !== "exempt_risk" && action !== "dismiss") {
    throw quotaError("不支持的提醒处置动作", 400, "TRUST_ALERT_ACTION_INVALID");
  }
  const dailyLimit = action === "custom_limit"
    ? parseAiDailyLimitOverride(source.daily_limit)
    : source.daily_limit !== undefined && source.daily_limit !== null && source.daily_limit !== ""
      ? parseAiDailyLimitOverride(source.daily_limit)
      : null;
  if (action === "custom_limit" && dailyLimit === null) {
    throw quotaError("自定义提额必须填写有效的每日 AI 次数", 400, "TRUST_ALERT_INPUT_INVALID");
  }
  const expectedVersion = Number(source.expected_version ?? 1);
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    throw quotaError("提醒版本号无效，请刷新后重试", 400, "TRUST_ALERT_VERSION_INVALID");
  }
  const reason = String(source.reason ?? "").normalize("NFKC").trim();
  if (action !== "dismiss" && (reason.length < 4 || reason.length > 500)) {
    throw quotaError("请填写至少 4 个字符的处置说明（将记入平台审计日志）", 400, "TRUST_REASON_INVALID");
  }
  const bodyKey = requireQuotaUuid(source.idempotency_key ?? (Array.isArray(headerKey) ? headerKey[0] : headerKey), "幂等键");
  const normalizedHeader = headerKey ? requireQuotaUuid(Array.isArray(headerKey) ? headerKey[0] : headerKey, "请求头幂等键") : bodyKey;
  if (normalizedHeader !== bodyKey) {
    throw quotaError("请求头与请求体的幂等键不一致", 400, "TRUST_IDEMPOTENCY_KEY_MISMATCH");
  }
  return {
    action,
    daily_limit: dailyLimit,
    reason: reason || "平台已阅暂不调整",
    expected_version: expectedVersion,
    idempotency_key: bodyKey,
  };
}

export interface EvaluatedAiQuotaPolicy {
  readonly level: "L1" | "L2";
  readonly tier: AiQuotaTier;
  readonly tier_label: string;
  readonly daily_limit: number;
  readonly daily_used: number;
  readonly daily_remaining: number;
  readonly window_days: number;
  readonly window_used: number;
  readonly valid_paid_orders: number;
  readonly paid_amount_fen: number;
  readonly is_buyer: boolean;
  readonly requires_real_name_for_quota: boolean;
  readonly zero_order_risk_flagged: boolean;
  readonly risk_degraded: boolean;
  readonly can_upgrade_by_real_name: boolean;
  readonly should_alert_zero_order_risk: boolean;
  readonly should_alert_buyer_boost: boolean;
  readonly ai_quota_tier_override: AiQuotaTierOverride;
  readonly ai_daily_limit_override: number | null;
  readonly ai_risk_exempt: boolean;
}

export function evaluateUserAiQuotaPolicy(input: {
  readonly settings: Pick<
    TrustAiQuotaSettings,
    | "unverified_daily_limit"
    | "verified_daily_limit"
    | "buyer_daily_limit"
    | "vip_daily_limit"
    | "zero_order_window_days"
    | "unverified_zero_order_real_name_threshold"
    | "verified_zero_order_risk_alert_threshold"
    | "auto_degrade_zero_order_risk"
    | "risk_degraded_daily_limit"
    | "buyer_alert_usage_percent"
  >;
  readonly isL2: boolean;
  readonly validPaidOrders: number;
  readonly paidAmountFen: number;
  readonly dailyUsed: number;
  readonly windowUsed: number;
  readonly aiQuotaTierOverride?: AiQuotaTierOverride;
  readonly aiDailyLimitOverride?: number | null;
  readonly aiRiskExempt?: boolean;
}): EvaluatedAiQuotaPolicy {
  const { settings, isL2 } = input;
  const validPaidOrders = Math.max(0, Math.floor(input.validPaidOrders));
  const paidAmountFen = Math.max(0, Math.floor(input.paidAmountFen));
  const dailyUsed = Math.max(0, Math.floor(input.dailyUsed));
  const windowUsed = Math.max(0, Math.floor(input.windowUsed));
  const tierOverride: AiQuotaTierOverride = input.aiQuotaTierOverride ?? "auto";
  const limitOverride = input.aiDailyLimitOverride ?? null;
  const riskExempt = input.aiRiskExempt === true;
  const isBuyer = validPaidOrders >= 1;

  let tier: AiQuotaTier;
  let baseDailyLimit: number;
  if (tierOverride === "restricted") {
    tier = "restricted";
    baseDailyLimit = limitOverride ?? settings.risk_degraded_daily_limit;
  } else if (tierOverride === "vip") {
    tier = "vip";
    baseDailyLimit = limitOverride ?? settings.vip_daily_limit;
  } else if (tierOverride === "buyer") {
    tier = "buyer";
    baseDailyLimit = limitOverride ?? settings.buyer_daily_limit;
  } else if (tierOverride === "verified") {
    tier = "verified";
    baseDailyLimit = limitOverride ?? settings.verified_daily_limit;
  } else if (tierOverride === "unverified") {
    tier = "unverified";
    baseDailyLimit = limitOverride ?? settings.unverified_daily_limit;
  } else if (isBuyer) {
    tier = "buyer";
    baseDailyLimit = limitOverride ?? settings.buyer_daily_limit;
  } else if (isL2) {
    tier = "verified";
    baseDailyLimit = limitOverride ?? settings.verified_daily_limit;
  } else {
    tier = "unverified";
    baseDailyLimit = limitOverride ?? settings.unverified_daily_limit;
  }

  let requiresRealNameForQuota = false;
  let zeroOrderRiskFlagged = false;
  let riskDegraded = tier === "restricted";
  let effectiveDailyLimit = baseDailyLimit;

  if (!isBuyer && !riskExempt && tier !== "vip" && tier !== "buyer") {
    if (
      !isL2
      && tier === "unverified"
      && settings.unverified_zero_order_real_name_threshold > 0
      && windowUsed >= settings.unverified_zero_order_real_name_threshold
    ) {
      requiresRealNameForQuota = true;
    } else if (
      isL2
      && tier === "verified"
      && settings.verified_zero_order_risk_alert_threshold > 0
      && windowUsed >= settings.verified_zero_order_risk_alert_threshold
    ) {
      zeroOrderRiskFlagged = true;
      if (settings.auto_degrade_zero_order_risk && limitOverride === null) {
        tier = "restricted";
        riskDegraded = true;
        effectiveDailyLimit = Math.min(baseDailyLimit, settings.risk_degraded_daily_limit);
      }
    }
  }

  const dailyRemaining = requiresRealNameForQuota ? 0 : Math.max(0, effectiveDailyLimit - dailyUsed);
  const canUpgradeByRealName = !isL2 && (requiresRealNameForQuota || (!isBuyer && settings.verified_daily_limit > effectiveDailyLimit));
  const shouldAlertZeroOrderRisk = zeroOrderRiskFlagged;
  const buyerAlertCutoff = effectiveDailyLimit > 0
    ? Math.max(1, Math.ceil((effectiveDailyLimit * settings.buyer_alert_usage_percent) / 100))
    : 0;
  const shouldAlertBuyerBoost = isBuyer && effectiveDailyLimit > 0 && dailyUsed >= buyerAlertCutoff;

  return {
    level: isL2 ? "L2" : "L1",
    tier,
    tier_label: AI_QUOTA_TIER_LABELS[tier],
    daily_limit: effectiveDailyLimit,
    daily_used: dailyUsed,
    daily_remaining: dailyRemaining,
    window_days: settings.zero_order_window_days,
    window_used: windowUsed,
    valid_paid_orders: validPaidOrders,
    paid_amount_fen: paidAmountFen,
    is_buyer: isBuyer,
    requires_real_name_for_quota: requiresRealNameForQuota,
    zero_order_risk_flagged: zeroOrderRiskFlagged,
    risk_degraded: riskDegraded,
    can_upgrade_by_real_name: canUpgradeByRealName,
    should_alert_zero_order_risk: shouldAlertZeroOrderRisk,
    should_alert_buyer_boost: shouldAlertBuyerBoost,
    ai_quota_tier_override: tierOverride,
    ai_daily_limit_override: limitOverride,
    ai_risk_exempt: riskExempt,
  };
}

export function formatAiQuotaBlockMessage(detail: {
  readonly requires_real_name_for_quota?: boolean;
  readonly can_upgrade_by_real_name?: boolean;
  readonly is_buyer?: boolean;
  readonly risk_degraded?: boolean;
  readonly daily_limit?: number | null;
  readonly verified_daily_limit?: number | null;
  readonly window_days?: number | null;
  readonly window_used?: number | null;
}): string {
  const limit = typeof detail.daily_limit === "number" ? detail.daily_limit : TRUST_DEFAULT_UNVERIFIED_AI_DAILY_LIMIT;
  const verified = typeof detail.verified_daily_limit === "number" ? detail.verified_daily_limit : TRUST_DEFAULT_VERIFIED_AI_DAILY_LIMIT;
  if (detail.requires_real_name_for_quota) {
    return `您已免费体验多次，请先完成实名认证继续使用；认证通过后即可解锁每日 ${verified} 次免费 AI 额度。`;
  }
  if (detail.is_buyer) {
    return `今日免费 AI 次数（${limit} 次）已用完，明天 00:00 自动恢复；已同步提示平台为您评估提升定制额度。`;
  }
  if (detail.can_upgrade_by_real_name) {
    return `今日免费 AI 次数（${limit} 次）已用完，完成实名认证可立即提升至 ${verified} 次/天，或明天 00:00 自动恢复。`;
  }
  if (detail.risk_degraded) {
    return `当前账号今日免费 AI 次数（${limit} 次）已用完，明天 00:00 自动恢复；完成任意有效商品下单后可立即恢复更高每日额度。`;
  }
  return `今日免费 AI 次数（${limit} 次）已用完，将于明天 00:00 自动恢复。`;
}
