import { AccountErasureError, type AccountDataEraser, type AccountIdentityEraser, type AccountErasureClaim, type AccountErasureRepository, type AccountErasurePhaseOutcome } from "../context/account-erasure.ts";

const failureCode = (cause: unknown) => cause instanceof AccountErasureError && /^ACCOUNT_ERASURE_[A-Z_]{1,100}$/u.test(cause.code)
  ? cause.code : "ACCOUNT_ERASURE_STEP_UNCONFIRMED";

/** One bounded step per invocation. Required adapters have no mock/default implementation. Not auto-started by API boot. */
export function createAccountErasureWorker(dependencies: {
  readonly repository: AccountErasureRepository;
  readonly data: AccountDataEraser;
  readonly identity: AccountIdentityEraser;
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
        await dependencies.data.preflight(claim, signal);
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
          if (!Number.isFinite(Date.parse(outcome.nextCheckAt))) throw new AccountErasureError("ACCOUNT_ERASURE_NEXT_CHECK_INVALID");
          await dependencies.repository.defer(claim, outcome.nextCheckAt);
          return { status: "step_pending" as const, step: claim.nextStep, nextCheckAt: outcome.nextCheckAt };
        }
        if (outcome?.outcome !== "complete") throw new AccountErasureError("ACCOUNT_ERASURE_PHASE_UNCONFIRMED");
        await dependencies.repository.advance(claim);
        return { status: "step_completed" as const, step: claim.nextStep };
      } catch (cause) {
        const code = failureCode(cause);
        await dependencies.repository.fail(claim, code);
        return { status: "attention_required" as const, step: claim.nextStep, code };
      }
    },
  };
}
