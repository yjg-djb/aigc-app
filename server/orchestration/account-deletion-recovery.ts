import { assertDeletionBackupCoverage, assertDeletionJournalCheckpoint, type DeletionJournalCheckpoint, assertDeletionIntent, type DeletionBackupBinding, type DeletionRecoveryCoverage, type DeletionJournalEntry, type DeletionIntent } from "../context/account-deletion-recovery.ts";

/** No admission-opening operation exists here. Pending durable intents are replayed as well:
 * an interrupted irreversible deletion must not turn into an active restored account.
 * Identity service removal must use the reviewed admin integration against the isolated realm.
 */
export async function replayAccountDeletions(options: {
  entries: readonly DeletionJournalEntry[]; scope: string; issuer: string;
  coverage: DeletionRecoveryCoverage; backup: DeletionBackupBinding;
  /** Latest authenticated checkpoint from independent custody; do not derive it from these candidate entries. */
  checkpoint: DeletionJournalCheckpoint;
  assertIsolation(): Promise<void>;
  prepare(intent: DeletionIntent): Promise<"execute" | "completed" | "absent">;
  removeIdentity(subject: string): Promise<"removed" | "absent">;
  erase(requestId: string, userId: string): Promise<unknown>;
  verify(intent: DeletionIntent): Promise<void>;
}) {
  await options.assertIsolation();
  assertDeletionBackupCoverage(options.coverage, options.backup, options.scope);
  // Validate the entire set before the first irreversible action.
  const requests = new Set<string>(), users = new Set<string>();
  for (const { intent } of options.entries) {
    assertDeletionIntent(intent);
    if (intent.scope !== options.scope || (intent.identityIssuer !== null && intent.identityIssuer !== options.issuer)
      || requests.has(intent.requestId) || users.has(intent.userId)) throw Error("DELETION_REPLAY_SCOPE_CONFLICT");
    requests.add(intent.requestId); users.add(intent.userId);
  }
  assertDeletionJournalCheckpoint(options.coverage, options.entries, options.checkpoint);
  let replayed = 0;
  for (const { intent } of options.entries) {
    await options.assertIsolation();
    const state = await options.prepare(intent);
    // Even a completed/absent app row must not retain an identity from the separately restored identity backup.
    if (intent.identitySubject !== null) {
      const removed = await options.removeIdentity(intent.identitySubject);
      if (removed !== "removed" && removed !== "absent") throw Error("DELETION_REPLAY_IDENTITY_UNCONFIRMED");
    }
    if (state === "execute") await options.erase(intent.requestId, intent.userId);
    await options.verify(intent); replayed += 1;
  }
  await options.assertIsolation();
  return Object.freeze({ replayed, admissionOpened: false, automaticDatabaseRollback: false });
}
