import { isMobileApiError } from "../../platform/network/apiError.ts";
import type { AiGenerationJob } from "./aiTypes.ts";

export type AiTaskFailure = {
  readonly kind: "offline" | "timeout" | "authentication" | "conflict" | "unconfirmed" | "rejected";
  readonly code: string;
  readonly message: string;
  readonly traceId: string | null;
  readonly recovery: "read" | "same-key" | "sign-in" | "none";
};

export type AiTaskState = {
  readonly phase: "idle" | "submitting" | "reading" | "observing" | "paused" | "terminal" | "unavailable";
  readonly generationId: string | null;
  /** Last verified server fact; a paused observer never changes its job status. */
  readonly job: AiGenerationJob | null;
  readonly pendingOperation: "create" | "cancel" | null;
  readonly canRetryUnconfirmed: boolean;
  readonly pauseReason: "client-stopped" | "attempt-limit" | "error" | null;
  readonly failure: AiTaskFailure | null;
};

export const initialAiTaskState: AiTaskState = {
  phase: "idle", generationId: null, job: null, pendingOperation: null, canRetryUnconfirmed: false, pauseReason: null, failure: null,
};

export function classifyAiTaskFailure(error: unknown, writing: boolean): AiTaskFailure {
  const api = isMobileApiError(error) ? error : null;
  const evidence = { code: api?.code ?? "AI_TASK_UNCONFIRMED", traceId: api?.traceId ?? null };
  if (api?.kind === "authentication" || api?.status === 401) {
    return { ...evidence, kind: "authentication", message: "请重新验证账号后读取任务状态。", recovery: "sign-in" };
  }
  if (api?.status === 409) {
    return { ...evidence, kind: "conflict", message: "任务已发生变化，请先重新读取；当前操作尚未确认。", recovery: "read" };
  }
  if (api?.kind === "configuration" || (api?.status !== null && api?.status !== undefined && api.status >= 400 && api.status < 500 && api.status !== 408)) {
    return { ...evidence, kind: "rejected", message: "当前请求未能确认任务，请核对任务和服务状态。", recovery: "none" };
  }
  const kind = api?.kind === "network" ? "offline" : api?.kind === "timeout" || api?.status === 408 ? "timeout" : "unconfirmed";
  return {
    ...evidence, kind,
    message: kind === "offline" ? "网络连接中断，服务端任务状态尚未确认。"
      : kind === "timeout" ? "本次等待已超时，服务端任务可能仍在执行。" : "尚未确认操作结果，请重新读取任务。",
    recovery: writing ? "same-key" : "read",
  };
}
