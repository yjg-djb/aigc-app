import { MobileApiError } from "../../platform/network/apiError.ts";
import { assertAiPollProgress } from "./aiPolling.ts";
import type { AiDesignSession } from "./aiTypes.ts";
import type { AiTaskFailure } from "./aiTaskState.ts";

export type AiDesignDraftState = {
  readonly phase: "idle" | "reading" | "writing" | "ready" | "unconfirmed" | "conflict" | "unavailable";
  readonly sessionId: string | null;
  readonly session: AiDesignSession | null;
  readonly pending: { readonly operation: "create" | "intent"; readonly key: string; readonly expectedVersion: number | null } | null;
  readonly canRetryUnconfirmed: boolean;
  readonly canUseLatestVersion: boolean;
  readonly lastResolution: "receipt-verified" | "creation-lookup-verified" | "using-latest-authority" | null;
  readonly failure: AiTaskFailure | null;
};

export const initialAiDesignDraftState: AiDesignDraftState = {
  phase: "idle", sessionId: null, session: null, pending: null, canRetryUnconfirmed: false,
  canUseLatestVersion: false, lastResolution: null, failure: null,
};

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  const record = value as Readonly<Record<string, unknown>>;
  return Object.fromEntries(Object.keys(record).sort().map(key => [key, canonical(record[key])]));
}
function same(left: unknown, right: unknown): boolean { return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right)); }
function invalid(reason: string): never {
  throw new MobileApiError({ kind: "protocol", code: "AI_DESIGN_DRAFT_AUTHORITY_INVALID", message: "设计会话状态发生冲突，请重新读取。", details: { reason } });
}

export function assertAiDesignDraftProgress(previous: AiDesignSession | null, next: AiDesignSession): void {
  if (!Number.isSafeInteger(next.version) || next.version < 1 || Date.parse(next.updatedAt) < Date.parse(next.createdAt)) invalid("version-or-time");
  if (!previous) return;
  if (previous.id !== next.id || previous.createdAt !== next.createdAt || !same(previous.template, next.template)
    || !same(previous.manufacturingProfile, next.manufacturingProfile)) invalid("identity");
  if (next.version < previous.version || Date.parse(next.updatedAt) < Date.parse(previous.updatedAt)) invalid("regression");
  if (next.version === previous.version) {
    const { generationJob: beforeJob, ...before } = previous;
    const { generationJob: afterJob, ...after } = next;
    if (!same(before, after)) invalid("same-version-mutated");
    if (beforeJob && afterJob) assertAiPollProgress(beforeJob, afterJob);
    else if (beforeJob !== afterJob) invalid("same-version-job-changed");
  }
}

export function canEditAiDesignDraft(session: AiDesignSession | null): boolean {
  return session !== null && session.status === "active" && (session.stage === "intent" || session.stage === "strategy_generation")
    && session.generationJob === null && Object.keys(session.finalDesign).length === 0;
}
