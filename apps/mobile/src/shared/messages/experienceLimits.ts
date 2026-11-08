/** Only recognized server limit responses may add a recovery timestamp to the UI. */
export function experienceLimitMessage(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  const code = error.code;
  if (code !== "AI_EXPERIENCE_LIMIT" && code !== "AI_EXPERIENCE_RATE_LIMIT") return null;
  const details = "details" in error && error.details && typeof error.details === "object" ? error.details : null;
  const raw = details && "retryAt" in details ? details.retryAt : null;
  const time = typeof raw === "string" && Number.isFinite(Date.parse(raw)) ? new Date(raw).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", ...(code === "AI_EXPERIENCE_RATE_LIMIT" ? {second:"2-digit" as const} : {}), hour12: false }) : null;
  return code === "AI_EXPERIENCE_LIMIT" ? `${time ? `今天的体验次数已用完，${time}恢复` : "当前暂无可用的体验次数"}。当前内容已保留。`
    : `操作较频繁${time ? `，请在${time}后再试` : "，请稍后再试"}。当前内容已保留。`;
}
