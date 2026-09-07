import { join } from "node:path";
import { BACKUP_LIMIT, localProtectedData, openCandidateBackup, readCandidateArtifact } from "../../scripts/mobile-candidate-backup.ts";
import type { BackupContext } from "../../scripts/mobile-candidate-backup.ts";

try {
  const chunks: Buffer[] = []; let length = 0;
  const timer = setTimeout(() => process.exit(1), 25000);
  for await (const part of process.stdin) { length += part.length; if (length > 8192) throw Error("CANDIDATE_BACKUP_INPUT_LIMIT"); chunks.push(Buffer.from(part)); }
  clearTimeout(timer);
  const input = JSON.parse(Buffer.concat(chunks).toString()) as { backupDirectory: string; keyDirectory: string; manifestSha256: string; context: BackupContext; python: string };
  if (!/^[a-f0-9]{64}$/u.test(input.manifestSha256 ?? "")) throw Error("CANDIDATE_BACKUP_MANIFEST_DIGEST_INVALID");
  const manifest = JSON.parse((await readCandidateArtifact(input.backupDirectory, "backup-set.json", 8192, input.manifestSha256)).toString()) as {
    executionId: string; entries: { name: string; sha256: string; context: BackupContext }[] };
  if (manifest.executionId !== input.context.executionId || manifest.entries.length !== 2) throw Error("CANDIDATE_BACKUP_SET_INVALID");
  const entry = manifest.entries.find(item => item.context.role === input.context.role);
  if (!entry || entry.name !== input.context.role + ".sealed" || !/^[a-f0-9]{64}$/u.test(entry.sha256 ?? "")
    || JSON.stringify(entry.context) !== JSON.stringify(input.context)) throw Error("CANDIDATE_BACKUP_SET_INVALID");
  const wrapped = await readCandidateArtifact(input.keyDirectory, "local-recovery.dpapi", 16384);
  const unwrapped = await localProtectedData(join(import.meta.dirname, "protect-local-secret.py"), "unprotect", input.context.executionId, wrapped, input.python);
  let key: Buffer | undefined, plaintext: Buffer | undefined;
  try {
    const secret = JSON.parse(unwrapped.toString()) as { backupKey: string; executionId: string };
    if (secret.executionId !== input.context.executionId || !/^[a-f0-9]{64}$/u.test(secret.backupKey)) throw Error("CANDIDATE_BACKUP_KEY_INVALID");
    key = Buffer.from(secret.backupKey, "hex");
    const encrypted = await readCandidateArtifact(input.backupDirectory, entry.name, BACKUP_LIMIT + 8192, entry.sha256);
    plaintext = openCandidateBackup(encrypted, key, input.context);
    await new Promise<void>((resolve, reject) => process.stdout.write(plaintext!, error => error ? reject(error) : resolve()));
  } finally { unwrapped.fill(0); key?.fill(0); plaintext?.fill(0); }
} catch { process.stderr.write("CANDIDATE_BACKUP_REOPEN_FAILED\n"); process.exitCode = 1; }
