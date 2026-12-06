import type { AccountDeletionRecovery } from "../context/account-deletion-recovery.ts";
import { ACCOUNT_DELETION_EXECUTION, type DeletionClaim, type ErasureCounts } from "../context/account-deletion-execution.ts";

export type AccountDeletionEvent =
  | { code: "ACCOUNT_DELETION_COMPLETED"; requestId: string; identity: "removed" | "absent" | "unlinked"; counts: ErasureCounts }
  | { code: "ACCOUNT_DELETION_BLOCKED"; requestId: string; blockers: readonly string[] }
  | { code: "ACCOUNT_DELETION_DEFERRED"; requestId: string; reason: "display_tasks_pending" }
  | { code: "ACCOUNT_DELETION_FAILED"; requestId: string | null; reason: string };

/** Owned by the API lifecycle, like the sign-in retention worker. Each due request: claim (re-checks blockers and
 * marks executing) -> remove the login identity -> erase account data in one transaction. Every step is repeatable,
 * so a failure is retried on the next pass from the recorded `executing` state; it never leaves a half-active account.
 */
export function createAccountDeletionWorker(options: {
  claim: () => Promise<DeletionClaim>;
  erase: (requestId: string, userId: string) => Promise<ErasureCounts>;
  defer: (requestId: string) => Promise<void>;
  /** The consumer realm issuer; a profile linked to any other issuer is never guessed at. */
  issuer: string;
  report: (event: AccountDeletionEvent) => void;
  /** Must be installed before a production restore can guarantee no account resurrection. */
  recovery?: AccountDeletionRecovery;
  intervalMs?: number;
  maxPerPass?: number;
} & ({ removeForRequest: (requestId:string,userId:string)=>Promise<"removed"|"absent"|"unlinked"> } | { removeIdentity: (subject:string)=>Promise<"removed"|"absent"> })) {
  const intervalMs = options.intervalMs ?? ACCOUNT_DELETION_EXECUTION.intervalMs, maxPerPass = options.maxPerPass ?? 20;
  let timer: ReturnType<typeof setTimeout> | null = null, running: Promise<void> | null = null;
  let started = false, stopped = false, lastResult: "not-run" | "idle" | "worked" | "failed" = "not-run", completed = 0;
  function emit(event: AccountDeletionEvent) {
    try { options.report(event); } catch { process.emitWarning("Account deletion reporting failed", { code: "ACCOUNT_DELETION_REPORT_FAILED" }); }
  }
  const reason = (error: unknown) => {
    const value = error instanceof Error ? error.message : "";
    return /^[A-Z0-9_]{1,80}$/u.test(value) ? value : "ACCOUNT_DELETION_STEP_FAILED";  // Never forward driver/provider text.
  };
  async function executeOne(claim: Extract<DeletionClaim, { kind: "execute" }>) {
    if ((claim.identitySubject !== null || claim.identityIssuer !== null)
      && (claim.identityIssuer !== options.issuer || claim.identitySubject === null)) throw Error("ACCOUNT_DELETION_IDENTITY_ISSUER_MISMATCH");
    const intent = options.recovery ? await options.recovery.journal.prepare(claim) : null;
    let identity: "removed" | "absent" | "unlinked" = "unlinked";
    if ("removeForRequest" in options) {
      identity=await options.removeForRequest(claim.requestId,claim.userId);
    } else if (claim.identitySubject !== null) {
      identity=await options.removeIdentity(claim.identitySubject);
    }
    const counts = await options.erase(claim.requestId, claim.userId);
    if (intent && options.recovery) {
      const fact = await options.recovery.inspectCompletion(intent);
      if (!fact) throw Error("DELETION_JOURNAL_COMPLETION_UNCONFIRMED");
      await options.recovery.journal.complete(intent, fact);
    }
    completed += 1;
    emit({ code: "ACCOUNT_DELETION_COMPLETED", requestId: claim.requestId, identity, counts });
  }
  async function pass() {
    let worked = false;
    if (options.recovery) {
      try {
        for (const { intent, completion } of await options.recovery.journal.pendingEntries()) {
          if (completion !== null) continue;
          const fact = await options.recovery.inspectCompletion(intent);
          if (fact) { await options.recovery.journal.complete(intent, fact); worked = true; }
        }
      } catch (error) {
        lastResult = "failed"; emit({ code: "ACCOUNT_DELETION_FAILED", requestId: null, reason: reason(error) }); return;
      }
    }
    for (let index = 0; index < maxPerPass && !stopped; index += 1) {
      let claim: DeletionClaim;
      try { claim = await options.claim(); }
      catch (error) { lastResult = "failed"; emit({ code: "ACCOUNT_DELETION_FAILED", requestId: null, reason: reason(error) }); return; }
      if (claim.kind === "none" || claim.kind === "busy") break;
      worked = true;
      if (claim.kind === "blocked") { emit({ code: "ACCOUNT_DELETION_BLOCKED", requestId: claim.requestId, blockers: claim.blockers }); continue; }
      if (claim.kind === "deferred") { emit({ code: "ACCOUNT_DELETION_DEFERRED", requestId: claim.requestId, reason: claim.reason }); continue; }
      try { await executeOne(claim); }
      catch (error) {
        lastResult = "failed";
        emit({ code: "ACCOUNT_DELETION_FAILED", requestId: claim.requestId, reason: reason(error) });
        try { await options.defer(claim.requestId); } catch { /* Next pass retries from the same recorded state. */ }
        return;
      }
    }
    lastResult = worked ? "worked" : "idle";
  }
  let lastFinishedAt = 0;
  function tick() {
    if (stopped || running) return;
    running = pass().finally(() => {
      lastFinishedAt = Date.now();
      running = null;
      if (!stopped) { timer = setTimeout(tick, intervalMs); (timer as unknown as { unref?: () => void }).unref?.(); }
    });
  }
  return Object.freeze({
    start() { if (!started && !stopped) { started = true; tick(); } },
    async stop() { stopped = true; if (timer) { clearTimeout(timer); timer = null; } await running; },
    snapshot: () => ({ recoveryJournalConfigured: Boolean(options.recovery), started, stopped, running: Boolean(running), lastResult, lastFinishedAt, completed }),
    /** Accept new requests only while the executor runs and its last pass did not fail. */
    available: () => started && !stopped && lastResult !== "failed",
  });
}
