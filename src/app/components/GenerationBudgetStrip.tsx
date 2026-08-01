import { Coins,RefreshCw } from "lucide-react";

import type { AiGenerationBudget } from "../features/ai/types";

const blockedCopy:Record<NonNullable<AiGenerationBudget["blockedReason"]>,string>={AI_CREDITS_INSUFFICIENT:"本周期额度不足",AI_DAILY_QUOTA_EXCEEDED:"今日生成次数已用完",AI_ACTIVE_LIMIT_EXCEEDED:"已有生成任务处理中"};

export function GenerationBudgetStrip({budget,loading,error,onRefresh}:{budget:AiGenerationBudget|null;loading:boolean;error:string;onRefresh:()=>void}){
  const blocked=budget?.blockedReason?blockedCopy[budget.blockedReason]:"",unavailable=Boolean(error&&!budget),value=blocked||(unavailable?"额度异常":budget?.availableCredits??"—");
  const label=blocked?`AI 生成受限：${blocked}`:unavailable?"AI 额度暂时无法读取，点击重试":`刷新 AI 额度，当前可用 ${budget?.availableCredits??"未知"} 点`;
  return <button type="button" onClick={onRefresh} disabled={loading} aria-label={label} aria-live={blocked||unavailable?"polite":undefined} data-testid="generation-budget-strip" className={`flex h-6 w-fit items-center gap-1 rounded-full px-2 text-[9px] font-bold transition-colors disabled:cursor-wait ${blocked?"bg-amber-50 text-amber-700 ring-1 ring-amber-100":unavailable?"bg-rose-50 text-rose-700 ring-1 ring-rose-100":"bg-slate-100 text-slate-500 hover:bg-slate-200"}`}><Coins size={10} aria-hidden="true"/><span>AI</span><span className={blocked||unavailable?"max-w-[9rem] truncate":"font-extrabold text-slate-700"}>{value}</span>{loading&&<RefreshCw size={9} aria-hidden="true" className="animate-spin"/>}</button>;
}
