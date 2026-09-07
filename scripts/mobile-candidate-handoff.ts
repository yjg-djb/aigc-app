import { mkdir, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createPrivateCandidatePackage, DEPLOYMENT_IMAGE } from "./mobile-candidate-deployment-policy.ts";
import type { DeploymentRole } from "./mobile-candidate-deployment-policy.ts";
import { candidateNames, CANDIDATE_IMAGES } from "./mobile-candidate-package.ts";
import { CANDIDATE_IMAGE_POLICY } from "./mobile-candidate-image-policy.ts";
import { backupHash, readCandidateArtifact, writeCandidateArtifact } from "./mobile-candidate-backup.ts";

export const CANDIDATE_SECRET_NAMES = ["CANDIDATE_APP_DB_PASSWORD", "CANDIDATE_IDENTITY_DB_PASSWORD", "CANDIDATE_A_PASSWORD", "CANDIDATE_B_PASSWORD"] as const;
export function candidateSecretInput(role: DeploymentRole, environment: NodeJS.ProcessEnv) {
  const keys = role === "identity" ? [CANDIDATE_SECRET_NAMES[1], CANDIDATE_SECRET_NAMES[2], CANDIDATE_SECRET_NAMES[3]]
    : role === "identity-db" ? [CANDIDATE_SECRET_NAMES[1]] : role === "app-db" || role === "api" ? [CANDIDATE_SECRET_NAMES[0]] : [];
  if (!keys.length || keys.some(name => !/^[a-f0-9]{64}$/u.test(environment[name] ?? ""))) throw Error("CANDIDATE_SECRET_INPUT_INVALID");
  return Buffer.from(keys.map(name => environment[name]).join("\n") + "\n");
}
export function createHandoffPackage(id: string, origin: string, slot: "original" | "restored", assetDirectory: string) {
  const pack = createPrivateCandidatePackage(id, origin, slot);
  const services = Object.fromEntries(Object.entries(pack.compose.services).map(([role, original]) => {
    const environment = { ...original.environment } as Record<string, string>;
    for (const name of ["POSTGRES_PASSWORD", "KC_DB_PASSWORD", "CANDIDATE_A_PASSWORD", "CANDIDATE_B_PASSWORD", "DATABASE_URL"]) delete environment[name];
    if (role === "api") environment.CANDIDATE_DATABASE_NAME = pack.names.database;
    const script = role === "api" ? "api-start.mjs" : "service-start.sh";
    const volumes = "volumes" in original ? original.volumes : [];
    return [role, { ...original, environment, stdin_open: true,
      entrypoint: role === "api" ? ["node", "/candidate-start.mjs"] : ["/bin/bash", "/candidate-start.sh"],
      command: role === "api" ? [] : [role],
      volumes: [...volumes, { type: "bind", source: join(assetDirectory, script).replaceAll("\\", "/"),
        target: role === "api" ? "/candidate-start.mjs" : "/candidate-start.sh", read_only: true }] }];
  }));
  return { ...pack, compose: { ...pack.compose, services } };
}
export const HANDOFF_FILES = ["api-start.mjs", "service-start.sh", "private-edge.mjs", "reopen-backup.mjs", "protect-local-secret.py",
  "compose.json", "realm-template.json", "images.json", "candidate-runtime-source.tar.gz", "OPERATIONS.md"];
