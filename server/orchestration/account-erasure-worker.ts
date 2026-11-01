import { AccountErasureError, type AccountDataEraser, type AccountIdentityEraser, type AccountErasureClaim, type AccountErasureRepository, type AccountErasurePhaseOutcome } from "../context/account-erasure.ts";

const failureCode = (cause: unknown) => cause instanceof AccountErasureError && /^ACCOUNT_ERASURE_[A-Z_]{1,100}$/u.test(cause.code)
  ? cause.code : "ACCOUNT_ERASURE_STEP_UNCONFIRMED";

/** One bounded step per invocation. Required adapters have no mock/default implementation. Not auto-started by API boot. */
export function createAccountErasureWorker(dependencies: {
  readonly repository: AccountErasureRepository;
  readonly data: AccountDataEraser;
  readonly identity: AccountIdentityEraser;
  /** Independent of the business database and its restores. No default/no-op in production. */
  readonly journal: {
    accept(work: { readonly requestId: string; readonly userId: string; readonly identity:AccountErasureClaim["identity"] }): Promise<void>;
    complete(work: { readonly requestId: string; readonly userId: string }): Promise<void>;
  };
}) {
  return {
    async runOnce(external: AbortSignal) {
      external.throwIfAborted();
      let claim: AccountErasureClaim | null;
      try { claim = await dependencies.repository.claim(); }
      catch (cause) { return { status: "attention_required" as const, step: "prepare" as const, code: failureCode(cause) }; }
      if (!claim) return { status: "idle" as const };
      const signal = AbortSignal.any([external, AbortSignal.timeout(60_000)]);
      try {
        await dependencies.repository.assertClaim(claim);
        // Persist the accepted request before any irreversible external or database erasure.
        const journalWork = { requestId: claim.requestId, userId: claim.userId };
        await dependencies.journal.accept({...journalWork,identity:claim.identity});
        const preparation = await dependencies.data.preflight(claim, signal);
        if (preparation !== undefined) {
          if (preparation?.outcome !== "pending") throw new AccountErasureError("ACCOUNT_ERASURE_PREFLIGHT_UNCONFIRMED");
          const when = Date.parse(preparation.nextCheckAt), now = Date.now();
          if (!Number.isFinite(when) || when < now || when > now + 86_400_000) throw new AccountErasureError("ACCOUNT_ERASURE_NEXT_CHECK_INVALID");
          signal.throwIfAborted();
          await dependencies.repository.assertClaim(claim);
          await dependencies.repository.defer(claim, preparation.nextCheckAt);
          return { status: "step_pending" as const, step: claim.nextStep, nextCheckAt: preparation.nextCheckAt };
        }
        await dependencies.repository.assertClaim(claim);
        signal.throwIfAborted();
        let outcome: AccountErasurePhaseOutcome;
        if (claim.nextStep === "private_data") outcome = await dependencies.data.erasePrivateData(claim, signal);
        else if (claim.nextStep === "identity") {
          const result = await dependencies.identity.erase(claim.identity, signal);
          if (result?.outcome !== "absence_observed") throw new AccountErasureError("ACCOUNT_ERASURE_IDENTITY_UNCONFIRMED");
          outcome = { outcome: "complete" };
        } else if (claim.nextStep === "database") outcome = await dependencies.data.eraseDatabase(claim, signal);
        else throw new AccountErasureError("ACCOUNT_ERASURE_STEP_INVALID");
        signal.throwIfAborted();
        if (outcome?.outcome === "pending") {
          if (!Number.isFinite(Date.parse(outcome.nextCheckAt)) || Date.parse(outcome.nextCheckAt)<Date.now() || Date.parse(outcome.nextCheckAt)>Date.now()+86_400_000) throw new AccountErasureError("ACCOUNT_ERASURE_NEXT_CHECK_INVALID");
          await dependencies.repository.defer(claim, outcome.nextCheckAt);
          return { status: "step_pending" as const, step: claim.nextStep, nextCheckAt: outcome.nextCheckAt };
        }
        if (outcome?.outcome !== "complete") throw new AccountErasureError("ACCOUNT_ERASURE_PHASE_UNCONFIRMED");
        await dependencies.repository.advance(claim);
        // The final tombstone is committed first. A failed journal seal leaves durable acceptance
        // requiring restore replay; NEVER undo a completed job or silently claim a successful seal.
        if (claim.nextStep === "database") {
          try { await dependencies.journal.complete(journalWork); }
          catch { return { status: "completion_record_pending" as const, step: "database" as const,
            code: "ACCOUNT_ERASURE_JOURNAL_SEAL_UNCONFIRMED" }; }
        }
        return { status: "step_completed" as const, step: claim.nextStep };
      } catch (cause) {
        const code = failureCode(cause);
        try { await dependencies.repository.fail(claim, code); }
        catch { return { status: "attention_required" as const, step: claim.nextStep,
          code: "ACCOUNT_ERASURE_CLAIM_UNCONFIRMED" }; }
        return { status: "attention_required" as const, step: claim.nextStep, code };
      }
    },
  };
}
