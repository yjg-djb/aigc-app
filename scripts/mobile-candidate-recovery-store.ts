import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { DEPLOYMENT_IMAGE } from "./mobile-candidate-deployment-policy.ts";
import { CANDIDATE_SECRET_NAMES, verifyCandidateHandoff } from "./mobile-candidate-handoff.ts";
import type { CandidateHandoff } from "./mobile-candidate-handoff.ts";
import { BACKUP_LIMIT, localProtectedData, readCandidateArtifact, sealCandidateBackup, secretProcess, writeCandidateArtifact } from "./mobile-candidate-backup.ts";
import type { BackupContext } from "./mobile-candidate-backup.ts";

export async function createCandidateRecoveryStore(root: string, id: string, kit: CandidateHandoff, environment: NodeJS.ProcessEnv, python: string) {
  const keyDirectory = join(root, ".tmp/mobile-candidate-recovery-keys", id), backupDirectory = join(root, ".tmp/mobile-candidate-backups", id);
  await mkdir(keyDirectory, { recursive: true }); await mkdir(backupDirectory, { recursive: true });
  const backupKey = randomBytes(32), secret = Buffer.from(JSON.stringify({ executionId: id, backupKey: backupKey.toString("hex"),
    environment: Object.fromEntries(CANDIDATE_SECRET_NAMES.map(name => [name, environment[name]])) }));
  const provider = join(kit.directory, "protect-local-secret.py");
  try { await writeCandidateArtifact(keyDirectory, "local-recovery.dpapi", await localProtectedData(provider, "protect", id, secret, python)); }
  finally { secret.fill(0); backupKey.fill(0); }
  const readSecret = async () => {
    const bytes = await localProtectedData(provider, "unprotect", id, await readCandidateArtifact(keyDirectory, "local-recovery.dpapi", 16384), python);
    try {
      const value = JSON.parse(bytes.toString()) as { executionId: string; backupKey: string; environment: NodeJS.ProcessEnv };
      if (value.executionId !== id || !/^[a-f0-9]{64}$/u.test(value.backupKey)
        || Object.keys(value.environment).sort().join() !== [...CANDIDATE_SECRET_NAMES].sort().join()
        || CANDIDATE_SECRET_NAMES.some(name => !/^[a-f0-9]{64}$/u.test(value.environment[name] ?? ""))) throw Error("CANDIDATE_SECRET_INPUT_INVALID");
      return value;
    } finally { bytes.fill(0); }
  };
  let setSha256 = "";
  const entries: { name: string; bytes: number; sha256: string; context: BackupContext }[] = [];
  const readerPids: number[] = [];
  return { keyDirectory, backupDirectory, readerPids,
    async environment() { await verifyCandidateHandoff(kit.directory, kit.manifestSha256); return (await readSecret()).environment; },
    async persist(backups: { role: "app-db" | "identity-db"; bytes: Buffer }[], snapshotAt: string) {
      if (setSha256 || backups.length !== 2 || new Set(backups.map(item => item.role)).size !== 2) throw Error("CANDIDATE_BACKUP_SET_INVALID");
      const value = await readSecret(), key = Buffer.from(value.backupKey, "hex");
      try {
        for (const backup of backups) {
          const context: BackupContext = { executionId: id, role: backup.role, imageId: DEPLOYMENT_IMAGE.id, schema: "0093_ai_generation_job_state_authority", snapshotAt };
          const encrypted = sealCandidateBackup(backup.bytes, key, context);
          entries.push({ ...await writeCandidateArtifact(backupDirectory, backup.role + ".sealed", encrypted), context });
          backup.bytes.fill(0);
        }
        const manifest = await writeCandidateArtifact(backupDirectory, "backup-set.json", Buffer.from(JSON.stringify({ executionId: id, entries }, null, 2)));
        setSha256 = manifest.sha256;
        return { backupDirectory, keyDirectory, setSha256, entries, provider: "Windows-DPAPI-CurrentUser", plaintextBackupStored: false };
      } finally { key.fill(0); }
    },
    async reopen(role: "app-db" | "identity-db") {
      await verifyCandidateHandoff(kit.directory, kit.manifestSha256);
      const entry = entries.find(item => item.context.role === role);
      if (!setSha256 || !entry) throw Error("CANDIDATE_BACKUP_SET_INVALID");
      const result = await secretProcess(process.execPath, [join(kit.directory, "reopen-backup.mjs")], Buffer.from(JSON.stringify({
        backupDirectory, keyDirectory, manifestSha256: setSha256, context: entry.context, python })), BACKUP_LIMIT);
      readerPids.push(result.pid); return result.bytes;
    },
  };
}
