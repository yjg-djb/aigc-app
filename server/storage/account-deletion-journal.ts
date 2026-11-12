import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { type Stats, constants, closeSync, fstatSync, fsyncSync, linkSync, lstatSync, openSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
import { assertDeletionCompletion, assertDeletionIdentity, assertDeletionIntent, assertDeletionRecoveryCoverage, deletionJournalCheckpoint, DELETION_EXECUTOR_VERSION,
  DELETION_RECOVERY_FORMAT, type AccountDeletionJournal, type DeletionCompletion, type DeletionIdentity,
  type DeletionIntent, type DeletionJournalEntry, type DeletionRecoveryCoverage } from "../context/account-deletion-recovery.ts";

const MAX = 32_768;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const sameIdentity = (a: DeletionIdentity, b: DeletionIdentity) => a.requestId === b.requestId && a.userId === b.userId
  && a.identityIssuer === b.identityIssuer && a.identitySubject === b.identitySubject;
/** The directory is a separately backed-up, private Linux mount OUTSIDE both PostgreSQL volumes.
 * The owner creates it; this module never accepts a key path, initializes storage or rotates/deletes records.
 * Each record is authenticated/encrypted, immutable and file-fsync+directory-fsync durable before return.
 * A pending intent is an irreversible deletion decision, not a claim that erasure already completed.
 */
export function createAccountDeletionJournal(options: { directory: string; key: Uint8Array; scope: string;
  now?: () => Date }): AccountDeletionJournal {
  if (process.platform === "win32" || !isAbsolute(options.directory) || resolve(options.directory) !== options.directory
    || options.key.byteLength !== 32 || !/^[a-f0-9]{64}$/u.test(options.scope)) throw Error("DELETION_JOURNAL_CONFIGURATION_INVALID");
  const directory = options.directory, key = Buffer.from(options.key), scope = options.scope;
  const checkDirectory = () => {
    let part = directory;
    for (;;) {
      const info = lstatSync(part);
      if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o022) !== 0)
        throw Error("DELETION_JOURNAL_DIRECTORY_UNSAFE");
      if (part === directory && (info.uid !== process.getuid?.() || (info.mode & 0o777) !== 0o700))
        throw Error("DELETION_JOURNAL_DIRECTORY_UNSAFE");
      if (part === parse(part).root) break;
      part = dirname(part);
    }
  };
  checkDirectory();
  const syncDirectory = () => { const fd = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try { fsyncSync(fd); } finally { closeSync(fd); } };
  // A crash between link(temp, target) and unlink(temp) is an incomplete publish, not a second owner.
  // Recover only after the target ciphertext passed AEAD authentication for its exact request/stage.
  function settlePublishedLink(fd: number, target: string): void {
    checkDirectory();
    const opened = fstatSync(fd), current = lstatSync(target);
    const same = (info: Stats) => info.isFile() && !info.isSymbolicLink()
      && info.dev === opened.dev && info.ino === opened.ino && info.uid === opened.uid && (info.mode & 0o777) === 0o400;
    if (!same(current)) throw Error("DELETION_JOURNAL_RECORD_UNSAFE");
    if (opened.nlink === 1) return; // The original publisher may already have finished the unlink.
    if (opened.nlink !== 2) throw Error("DELETION_JOURNAL_RECORD_UNSAFE");
    const candidates = readdirSync(directory).filter(name => /^\.pending-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(name)).filter(name => {
      try { return same(lstatSync(join(directory, name))); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
    });
    if (candidates.length !== 1) throw Error("DELETION_JOURNAL_RECORD_UNSAFE");
    const pending = join(directory, candidates[0]!);
    if (!same(lstatSync(pending)) || !same(lstatSync(target)) || fstatSync(fd).nlink !== 2) throw Error("DELETION_JOURNAL_RECORD_UNSAFE");
    try { unlinkSync(pending); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT" || fstatSync(fd).nlink !== 1) throw error; }
    syncDirectory();
    if (fstatSync(fd).nlink !== 1 || !same(lstatSync(target))) throw Error("DELETION_JOURNAL_RECORD_UNSAFE");
  }
  function read(requestId: string, stage: "intent" | "completed" | "coverage"): unknown | null {
    checkDirectory();
    let fd: number;
    try { fd = openSync(join(directory, `${requestId}.${stage}`), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.uid !== process.getuid?.() || (info.nlink !== 1 && info.nlink !== 2) || (info.mode & 0o777) !== 0o400
        || info.size < 29 || info.size > MAX) throw Error("DELETION_JOURNAL_RECORD_UNSAFE");
      const value = readFileSync(fd), decipher = createDecipheriv("aes-256-gcm", key, value.subarray(0, 12));
      decipher.setAAD(Buffer.from(`${DELETION_RECOVERY_FORMAT}:${scope}:${requestId}:${stage}`));
      decipher.setAuthTag(value.subarray(12, 28));
      const decoded: unknown = JSON.parse(Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString("utf8"));
      if (info.nlink === 2) settlePublishedLink(fd, join(directory, `${requestId}.${stage}`));
      return decoded;
    } catch (cause) { throw Error("DELETION_JOURNAL_READ_FAILED", { cause }); } finally { closeSync(fd); }
  }
  function write(requestId: string, stage: "intent" | "completed" | "coverage", value: unknown): void {
    checkDirectory();
    const plain = Buffer.from(JSON.stringify(value));
    if (plain.length > MAX - 28) throw Error("DELETION_JOURNAL_RECORD_TOO_LARGE");
    const nonce = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.from(`${DELETION_RECOVERY_FORMAT}:${scope}:${requestId}:${stage}`));
    const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
    const temp = join(directory, `.pending-${randomUUID()}`), target = join(directory, `${requestId}.${stage}`);
    const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o400);
    try { writeFileSync(fd, Buffer.concat([nonce, cipher.getAuthTag(), ciphertext])); fsyncSync(fd); } finally { closeSync(fd); }
    try { linkSync(temp, target); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    finally { unlinkSync(temp); }
    syncDirectory();
  }
  const intentFor = (requestId: string) => {
    const intent = read(requestId, "intent") as DeletionIntent | null;
    if (!intent) throw Error("DELETION_JOURNAL_INTENT_MISSING");
    assertDeletionIntent(intent);
    if (intent.scope !== scope || intent.requestId !== requestId) throw Error("DELETION_JOURNAL_SCOPE_MISMATCH");
    return intent;
  };
  const completionFor = (intent: DeletionIntent) => {
    const record = read(intent.requestId, "completed") as { intentSha256: string; completion: DeletionCompletion } | null;
    if (record === null) return null;
    if (record.intentSha256 !== hash(intent)) throw Error("DELETION_JOURNAL_COMPLETION_CONFLICT");
    assertDeletionCompletion(record.completion); return record.completion;
  };
  const coverage = (): DeletionRecoveryCoverage => {
    const value = read("baseline", "coverage") as DeletionRecoveryCoverage | null;
    if (!value) throw Error("DELETION_RECOVERY_BASELINE_REQUIRED");
    assertDeletionRecoveryCoverage(value);
    if (value.scope !== scope) throw Error("DELETION_JOURNAL_SCOPE_MISMATCH");
    return value;
  };
  const revision = () => { const info = lstatSync(directory, { bigint: true }); return `${info.ctimeNs}:${info.mtimeNs}`; };
  let pendingCache: { revision: string; values: readonly DeletionJournalEntry[] } | null = null;
  const entries = async (): Promise<readonly DeletionJournalEntry[]> => {
    checkDirectory(); coverage(); const names = readdirSync(directory);
    if (names.length > 200_000 || names.some(name => !/^(?:baseline\.coverage|[a-f0-9-]{36}\.(?:intent|completed)|\.pending-[a-f0-9-]{36})$/u.test(name)))
      throw Error("DELETION_JOURNAL_DIRECTORY_CONTENT_INVALID");
    const ids = [...new Set(names.filter(name => name !== "baseline.coverage" && !name.startsWith(".pending-")).map(name => name.split(".")[0]!))].sort();
    return Object.freeze(ids.map(id => { const intent = intentFor(id); return Object.freeze({ intent, completion: completionFor(intent) }); }));
  };
  return Object.freeze({
    initializeCoverage() {
      checkDirectory();
      if (read("baseline", "coverage") !== null) return coverage();
      if (readdirSync(directory).length !== 0) throw Error("DELETION_RECOVERY_BASELINE_REQUIRES_EMPTY_JOURNAL");
      const value: DeletionRecoveryCoverage = { format: "ido-deletion-coverage-v1", id: randomUUID(), scope,
        establishedAt: (options.now?.() ?? new Date()).toISOString() };
      assertDeletionRecoveryCoverage(value); write("baseline", "coverage", value); return coverage();
    },
    coverage,
    entries,
    async checkpoint() { return deletionJournalCheckpoint(coverage(), await entries()); },
    async pendingEntries(): Promise<readonly DeletionJournalEntry[]> {
      checkDirectory(); coverage(); const before = revision();
      if (pendingCache?.revision === before) return pendingCache.values;
      const values = Object.freeze((await entries()).filter(entry => entry.completion === null));
      if (revision() !== before) throw Error("DELETION_JOURNAL_CHANGED_DURING_SCAN");
      pendingCache = { revision: before, values }; return values;
    },
    async prepare(identity: DeletionIdentity) {
      coverage(); pendingCache = null; assertDeletionIdentity(identity);
      const desired: DeletionIntent = { format: DELETION_RECOVERY_FORMAT, scope, executorVersion: DELETION_EXECUTOR_VERSION,
        requestId: identity.requestId, userId: identity.userId, identityIssuer: identity.identityIssuer,
        identitySubject: identity.identitySubject, preparedAt: (options.now?.() ?? new Date()).toISOString() };
      assertDeletionIntent(desired); write(identity.requestId, "intent", desired);
      const actual = intentFor(identity.requestId);
      if (!sameIdentity(actual, desired)) throw Error("DELETION_JOURNAL_IDENTITY_CONFLICT");
      return actual;
    },
    async complete(intent: DeletionIntent, completion: DeletionCompletion) {
      pendingCache = null; assertDeletionIntent(intent); assertDeletionCompletion(completion);
      const original = intentFor(intent.requestId);
      if (hash(original) !== hash(intent)) throw Error("DELETION_JOURNAL_INTENT_CONFLICT");
      const current = completionFor(original);
      if (current) {
        if (hash(current) !== hash(completion)) throw Error("DELETION_JOURNAL_COMPLETION_CONFLICT");
        return;
      }
      write(intent.requestId, "completed", { intentSha256: hash(original), completion });
      if (hash(completionFor(original)) !== hash(completion)) throw Error("DELETION_JOURNAL_COMPLETION_CONFLICT");
    },

  });
}
