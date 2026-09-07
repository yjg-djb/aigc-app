import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
import { spawn } from "node:child_process";
import { isolatedProcessEnvironment } from "./postgres-verification-policy.ts";

export const BACKUP_LIMIT = 33_554_432;
export const backupHash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export type BackupContext = { executionId: string; role: "app-db" | "identity-db"; imageId: string; schema: "0093_ai_generation_job_state_authority"; snapshotAt: string };
export function requireBackupContext(context: BackupContext) {
  if (!context || Object.keys(context).sort().join() !== "executionId,imageId,role,schema,snapshotAt"
    || !/^[a-f0-9]{32}$/u.test(context.executionId) || !["app-db", "identity-db"].includes(context.role)
    || !/^sha256:[a-f0-9]{64}$/u.test(context.imageId) || context.schema !== "0093_ai_generation_job_state_authority"
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(context.snapshotAt) || !Number.isFinite(Date.parse(context.snapshotAt)))
    throw Error("CANDIDATE_BACKUP_CONTEXT_INVALID");
}
function backupHeader(context: BackupContext, plaintext: Buffer) {
  requireBackupContext(context);
  if (plaintext.length < 5 || plaintext.length > BACKUP_LIMIT || plaintext.subarray(0, 5).toString() !== "PGDMP") throw Error("CANDIDATE_BACKUP_PAYLOAD_INVALID");
  return Buffer.from(JSON.stringify({ format: "ido-pg-aes256gcm-v1", context, bytes: plaintext.length, sha256: backupHash(plaintext) }));
}
export function sealCandidateBackup(plaintext: Buffer, key: Buffer, context: BackupContext) {
  if (key.length !== 32) throw Error("CANDIDATE_BACKUP_KEY_INVALID");
  const header = backupHeader(context, plaintext), iv = randomBytes(12), length = Buffer.alloc(4); length.writeUInt32BE(header.length);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 }); cipher.setAAD(header);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([Buffer.from("IDOBK001"), length, header, iv, cipher.getAuthTag(), ciphertext]);
}
export function openCandidateBackup(encrypted: Buffer, key: Buffer, expected: BackupContext) {
  requireBackupContext(expected);
  if (key.length !== 32 || encrypted.length < 64 || encrypted.length > BACKUP_LIMIT + 8192 || encrypted.subarray(0, 8).toString() !== "IDOBK001")
    throw Error("CANDIDATE_BACKUP_FORMAT_INVALID");
  const length = encrypted.readUInt32BE(8), end = 12 + length;
  if (length < 50 || length > 4096 || end + 28 + 5 > encrypted.length) throw Error("CANDIDATE_BACKUP_FORMAT_INVALID");
  const aad = encrypted.subarray(12, end);
  let header: { format: string; context: BackupContext; bytes: number; sha256: string };
  try { header = JSON.parse(aad.toString("utf8")) as typeof header; } catch { throw Error("CANDIDATE_BACKUP_FORMAT_INVALID"); }
  requireBackupContext(header?.context);
  if (header.format !== "ido-pg-aes256gcm-v1" || JSON.stringify(header.context) !== JSON.stringify(expected)
    || !Number.isSafeInteger(header.bytes) || header.bytes < 5 || header.bytes > BACKUP_LIMIT || !/^[a-f0-9]{64}$/u.test(header.sha256))
    throw Error("CANDIDATE_BACKUP_BINDING_INVALID");
  const decipher = createDecipheriv("aes-256-gcm", key, encrypted.subarray(end, end + 12), { authTagLength: 16 });
  decipher.setAAD(aad); decipher.setAuthTag(encrypted.subarray(end + 12, end + 28));
  let partial: Buffer | undefined, plaintext: Buffer;
  try { partial = decipher.update(encrypted.subarray(end + 28)); plaintext = Buffer.concat([partial, decipher.final()]); }
  catch { throw Error("CANDIDATE_BACKUP_AUTHENTICATION_FAILED"); } finally { partial?.fill(0); }
  if (plaintext.length !== header.bytes || backupHash(plaintext) !== header.sha256 || plaintext.subarray(0, 5).toString() !== "PGDMP") {
    plaintext.fill(0); throw Error("CANDIDATE_BACKUP_PAYLOAD_INVALID");
  }
  return plaintext;
}
/** Owned artifact roots must not traverse a symlink/junction. Does not claim protection from a concurrent host administrator. */
export async function checkedDirectory(directory: string) {
  if (!isAbsolute(directory) || resolve(directory) !== directory) throw Error("CANDIDATE_BACKUP_PATH_INVALID");
  let cursor = directory;
  while (cursor !== parse(cursor).root) {
    const value = await lstat(cursor);
    if (!value.isDirectory() || value.isSymbolicLink()) throw Error("CANDIDATE_BACKUP_PATH_INVALID");
    cursor = dirname(cursor);
  }
  if (await realpath(directory) !== directory) throw Error("CANDIDATE_BACKUP_PATH_INVALID");
  return directory;
}
function artifactName(name: string) {
  if (!/^[a-z0-9][a-z0-9.-]{0,100}$/iu.test(name) || name.includes("..") || name.endsWith(".")
    || /^(?:con|prn|nul|aux|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name)) throw Error("CANDIDATE_BACKUP_PATH_INVALID");
  return name;
}
export async function writeCandidateArtifact(directory: string, name: string, bytes: Buffer) {
  await checkedDirectory(directory); const path = join(directory, artifactName(name));
  const file = await open(path, "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  return { name, bytes: bytes.length, sha256: backupHash(bytes) };
}
export async function readCandidateArtifact(directory: string, name: string, limit: number, expectedHash?: string) {
  await checkedDirectory(directory); const path = join(directory, artifactName(name)), stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > limit || stat.size < 1) throw Error("CANDIDATE_BACKUP_FILE_INVALID");
  const file = await open(path, "r");
  try {
    const actual = await file.stat();
    if (actual.size !== stat.size || actual.ino !== stat.ino || actual.dev !== stat.dev) throw Error("CANDIDATE_BACKUP_FILE_CHANGED");
    const bytes = Buffer.alloc(actual.size); let offset = 0;
    while (offset < bytes.length) {
      const read = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!read.bytesRead) throw Error("CANDIDATE_BACKUP_FILE_CHANGED"); offset += read.bytesRead;
    }
    if (expectedHash && backupHash(bytes) !== expectedHash) throw Error("CANDIDATE_BACKUP_DIGEST_MISMATCH");
    return bytes;
  } finally { await file.close(); }
}
export async function secretProcess(command: string, args: string[], input?: Buffer, limit = BACKUP_LIMIT + 8192) {
  return new Promise<{ bytes: Buffer; pid: number }>((resolvePromise, reject) => {
    const child = spawn(command, args, { env: isolatedProcessEnvironment(process.env), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = []; let size = 0, failed = false;
    const timer = setTimeout(() => { failed = true; child.kill(); }, 45000);
    child.once("error", () => { clearTimeout(timer); reject(Error("CANDIDATE_SECRET_PROCESS_FAILED")); });
    child.stdout.on("data", (bytes: Buffer) => { size += bytes.length; if (size > limit) { failed = true; child.kill(); } else chunks.push(bytes); });
    child.stderr.resume(); child.stdin.once("error", () => { failed = true; child.kill(); });
    child.once("close", code => {
      clearTimeout(timer);
      if (code !== 0 || failed) { for (const bytes of chunks) bytes.fill(0); reject(Error("CANDIDATE_SECRET_PROCESS_FAILED")); }
      else { const bytes = Buffer.concat(chunks); for (const chunk of chunks) chunk.fill(0); resolvePromise({ bytes, pid: child.pid! }); }
    });
    child.stdin.end(input);
  });
}
export async function localProtectedData(script: string, mode: "protect" | "unprotect", id: string, bytes: Buffer, python: string) {
  if (process.platform !== "win32" || !/^[a-f0-9]{32}$/u.test(id) || !isAbsolute(python) || !(await lstat(python)).isFile()) throw Error("CANDIDATE_LOCAL_KEY_PROVIDER_UNAVAILABLE");
  return (await secretProcess(await realpath(python), ["-I", script, mode, id], bytes, 16384)).bytes;
}
