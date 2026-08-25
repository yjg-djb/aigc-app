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
  readonly signal?: AbortSignal;
  readonly maximumPolls?: number;
};

export async function pollAiGeneration(options: AiPollOptions): Promise<AiPollOutcome> {
  let job = options.initialJob;
  if (isAiGenerationTerminal(job.status)) return { status: "terminal", job };
  const maximumPolls = Math.min(120, Math.max(1, Math.trunc(options.maximumPolls ?? 30)));
  for (let attempt = 0; attempt < maximumPolls; attempt += 1) {
    if (options.signal?.aborted) return { status: "paused", reason: "client-stopped", job };
    await options.wait(nextAiPollDelay(attempt));
    if (options.signal?.aborted) return { status: "paused", reason: "client-stopped", job };
    job = await options.load();
    if (isAiGenerationTerminal(job.status)) return { status: "terminal", job };
  }
  return { status: "paused", reason: "attempt-limit", job };
}
