import { Coins, RefreshCw } from "lucide-react";
import type { AiGenerationBudget } from "../services/api";

const BLOCKED_COPY: Record<string, string> = {
  AI_CREDITS_INSUFFICIENT: "本周期额度不足",
  AI_DAILY_QUOTA_EXCEEDED: "今日生成次数已用完",
  AI_ACTIVE_LIMIT_EXCEEDED: "已有生成任务处理中",
};

export function GenerationBudgetStrip({
  budget,
  loading,
  error,
  onRefresh,
}: {
  budget: AiGenerationBudget | null;
  loading: boolean;
  error: string;
  onRefresh: () => void;
}) {
  const blockedCopy = budget?.blockedReason
    ? BLOCKED_COPY[budget.blockedReason] || "当前不可生成"
    : "";
  const unavailable = Boolean(error && !budget);
  const visibleValue = blockedCopy || (unavailable ? "额度异常" : budget?.availableCredits ?? "—");
  const accessibleState = blockedCopy
    ? `AI 生成受限：${blockedCopy}`
    : unavailable
      ? "AI 额度暂时无法读取，点击重试"
      : `刷新 AI 额度，当前可用 ${budget?.availableCredits ?? "未知"} 点`;

  return (
    <button
      type="button"
      onClick={onRefresh}
      disabled={loading}
      aria-label={accessibleState}
      aria-live={blockedCopy || unavailable ? "polite" : undefined}
      data-testid="generation-budget-strip"
      className={`flex h-6 w-fit items-center gap-1 rounded-full px-2 text-[9px] font-bold transition-colors disabled:cursor-wait ${
        blockedCopy
          ? "bg-amber-50 text-amber-700 ring-1 ring-amber-100"
          : unavailable
            ? "bg-rose-50 text-rose-600 ring-1 ring-rose-100"
            : "bg-slate-100 text-slate-500 hover:bg-slate-200"
      }`}
    >
      <Coins size={10} aria-hidden="true" />
      <span>AI</span>
      <span className={blockedCopy || unavailable ? "max-w-[9rem] truncate" : "font-extrabold text-slate-700"}>
        {visibleValue}
      </span>
      {loading && <RefreshCw size={9} aria-hidden="true" className="animate-spin" />}
    </button>
  );
}
