import { createHash } from "node:crypto";
import type { DeletionClaim, ErasureCounts } from "./account-deletion-execution.ts";

export const DELETION_RECOVERY_FORMAT = "ido-logical-deletion-journal-v1";
export const DELETION_EXECUTOR_VERSION = "logical-erasure-0148-v1";
export type DeletionIdentity = Omit<Extract<DeletionClaim, { kind: "execute" }>, "kind">;
export type DeletionIntent = Readonly<DeletionIdentity & { format: typeof DELETION_RECOVERY_FORMAT;
  scope: string; executorVersion: typeof DELETION_EXECUTOR_VERSION; preparedAt: string }>;
export type DeletionCompletion = Readonly<{ completedAt: string; counts: ErasureCounts }>;
export type DeletionJournalEntry = Readonly<{ intent: DeletionIntent; completion: DeletionCompletion | null }>;
export type DeletionRecoveryCoverage = Readonly<{ format: "ido-deletion-coverage-v1"; id: string; scope: string; establishedAt: string }>;
/** Must come from the authenticated metadata for BOTH restored dump bytes, not operator-supplied booleans. */
export type DeletionBackupBinding = Readonly<{ coverageId: string; scope: string; snapshotStartedAt: string;
  appSha256: string; identitySha256: string }>;
export type DeletionJournalCheckpoint = Readonly<{ coverageId: string; scope: string; intents: number; completed: number; sha256: string }>;
export interface AccountDeletionJournal {
  checkpoint(): Promise<DeletionJournalCheckpoint>;
  /** Explicit installation action with all writers stopped; never automatically initialized by the worker. */
  initializeCoverage(): DeletionRecoveryCoverage;
  coverage(): DeletionRecoveryCoverage;
  pendingEntries(): Promise<readonly DeletionJournalEntry[]>;
  prepare(identity: DeletionIdentity): Promise<DeletionIntent>;
  complete(intent: DeletionIntent, completion: DeletionCompletion): Promise<void>;
  entries(): Promise<readonly DeletionJournalEntry[]>;
}
export interface AccountDeletionRecovery {
  journal: AccountDeletionJournal;
  /** Reads the committed DB event, including its original time. Null means not yet committed. */
  inspectCompletion(intent: DeletionIntent): Promise<DeletionCompletion | null>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
export function assertDeletionIdentity(value: DeletionIdentity): void {
  if (!uuid.test(value.requestId) || !uuid.test(value.userId)
    || (value.identityIssuer === null) !== (value.identitySubject === null)) throw Error("DELETION_JOURNAL_IDENTITY_INVALID");
  if (value.identityIssuer !== null) {
    const issuer = new URL(value.identityIssuer);
    if (issuer.protocol !== "https:" || issuer.username || issuer.password || issuer.search || issuer.hash
      || issuer.href !== value.identityIssuer || !value.identitySubject || !/^[A-Za-z0-9._:-]{1,255}$/u.test(value.identitySubject))
      throw Error("DELETION_JOURNAL_IDENTITY_INVALID");
  }
}
export function assertDeletionIntent(value: DeletionIntent): void {
  assertDeletionIdentity(value);
  if (value.format !== DELETION_RECOVERY_FORMAT || value.executorVersion !== DELETION_EXECUTOR_VERSION
    || !/^[a-f0-9]{64}$/u.test(value.scope) || !Number.isFinite(Date.parse(value.preparedAt))
    || new Date(value.preparedAt).toISOString() !== value.preparedAt) throw Error("DELETION_JOURNAL_INTENT_INVALID");
}
export function assertDeletionCompletion(value: DeletionCompletion): void {
  if (!Number.isFinite(Date.parse(value.completedAt)) || new Date(value.completedAt).toISOString() !== value.completedAt
    || !value.counts || typeof value.counts !== "object" || Array.isArray(value.counts)
    || Object.keys(value.counts).length > 100 || !Object.entries(value.counts).every(([key, n]) =>
      /^[a-zA-Z0-9_.]{1,100}$/u.test(key) && Number.isSafeInteger(n) && n >= 0)) throw Error("DELETION_JOURNAL_COMPLETION_INVALID");
}

export function assertDeletionRecoveryCoverage(value: DeletionRecoveryCoverage): void {
  if (!value || value.format !== "ido-deletion-coverage-v1" || !uuid.test(value.id) || !/^[a-f0-9]{64}$/u.test(value.scope)
    || !Number.isFinite(Date.parse(value.establishedAt)) || new Date(value.establishedAt).toISOString() !== value.establishedAt)
    throw Error("DELETION_RECOVERY_COVERAGE_INVALID");
}
export function assertDeletionBackupCoverage(coverage: DeletionRecoveryCoverage, backup: DeletionBackupBinding, scope: string): void {
  assertDeletionRecoveryCoverage(coverage);
  if (!backup || coverage.scope !== scope || backup.scope !== scope || backup.coverageId !== coverage.id
    || !/^[a-f0-9]{64}$/u.test(backup.appSha256) || !/^[a-f0-9]{64}$/u.test(backup.identitySha256)
    || !Number.isFinite(Date.parse(backup.snapshotStartedAt)) || new Date(backup.snapshotStartedAt).toISOString() !== backup.snapshotStartedAt
    || Date.parse(backup.snapshotStartedAt) < Date.parse(coverage.establishedAt)) throw Error("DELETION_REPLAY_BACKUP_OUTSIDE_COVERAGE");
}

/** The expected checkpoint must be kept separately and obtained from the latest pre-incident journal,
 * never regenerated from the restore candidate to claim freshness. It carries no plaintext identity. */
export function deletionJournalCheckpoint(coverage: DeletionRecoveryCoverage, entries: readonly DeletionJournalEntry[]): DeletionJournalCheckpoint {
  assertDeletionRecoveryCoverage(coverage);
  const canonical = [...entries].sort((a, b) => a.intent.requestId.localeCompare(b.intent.requestId)).map(({ intent, completion }) => {
    assertDeletionIntent(intent); if (completion !== null) assertDeletionCompletion(completion);
    if (intent.scope !== coverage.scope) throw Error("DELETION_JOURNAL_SCOPE_MISMATCH");
    return [intent.requestId, intent.userId, intent.identityIssuer, intent.identitySubject, intent.preparedAt, intent.executorVersion,
      completion === null ? null : [completion.completedAt, Object.entries(completion.counts).sort(([a], [b]) => a.localeCompare(b))]];
  });
  return Object.freeze({ coverageId: coverage.id, scope: coverage.scope, intents: entries.length,
    completed: entries.filter(entry => entry.completion !== null).length,
    sha256: createHash("sha256").update(JSON.stringify([coverage.format, coverage.id, coverage.scope, coverage.establishedAt, canonical])).digest("hex") });
}
export function assertDeletionJournalCheckpoint(coverage: DeletionRecoveryCoverage, entries: readonly DeletionJournalEntry[], expected: DeletionJournalCheckpoint): void {
  const actual = deletionJournalCheckpoint(coverage, entries);
  if (!expected || expected.coverageId !== actual.coverageId || expected.scope !== actual.scope || expected.intents !== actual.intents
    || expected.completed !== actual.completed || expected.sha256 !== actual.sha256) throw Error("DELETION_REPLAY_JOURNAL_CHECKPOINT_MISMATCH");
}
