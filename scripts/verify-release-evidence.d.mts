export type ReleaseEvidenceScope = "core-controlled-beta" | "full-release";
export interface ReleaseBinding {
  readonly environment: "staging" | "production";
  readonly scope: ReleaseEvidenceScope;
  readonly releaseSha: string;
  readonly apiContractVersion: string;
  readonly databaseSchemaVersion: string;
}
export interface ReleaseCandidate extends ReleaseBinding {
  readonly schemaVersion: 1;
  readonly postgresSuiteCount: number;
  readonly postgresTestCount: number;
}
export interface ReleaseArtifactEvidence {
  readonly passed: true;
  readonly performed: true;
  readonly artifactId: string;
  readonly artifactSha256: string;
  readonly completedAt: string;
  readonly binding: ReleaseBinding;
}
export interface ReleaseEvidenceValidation {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly scope: ReleaseEvidenceScope | null;
  readonly validationKind: "artifact-metadata-only";
  readonly artifactValidationOnly: true;
  readonly liveChecksPerformed: false;
  readonly deploymentReady: false;
}
export const RELEASE_EVIDENCE_SCHEMA_VERSION: 2;
export const RELEASE_CANDIDATE_SCHEMA_VERSION: 1;
export const RELEASE_EVIDENCE_SCOPES: readonly ["core-controlled-beta", "full-release"];
export const RELEASE_EVIDENCE_MAX_BYTES: 65536;
export function validateReleaseEvidence(value: unknown, expectedCandidate: unknown): ReleaseEvidenceValidation;
export function parseReleaseEvidenceArguments(args: readonly string[]): { candidatePath: string; evidencePath: string };
