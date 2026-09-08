import { requirePlatformAdmin, type IdentityPrincipal } from "../context/account.ts";
import { capturePrivateReview, type PrivateOperationsRepository } from "../context/ai-private-operations.ts";
import { privateResultId } from "../context/ai-private-result.ts";
import { requireAgentScope } from "../context/creative-agent-submission.ts";

/** Reviewing a snapshot records human follow-up; it neither resolves the job nor grants content approval. */
export function createPrivateOperationsService(repository: PrivateOperationsRepository, scope: string) {
  const scopeHash = requireAgentScope(scope);
  const actor = (principal: IdentityPrincipal) => { requirePlatformAdmin(principal); return privateResultId(principal.accountId); };
  return Object.freeze({
    ownershipBlocks(principal: IdentityPrincipal, limit = 20, after: string | null = null) { return repository.ownershipBlocks(actor(principal), limit, after); },
    list(principal: IdentityPrincipal, limit = 20, after: string | null = null) { return repository.list(actor(principal), scopeHash, limit, after); },
    read(principal: IdentityPrincipal, id: string) { return repository.read(actor(principal), scopeHash, privateResultId(id)); },
    review(principal: IdentityPrincipal, id: string, key: string, revision: string, note: string) {
      const actorId = actor(principal), input = capturePrivateReview(id, key, revision, note);
      return repository.review(actorId, scopeHash, input.id, input.key, input.revision, input.note);
    },
  });
}