export async function verifyCandidateHandoff(directory: string, expectedHash: string) {
  if (!/^[a-f0-9]{64}$/u.test(expectedHash)) throw Error("CANDIDATE_HANDOFF_DIGEST_INVALID");
  if (JSON.stringify((await readdir(directory)).sort()) !== JSON.stringify([...HANDOFF_FILES, "manifest.json"].sort())) throw Error("CANDIDATE_HANDOFF_FILE_SET_INVALID");
  const manifest = JSON.parse((await readCandidateArtifact(directory, "manifest.json", 16384, expectedHash)).toString()) as {
    format: string; executionId: string; files: { name: string; bytes: number; sha256: string }[] };
  candidateNames(manifest.executionId);
  if (manifest.format !== "ido-local-handoff-v1" || JSON.stringify(manifest.files.map(item => item.name).sort()) !== JSON.stringify([...HANDOFF_FILES].sort()))
    throw Error("CANDIDATE_HANDOFF_MANIFEST_INVALID");
  for (const entry of manifest.files) {
    if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > 2_097_152 || !/^[a-f0-9]{64}$/u.test(entry.sha256)) throw Error("CANDIDATE_HANDOFF_MANIFEST_INVALID");
    const bytes = await readCandidateArtifact(directory, entry.name, entry.bytes, entry.sha256);
    if (bytes.length !== entry.bytes) throw Error("CANDIDATE_HANDOFF_MANIFEST_INVALID");
  }
  return manifest;
}
export async function createCandidateHandoff(root: string, id: string) {
  const { build } = await import("vite");
  candidateNames(id); const directory = join(root, ".tmp", "mobile-candidate-handoff", id);
  await mkdir(directory, { recursive: true });
  for (const name of ["private-edge", "reopen-backup", "api-start"]) {
    await build({ root, configFile: false, envFile: false, publicDir: false, logLevel: "silent", build: {
      ssr: join(root, "ops/mobile-candidate", name + ".ts"), outDir: directory, emptyOutDir: false, target: "node24", minify: false,
      rollupOptions: { output: { entryFileNames: name + ".mjs" } } } });
  }
  for (const name of ["service-start.sh", "protect-local-secret.py"]) {
    const text = (await readFile(join(root, "ops/mobile-candidate", name), "utf8")).replaceAll("\r\n", "\n");
    await writeCandidateArtifact(directory, name, Buffer.from(text));
  }
  const pack = createHandoffPackage(id, "https://127.0.0.1:18443", "original", ".");
  await writeCandidateArtifact(directory, "compose.json", Buffer.from(JSON.stringify(pack.compose, null, 2)));
  await writeCandidateArtifact(directory, "realm-template.json", Buffer.from(JSON.stringify(pack.realm, null, 2)));
  await writeCandidateArtifact(directory, "images.json", Buffer.from(JSON.stringify({ api: DEPLOYMENT_IMAGE, node: CANDIDATE_IMAGE_POLICY.baseImage,
    ...CANDIDATE_IMAGES, imageBinariesIncluded: false, imagePullAllowed: false }, null, 2)));
  const source = await readFile(join(root, ".tmp/mobile-candidate-source/5680408d992c787306e1a03a734a5693/candidate-runtime-source.tar.gz"));
  if (backupHash(source) !== CANDIDATE_IMAGE_POLICY.archiveSha256) throw Error("CANDIDATE_HANDOFF_SOURCE_MISMATCH");
  await writeCandidateArtifact(directory, "candidate-runtime-source.tar.gz", source);
  await writeCandidateArtifact(directory, "OPERATIONS.md", Buffer.from(`# Local candidate handoff\n\nVerify manifest.json against its separately recorded SHA256 before use. The ten listed files include launchers, templates, reviewed API source and exact image references; OCI image binaries are not included. Preload the approved image digests separately. No pull or remote deployment is performed.\n\ncompose.json is a reviewed local template at port 18443. The repository verification entry point renders the actual random execution and loopback HTTPS origin, owns the four networks/volumes, copies the realm under its required filename and injects credentials. Do not run this template with production data.\n\nAPI/PG launchers require one newline-terminated 64-hex password; identity requires its DB password and synthetic A/B passwords, in that order. Supply through process stdin, close the stream, and supervise startup. Never use shell tracing, command-line secrets or plaintext .env files. API, database and identity process environments contain required credentials; Docker administrators remain trusted.\n\nEncrypted backups and the DPAPI-wrapped recovery key are outside this public kit. DPAPI CurrentUser is a Windows local acceptance provider, not an off-host disaster-recovery key strategy. Keep the wrapped key separately and preserve access to this Windows user profile. Actual remote delivery needs an approved independent key provider, public certificate lifecycle and remote capacity/cost evidence. All AI/payment/refund gates remain closed.\n`));
  const files = await Promise.all(HANDOFF_FILES.map(async name => {
    const bytes = await readCandidateArtifact(directory, name, 2_097_152); return { name, bytes: bytes.length, sha256: backupHash(bytes) };
  }));
  const manifest = await writeCandidateArtifact(directory, "manifest.json", Buffer.from(JSON.stringify({ format: "ido-local-handoff-v1", executionId: id, files }, null, 2)));
  await verifyCandidateHandoff(directory, manifest.sha256);
  return { directory, manifestSha256: manifest.sha256, files };
}
export type CandidateHandoff = Awaited<ReturnType<typeof createCandidateHandoff>>;
