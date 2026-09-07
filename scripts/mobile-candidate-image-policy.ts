import { validateCandidateArchiveFiles } from "./assemble-mobile-candidate-source.mjs";

export const CANDIDATE_IMAGE_POLICY = Object.freeze({
  baseImage: "docker.io/library/node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df",
  baseImageId: "sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df",
  nodeVersion: "v24.19.0", platform: "linux/amd64",
  sourceCommit: "a3486fced8d32c09f522cfcd7ef83c380cd4cdc3",
  sourceSha256: "d45de72345e199c27538d8668bdfc7bad944f3975e07a4ebc036a0a0d7a79e78",
  archiveSha256: "0a431efbd7b1a602e048c6d4e9311ffb21aa812853fe82762cba24c46f14f069",
  archiveBytes: 485884, fileCount: 244,
});
export type CandidateImage = { id: string; sourceCommit: string; archiveSha256: string; manifestSha256: string; buildInputSha256: string };
export type SourceFile = { path: string; bytes: number; sha256: string };
export function requireCandidateImage(value: CandidateImage) {
  if (!/^sha256:[a-f0-9]{64}$/u.test(value.id) || value.sourceCommit !== CANDIDATE_IMAGE_POLICY.sourceCommit
    || value.archiveSha256 !== CANDIDATE_IMAGE_POLICY.archiveSha256
    || !/^[a-f0-9]{64}$/u.test(value.manifestSha256) || !/^[a-f0-9]{64}$/u.test(value.buildInputSha256)) throw Error("CANDIDATE_IMAGE_INPUT_INVALID");
}
export function imageSourceFiles(value: unknown): SourceFile[] {
  if (!Array.isArray(value) || value.length !== CANDIDATE_IMAGE_POLICY.fileCount) throw Error("CANDIDATE_IMAGE_MANIFEST_INVALID");
  const files = value as SourceFile[];
  if (files.some(file => !file || typeof file.path !== "string" || !Number.isSafeInteger(file.bytes) || file.bytes < 1
    || file.bytes > 16_777_216 || !/^[a-f0-9]{64}$/u.test(file.sha256))) throw Error("CANDIDATE_IMAGE_MANIFEST_INVALID");
  validateCandidateArchiveFiles(files.map(file => file.path));
  return files;
}
export function imageFilePath(path: string) {
  const replacements: Record<string, string> = {
    "ops/staging/app-gateway/package.runtime.json": "package.json",
    "ops/staging/app-gateway/package-lock.runtime.json": "package-lock.json",
    "ops/staging/app-gateway/runtime-dependency-policy.json": "runtime-dependency-policy.json",
  };
  validateCandidateArchiveFiles([path]);
  return replacements[path] ?? path;
}
export function assertCandidateImageMetadata(value: unknown, image: CandidateImage) {
  requireCandidateImage(image);
  const item = value as { Id?: string; Os?: string; Architecture?: string; Config?: { User?: string; Cmd?: string[]; Labels?: Record<string, string> } };
  const labels = item?.Config?.Labels;
  if (item?.Id !== image.id || item.Os !== "linux" || item.Architecture !== "amd64" || item.Config?.User !== "1000:1000"
    || JSON.stringify(item.Config.Cmd) !== JSON.stringify(["node", "server/api/app-api.mjs"])
    || labels?.["org.opencontainers.image.revision"] !== image.sourceCommit || labels?.["io.ido.candidate.archive"] !== image.archiveSha256
    || labels?.["io.ido.candidate.manifest"] !== image.manifestSha256 || labels?.["io.ido.candidate.build-input"] !== image.buildInputSha256) throw Error("CANDIDATE_IMAGE_METADATA_INVALID");
}
