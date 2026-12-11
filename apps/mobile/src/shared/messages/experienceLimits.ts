const IDENTITY_QUOTA_CODES = new Set([
  "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED",
  "AI_DAILY_IDENTITY_QUOTA_EXCEEDED",
  "AI_REAL_NAME_REQUIRED_FOR_QUOTA",
]);

/** Detects server identity AI quota errors eligible for real-name upgrade guidance. */
export function isMonthlyIdentityQuotaError(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  const code = String(error.code ?? "");
  return IDENTITY_QUOTA_CODES.has(code);
}

/** Only recognized server limit responses may add a recovery timestamp to the UI. */
export function experienceLimitMessage(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  const code = String(error.code ?? "");
  const details = "details" in error && error.details && typeof error.details === "object"
    ? error.details as Record<string, unknown>
    : null;
  if (IDENTITY_QUOTA_CODES.has(code)) {
    const serverMsg = "message" in error && typeof error.message === "string" && /免费 AI 次数|实名认证|免费体验/u.test(error.message)
      ? error.message.trim()
      : null;
    if (serverMsg) return serverMsg;
    const requiresRealName = code === "AI_REAL_NAME_REQUIRED_FOR_QUOTA" || details?.requires_real_name_for_quota === true;
    const isBuyer = details?.is_buyer === true;
    const canUpgrade = details?.can_upgrade_by_real_name === true;
    const limit = typeof details?.daily_limit === "number"
      ? details.daily_limit
      : typeof details?.monthly_limit === "number"
        ? details.monthly_limit
        : 15;
    const verified = typeof details?.verified_daily_limit === "number"
      ? details.verified_daily_limit
      : typeof details?.verified_monthly_limit === "number"
        ? details.verified_monthly_limit
        : 30;
    if (requiresRealName) {
      return `您已免费体验多次，请先完成实名认证继续使用；认证通过后即可解锁每日 ${verified} 次免费 AI 额度。`;
    }
    if (isBuyer) {
      return `今日免费 AI 次数（${limit} 次）已用完，明天 00:00 自动恢复；已同步提示平台为您评估提升定制额度。`;
    }
    return canUpgrade
      ? `今日免费 AI 次数（${limit} 次）已用完，完成实名认证可立即提升至 ${verified} 次/天，或明天 00:00 自动恢复。`
      : `今日免费 AI 次数（${limit} 次）已用完，将于明天 00:00 自动恢复。`;
  }
  if (code === "AI_DIALOGUE_RATE_LIMITED") {
    return "对话过于频繁，请稍等片刻再继续交流。当前内容已保留。";
  }
  if (code !== "AI_EXPERIENCE_LIMIT" && code !== "AI_EXPERIENCE_RATE_LIMIT") return null;
  const raw = details && "retryAt" in details ? details.retryAt : null;
  const time = typeof raw === "string" && Number.isFinite(Date.parse(raw)) ? new Date(raw).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", ...(code === "AI_EXPERIENCE_RATE_LIMIT" ? {second:"2-digit" as const} : {}), hour12: false }) : null;
  return code === "AI_EXPERIENCE_LIMIT" ? `${time ? `今天的体验次数已用完，${time}恢复` : "当前暂无可用的体验次数"}。当前内容已保留。`
    : `操作较频繁${time ? `，请在${time}后再试` : "，请稍后再试"}。当前内容已保留。`;
}
