import type { AgentSubmissionRepository, AgentSubmissionPort } from "../context/creative-agent-submission.ts";
import { requireAgentScope } from "../context/creative-agent-submission.ts";
import type { AgentPrivateArtifactPort, AgentPrivateReviewPort, AgentPrivateReceiptRepository } from "../context/creative-agent-private-result.ts";
import type { PrivatePublicationRepository } from "../context/ai-private-publication.ts";
import type { PrivateResultRepository, PrivateResultStore } from "../context/ai-private-result.ts";
import { privateResultError } from "../context/ai-private-result.ts";
import type { PrivateCleanupRepository, PrivateObjectCleaner } from "../context/ai-private-cleanup.ts";
import type { PrivateRecoveryRepository } from "../context/ai-private-recovery.ts";
import { requireAiWorkerId } from "../context/ai-generation.ts";
import { createCreativeAgentSubmissionService } from "./creative-agent-submission-service.ts";
import { createCreativeAgentPrivateResultService } from "./creative-agent-private-result-service.ts";
import { createPrivatePublicationService } from "./ai-private-publication-service.ts";
import { createPrivateResultService } from "./ai-private-result-service.ts";
import { createPrivateCleanupService } from "./ai-private-cleanup-service.ts";
import { createPrivateRecoveryService } from "./ai-private-recovery-service.ts";

/** No environment defaults, binary/native changes or main-worker registration. Caller owns one original storage instance. */
export function createAiPrivateCandidate(repositories: {
  readonly submissions: AgentSubmissionRepository; readonly receipts: AgentPrivateReceiptRepository;
  readonly publications: PrivatePublicationRepository; readonly results: PrivateResultRepository;
  readonly recovery: PrivateRecoveryRepository; readonly cleanup: PrivateCleanupRepository;
}, ports: {
  readonly agent: AgentSubmissionPort; readonly artifacts: AgentPrivateArtifactPort; readonly review: AgentPrivateReviewPort;
  readonly storage: PrivateResultStore & PrivateObjectCleaner;
}, options: { readonly workerId: string }) {
  const workerId = requireAiWorkerId(options.workerId), scopeHash = requireAgentScope(ports.agent.submissionScope);
  if (requireAgentScope(ports.artifacts.scopeHash) !== scopeHash) throw privateResultError("AI_PRIVATE_CANDIDATE_SCOPE_CONFLICT", 500);
  const submissions = createCreativeAgentSubmissionService(repositories.submissions, ports.agent);
  const publication = createPrivatePublicationService(repositories.publications, ports.storage);
  const bridge = createCreativeAgentPrivateResultService({ submissions, artifacts: ports.artifacts, review: ports.review, receipts: repositories.receipts, publication });
  const recovery = createPrivateRecoveryService(repositories.recovery, submissions, bridge, { scopeHash, workerId });
  const cleanup = createPrivateCleanupService(repositories.cleanup, ports.storage);
  let running = false;
  return Object.freeze({
    results: createPrivateResultService(repositories.results, ports.storage),
    scheduler: Object.freeze({
      async runOnce(signal?: AbortSignal) {
        signal?.throwIfAborted();
        if (running) throw privateResultError("AI_PRIVATE_SCHEDULER_BUSY", 409);
        running = true;
        try {
          // Independent bounded lanes: a failed Agent read must not starve due object cleanup.
          const [recovered, cleaned] = await Promise.allSettled([recovery.runOnce(signal), cleanup.processNext(workerId, 120, signal)]);
          const failures = [recovered, cleaned].filter((r): r is PromiseRejectedResult => r.status === "rejected");
          if (failures.length) throw new AggregateError(failures.map(r => r.reason), "Private candidate tick incomplete");
          if (recovered.status !== "fulfilled" || cleaned.status !== "fulfilled") throw privateResultError("AI_PRIVATE_SCHEDULER_INVALID", 500);
          return { recovery: recovered.value, cleanup: { status: cleaned.value ? "absence_observed" as const : "idle" as const } };
        } finally { running = false; }
      },
    }),
  });
}
