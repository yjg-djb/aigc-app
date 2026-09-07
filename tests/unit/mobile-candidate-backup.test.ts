import { afterEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { readCandidatePasswordFrame } from "../../scripts/mobile-candidate-secret-input.ts";
import { backupHash, openCandidateBackup, readCandidateArtifact, sealCandidateBackup, writeCandidateArtifact } from "../../scripts/mobile-candidate-backup.ts";
import type { BackupContext } from "../../scripts/mobile-candidate-backup.ts";
import { candidateSecretInput, createHandoffPackage, HANDOFF_FILES, verifyCandidateHandoff } from "../../scripts/mobile-candidate-handoff.ts";

const context: BackupContext = { executionId: "a".repeat(32), role: "app-db", imageId: "sha256:" + "b".repeat(64),
  schema: "0093_ai_generation_job_state_authority", snapshotAt: "2026-09-07T00:00:00.000Z" };
const plaintext = Buffer.from("PGDMP:synthetic-database-only"), key = randomBytes(32);
const owned: string[] = [];
async function directory() {
  const base = resolve(".tmp"); await mkdir(base, { recursive: true });
  const path = await mkdtemp(join(base, "candidate-backup-test-")); owned.push(path); return path;
}
afterEach(async () => {
  for (const path of owned.splice(0)) {
    if (!path.startsWith(join(resolve(".tmp"), "candidate-backup-test-"))) throw Error("Test cleanup outside owned workspace");
    await rm(path, { recursive: true });
  }
});
describe("authenticated candidate backups", () => {
  it("restores exact bytes while using a fresh nonce for each encryption", () => {
    const first = sealCandidateBackup(plaintext, key, context), second = sealCandidateBackup(plaintext, key, context);
    expect(first.equals(second)).toBe(false); expect(first.includes(plaintext)).toBe(false);
    expect(openCandidateBackup(first, key, context)).toEqual(plaintext);
  });
  it("rejects the wrong key before returning plaintext", () => { expect(() => openCandidateBackup(sealCandidateBackup(plaintext, key, context), randomBytes(32), context)).toThrow("AUTHENTICATION_FAILED"); });
  it.each(["ciphertext", "tag", "nonce", "header"])("rejects altered %s", part => {
    const bytes = sealCandidateBackup(plaintext, key, context), end = 12 + bytes.readUInt32BE(8);
    if (part === "header") { const index = bytes.indexOf(Buffer.from('"bytes":')); bytes[index + 8] ^= 1; }
    else bytes[part === "ciphertext" ? bytes.length - 1 : part === "tag" ? end + 12 : end] ^= 1;
    expect(() => openCandidateBackup(bytes, key, context)).toThrow();
  });
  it.each([{ executionId: "c".repeat(32) }, { role: "identity-db" as const }, { imageId: "sha256:" + "c".repeat(64) }, { snapshotAt: "2026-09-08T00:00:00.000Z" }])(
    "rejects different restore binding %j", changed => { expect(() => openCandidateBackup(sealCandidateBackup(plaintext, key, context), key, { ...context, ...changed })).toThrow("BINDING_INVALID"); });
  it.each([0, 4, 20, 32])("rejects truncated backup length %s", length => { expect(() => openCandidateBackup(sealCandidateBackup(plaintext, key, context).subarray(0, length), key, context)).toThrow(); });
  it("rejects oversized header before parsing", () => { const bytes = sealCandidateBackup(plaintext, key, context); bytes.writeUInt32BE(0xffffffff, 8); expect(() => openCandidateBackup(bytes, key, context)).toThrow(); });
  it.each([Buffer.alloc(0), Buffer.from("plain text")])("requires pg_dump custom format", bytes => { expect(() => sealCandidateBackup(bytes, key, context)).toThrow(); });
  it("rejects non-256-bit key", () => { expect(() => sealCandidateBackup(plaintext, Buffer.alloc(16), context)).toThrow(); });
  it("rejects additional context fields", () => { expect(() => sealCandidateBackup(plaintext, key, { ...context, extra: "hidden" } as BackupContext)).toThrow(); });
});
describe("owned backup files and public handoff", () => {
  it("reads a complete password frame even when Docker keeps stdin open", async () => {
    const input = new PassThrough(), result = readCandidatePasswordFrame(input);
    input.write("a".repeat(64)); input.write("\n"); expect(await result).toBe("a".repeat(64)); input.destroy();
  });
  it.each(["bad\n", "a".repeat(64) + "\nextra"])("rejects malformed secret frames", async frame => {
    const input = new PassThrough(), result = readCandidatePasswordFrame(input); input.end(frame); await expect(result).rejects.toThrow(); input.destroy();
  });
  it("times out an incomplete still-open secret frame", async () => {
    const input = new PassThrough(), result = readCandidatePasswordFrame(input, 10); input.write("abc"); await expect(result).rejects.toThrow("TIMEOUT"); input.destroy();
  });
  it("rejects high-bit bytes that ASCII decoding would alias to hex", async () => {
    const input = new PassThrough(), result = readCandidatePasswordFrame(input);
    input.end(Buffer.concat([Buffer.alloc(64, 0xe1), Buffer.from("\n")]));
    await expect(result).rejects.toThrow("INVALID"); input.destroy();
  });
  it("writes durably without overwriting and checks the reopened digest", async () => {
    const path = await directory(), bytes = sealCandidateBackup(plaintext, key, context);
    const file = await writeCandidateArtifact(path, "app-db.sealed", bytes);
    expect(await readCandidateArtifact(path, file.name, bytes.length, file.sha256)).toEqual(bytes);
    await expect(writeCandidateArtifact(path, file.name, bytes)).rejects.toThrow();
    await expect(readCandidateArtifact(path, file.name, bytes.length, "0".repeat(64))).rejects.toThrow("DIGEST_MISMATCH");
  });
  it.each(["../foreign", "/foreign", "nested/file", "key:stream", "CON", "nul.dat", "trailing."])("rejects artifact name %s", async name => {
    await expect(writeCandidateArtifact(await directory(), name, plaintext)).rejects.toThrow("PATH_INVALID");
  });
  it("rejects oversized stored files", async () => { const path = await directory(); await writeCandidateArtifact(path, "x.sealed", plaintext); await expect(readCandidateArtifact(path, "x.sealed", 4)).rejects.toThrow(); });
  it("rejects a junction in the artifact directory", async () => {
    const path = await directory(), target = await directory(); await symlink(target, join(path, "linked"), "junction");
    await expect(writeCandidateArtifact(join(path, "linked"), "x.sealed", plaintext)).rejects.toThrow("PATH_INVALID");
  });
  it("validates the exact public file list and rejects extra or changed files", async () => {
    const path = await directory(), files = [];
    for (const name of HANDOFF_FILES) files.push(await writeCandidateArtifact(path, name, Buffer.from("synthetic public artifact")));
    const manifest = Buffer.from(JSON.stringify({ format: "ido-local-handoff-v1", executionId: context.executionId, files }));
    await writeCandidateArtifact(path, "manifest.json", manifest);
    expect((await verifyCandidateHandoff(path, backupHash(manifest))).files).toHaveLength(HANDOFF_FILES.length);
    await writeFile(join(path, HANDOFF_FILES[0]), "changed");
    await expect(verifyCandidateHandoff(path, backupHash(manifest))).rejects.toThrow();
    await writeCandidateArtifact(path, "extra-secret.txt", plaintext);
    await expect(verifyCandidateHandoff(path, backupHash(manifest))).rejects.toThrow("FILE_SET_INVALID");
  });
  it("omits every actual secret from Compose environments and uses stdin launchers", () => {
    const pack = createHandoffPackage(context.executionId, "https://127.0.0.1:18443", "original", ".");
    for (const service of Object.values(pack.compose.services)) {
      expect(service.stdin_open).toBe(true);
      for (const name of ["DATABASE_URL", "POSTGRES_PASSWORD", "KC_DB_PASSWORD", "CANDIDATE_A_PASSWORD", "CANDIDATE_B_PASSWORD"]) expect(service.environment).not.toHaveProperty(name);
    }
  });
  it.each(["api", "app-db", "identity-db", "identity"] as const)("provides only fixed secret lines for %s", role => {
    const secrets = { CANDIDATE_APP_DB_PASSWORD: "1".repeat(64), CANDIDATE_IDENTITY_DB_PASSWORD: "2".repeat(64), CANDIDATE_A_PASSWORD: "3".repeat(64), CANDIDATE_B_PASSWORD: "4".repeat(64) };
    expect(candidateSecretInput(role, secrets).toString().split("\n").filter(Boolean)).toHaveLength(role === "identity" ? 3 : 1);
    expect(() => candidateSecretInput(role, {})).toThrow();
  });
  it.each(["edge", "probe"] as const)("never sends database credentials to %s", role => { expect(() => candidateSecretInput(role, {})).toThrow(); });
});
