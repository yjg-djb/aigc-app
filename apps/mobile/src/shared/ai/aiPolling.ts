import { MobileApiError } from "../../platform/network/apiError.ts";
import type { AiGenerationJob } from "./aiTypes.ts";

export const AI_POLL_DELAYS_MS = [1_000, 1_600, 2_500, 4_000, 6_500, 8_000] as const;

export function isAiGenerationTerminal(status: AiGenerationJob["status"]): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

export function nextAiPollDelay(attempt: number): number {
  const index = Math.min(Math.max(0, Math.trunc(attempt)), AI_POLL_DELAYS_MS.length - 1);
  return AI_POLL_DELAYS_MS[index]!;
}

export type AiPollOutcome =
  | { readonly status: "terminal"; readonly job: AiGenerationJob }
  | { readonly status: "paused"; readonly reason: "client-stopped" | "attempt-limit"; readonly job: AiGenerationJob };

export type AiPollOptions = {
  readonly initialJob: AiGenerationJob;
  readonly load: () => Promise<AiGenerationJob>;
  readonly wait: (delayMs: number) => Promise<void>;
  readonly signal: AbortSignal;
  readonly maximumPolls?: number;
  readonly onProgress?: (job: AiGenerationJob) => void;
};

function pollAuthorityInvalid(reason: string): never {
  throw new MobileApiError({
    kind: "protocol",
    code: "AI_GENERATION_POLL_AUTHORITY_INVALID",
    message: "AI 生成状态已失去连续性，请重新读取。",
    details: { reason },
  });
}

export function assertAiPollProgress(previous: AiGenerationJob, next: AiGenerationJob): AiGenerationJob {
  const immutable = previous.id === next.id
    && previous.createdAt === next.createdAt
    && previous.mode === next.mode
    && previous.model === next.model
    && previous.billing.estimatedCredits === next.billing.estimatedCredits
    && previous.billing.priceVersion === next.billing.priceVersion
    && previous.billing.failurePolicy === next.billing.failurePolicy;
  if (!immutable) pollAuthorityInvalid("identity");
  if (next.attemptCount < previous.attemptCount) pollAuthorityInvalid("attempt-regressed");
  if (new Date(next.updatedAt).getTime() < new Date(previous.updatedAt).getTime()) pollAuthorityInvalid("updated-at-regressed");
  if (previous.status === "cancelling" && next.status !== "cancelling" && next.status !== "cancelled") {
    pollAuthorityInvalid("cancellation-reversed");
  }
  if (isAiGenerationTerminal(previous.status)) {
    const unchanged = previous.status === next.status
      && previous.attemptCount === next.attemptCount
      && previous.imageUrl === next.imageUrl
      && previous.errorMessage === next.errorMessage
      && previous.retryable === next.retryable
      && previous.completedAt === next.completedAt;
    if (!unchanged) pollAuthorityInvalid("terminal-mutated");
  }
  return next;
}

export async function pollAiGeneration(options: AiPollOptions): Promise<AiPollOutcome> {
  let job = options.initialJob;
  if (options.signal.aborted) return { status: "paused", reason: "client-stopped", job };
  if (isAiGenerationTerminal(job.status)) return { status: "terminal", job };
  const requestedPolls = options.maximumPolls ?? 30;
  if (!Number.isFinite(requestedPolls)) pollAuthorityInvalid("poll-limit-invalid");
  const maximumPolls = Math.min(120, Math.max(1, Math.trunc(requestedPolls)));
  for (let attempt = 0; attempt < maximumPolls; attempt += 1) {
    if (options.signal.aborted) return { status: "paused", reason: "client-stopped", job };
    await options.wait(nextAiPollDelay(attempt));
    if (options.signal.aborted) return { status: "paused", reason: "client-stopped", job };
    const loaded = await options.load();
    if (options.signal.aborted) return { status: "paused", reason: "client-stopped", job };
    job = assertAiPollProgress(job, loaded);
    options.onProgress?.(job);
    if (isAiGenerationTerminal(job.status)) return { status: "terminal", job };
  }
  return { status: "paused", reason: "attempt-limit", job };
}
