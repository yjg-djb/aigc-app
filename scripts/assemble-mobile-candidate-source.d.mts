import type { BinaryLike } from "node:crypto";

export interface CandidateReviewedFile {
  readonly path: string;
  readonly role: "runtime" | "verification";
  readonly bytes: number;
  readonly sha256: string;
}
export interface CandidateSourceReview {
  readonly schemaVersion: 1;
  readonly scope: "local-reviewed-source-only";
  readonly baseCommit: string;
  readonly files: readonly CandidateReviewedFile[];
}
interface CandidateSourceSummary {
  readonly scope: "local-reviewed-source-only";
  readonly baseCommit: string;
  readonly reviewSha256: string;
  readonly reviewedFiles: readonly CandidateReviewedFile[];
  readonly deploymentReady: false;
  readonly imageBuilt: false;
  readonly remoteExecuted: false;
}
export type CandidateSourceResult = CandidateSourceSummary & (
  { readonly status: "preview"; readonly filesWritten: false }
  | { readonly status: "assembled-unverified"; readonly candidateCommit: string;
      readonly candidateDirectory: string; readonly reportPath: string; readonly archiveSha256: string }
);

export const candidateArchivePaths: readonly string[];
export function sha256(bytes: BinaryLike): string;
export function validateCandidateReview(review: unknown): CandidateSourceReview;
export function validateCandidateArchiveFiles(files: readonly string[]): void;
export function parseCandidateSourceArguments(args: readonly string[]): "preview" | "assemble";
export function assembleCandidateSource(root: string, mode?: "preview" | "assemble"): Promise<CandidateSourceResult>;
