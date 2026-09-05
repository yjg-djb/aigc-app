// @vitest-environment node

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseReleaseEvidenceArguments, RELEASE_CANDIDATE_SCHEMA_VERSION, RELEASE_EVIDENCE_MAX_BYTES,
  RELEASE_EVIDENCE_SCHEMA_VERSION, RELEASE_EVIDENCE_SCOPES, validateReleaseEvidence,
  type ReleaseBinding, type ReleaseCandidate, type ReleaseEvidenceScope } from "../../scripts/verify-release-evidence.mjs";

const script = resolve(dirname(fileURLToPath(import.meta.url)), "../../scripts/verify-release-evidence.mjs");
const digest = "b".repeat(64);
const backupDigest = "c".repeat(64);
const sourceDatabaseId = "71000000-0000-4000-8000-000000000001";
const restoredDatabaseId = "71000000-0000-4000-8000-000000000002";
type Evidence = Record<string, unknown>;

function candidate(scope: ReleaseEvidenceScope = "core-controlled-beta", environment: ReleaseCandidate["environment"] = "staging"): ReleaseCandidate {
  return { schemaVersion: 1, environment, scope, releaseSha: "a".repeat(40),
    apiContractVersion: "2026-09-05-b80", databaseSchemaVersion: "0093_ai_generation_job_state_authority",
    postgresSuiteCount: 16, postgresTestCount: 175 };
}
function binding(value: ReleaseCandidate): ReleaseBinding {
  return { environment: value.environment, scope: value.scope, releaseSha: value.releaseSha,
    apiContractVersion: value.apiContractVersion, databaseSchemaVersion: value.databaseSchemaVersion };
}
function check(document: Evidence, name: string): Record<string, unknown> {
  const value = document[name];
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid synthetic test check");
  return value as Record<string, unknown>;
}
/** These fixtures assert metadata validation only, never a real backup, restored database or release approval. */
function evidence(expected: ReleaseCandidate): Evidence {
  let sequence = 0;
  const artifact = () => ({ passed: true, performed: true,
    artifactId: `61000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`,
    artifactSha256: digest, completedAt: "2026-09-05T00:04:00.000Z", binding: binding(expected) });
  return {
    schemaVersion: 2, ...binding(expected), status: "ready", generatedAt: "2026-09-05T00:10:00.000Z",
    verify: artifact(),
    postgresContracts: { ...artifact(), suiteCount: 16, suitesPassed: 16, testsPassed: 175,
      testsFailed: 0, testsSkipped: 0, isolatedDatabases: true, cleanupVerified: true },
    databaseBackup: { ...artifact(), completedAt: "2026-09-05T00:05:00.000Z", format: "pg-custom",
      backupSha256: backupDigest, sourceDatabaseId, sourceSchemaVersion: "0011_legacy_data_continuity" },
    restoreDrill: { ...artifact(), completedAt: "2026-09-05T00:06:00.000Z", backupSha256: backupDigest,
      sourceDatabaseId, restoredDatabaseId, restoredSchemaVersion: "0011_legacy_data_continuity", dataVerified: true, ledgerVerified: true },
    apiReadiness: { ...artifact(), httpStatus: 200, healthRequestId: "release-health-0001", requestId: "release-ready-0002", schemaCompatible: true },
    ...(expected.scope === "full-release"
      ? { workerRelease: { ...artifact(), compatible: true }, alertDelivery: { ...artifact(), delivered: true } }
      : { closedCapabilities: { realAiTraffic: false, payments: false, refunds: false, push: false,
        mediaUpload: false, sharing: false, reporting: false, internalRelease: false } }),
  };
}

function withCliArtifacts(expected: unknown, document: unknown, run: (candidatePath: string, evidencePath: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), "ido-release-metadata-test-"));
  try {
    const candidatePath = join(directory, "candidate.json"), evidencePath = join(directory, "evidence.json");
    writeFileSync(candidatePath, typeof expected === "string" ? expected : JSON.stringify(expected), "utf8");
    writeFileSync(evidencePath, typeof document === "string" ? document : JSON.stringify(document), "utf8");
    run(candidatePath, evidencePath);
  } finally {
    // This exact unique directory was created by this test; no repository, container or user artifact is removed.
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("release artifact metadata bound to an independently supplied candidate", () => {
  it("advertises an explicit v2 contract without granting deployment", () => {
    expect(RELEASE_EVIDENCE_SCHEMA_VERSION).toBe(2);
    expect(RELEASE_CANDIDATE_SCHEMA_VERSION).toBe(1);
    expect(RELEASE_EVIDENCE_SCOPES).toEqual(["core-controlled-beta", "full-release"]);
    const expected = candidate();
    expect(validateReleaseEvidence(evidence(expected), expected)).toEqual({ ok: true, errors: [], scope: "core-controlled-beta",
      validationKind: "artifact-metadata-only", artifactValidationOnly: true, liveChecksPerformed: false, deploymentReady: false });
  });

  it.each(["staging", "production"] as const)("requires the full worker and alert contract in full-release %s", environment => {
    const expected = candidate("full-release", environment);
    expect(validateReleaseEvidence(evidence(expected), expected).ok).toBe(true);
    for (const name of ["workerRelease", "alertDelivery"]) {
      const document = evidence(expected);
      delete document[name];
      expect(validateReleaseEvidence(document, expected).ok).toBe(false);
    }
  });

  it("never promotes core evidence to full release or production", () => {
    const expected = candidate();
    expect(validateReleaseEvidence(evidence(expected), candidate("full-release")).ok).toBe(false);
    const production = candidate("core-controlled-beta", "production");
    expect(validateReleaseEvidence(evidence(production), production).errors).toContain("CORE_BETA_STAGING_ONLY");
    const document = evidence(expected);
    document.workerRelease = { passed: true };
    expect(validateReleaseEvidence(document, expected).errors).toContain("EVIDENCE_SHAPE_INVALID");
  });

  it.each(["realAiTraffic", "payments", "refunds", "push", "mediaUpload", "sharing", "reporting", "internalRelease"])("keeps core %s closed", name => {
    const expected = candidate(), document = evidence(expected);
    check(document, "closedCapabilities")[name] = true;
    expect(validateReleaseEvidence(document, expected).errors).toContain("CORE_CAPABILITY_NOT_CLOSED");
  });

  it("fails closed for missing candidate, self-declared or legacy v1 evidence", () => {
    const expected = candidate(), document = evidence(expected);
    expect(validateReleaseEvidence(document, undefined).errors).toContain("CANDIDATE_SHAPE_INVALID");
    expect(validateReleaseEvidence(document, document).ok).toBe(false);
    expect(validateReleaseEvidence({ ...document, schemaVersion: 1 }, expected).errors).toContain("EVIDENCE_SCHEMA_INVALID");
    expect(validateReleaseEvidence({ schemaVersion: 1, status: "passed", scope: "local-postgres-contracts" }, expected).ok).toBe(false);
  });

  it.each([
    { key: "environment", value: "production" },
    { key: "scope", value: "full-release" },
    { key: "releaseSha", value: "d".repeat(40) },
    { key: "apiContractVersion", value: "2026-09-06-b81" },
    { key: "databaseSchemaVersion", value: "0011_legacy_data_continuity" },
  ])("rejects a different independently selected $key", ({ key, value }) => {
    const expected = candidate("full-release"), document = evidence(expected);
    document[key] = value;
    if (key === "scope") document[key] = "core-controlled-beta";
    expect(validateReleaseEvidence(document, expected).errors).toContain(`EVIDENCE_BINDING_MISMATCH:${key}`);
  });

  it("accepts another explicitly reviewed API/schema pair, never hardcodes the repository latest or legacy schema", () => {
    const expected = { ...candidate(), apiContractVersion: "2026-09-06-b81", databaseSchemaVersion: "0094_explicitly_reviewed" };
    expect(validateReleaseEvidence(evidence(expected), expected).ok).toBe(true);
    expect(validateReleaseEvidence(evidence(expected), candidate()).ok).toBe(false);
  });

  it.each(["verify", "postgresContracts", "databaseBackup", "restoreDrill", "apiReadiness", "workerRelease", "alertDelivery"])("requires performed and exactly bound artifact evidence for %s", name => {
    const expected = candidate("full-release");
    for (const replacement of [undefined, { passed: true }, []]) {
      expect(validateReleaseEvidence({ ...evidence(expected), [name]: replacement }, expected).ok).toBe(false);
    }
    for (const field of ["passed", "performed"]) {
      const document = evidence(expected);
      check(document, name)[field] = false;
      expect(validateReleaseEvidence(document, expected).errors).toContain(`CHECK_NOT_PERFORMED_OR_FAILED:${name}`);
    }
    const document = evidence(expected);
    check(document, name).binding = { ...binding(expected), releaseSha: "d".repeat(40) };
    expect(validateReleaseEvidence(document, expected).errors).toContain(`ARTIFACT_BINDING_MISMATCH:${name}`);
  });

  it("rejects malformed candidate values, inherited or additional fields, and oversized strings", () => {
    const expected = candidate(), document = evidence(expected);
    for (const modified of [null, [], {}, { ...expected, releaseSha: "A".repeat(40) },
      { ...expected, apiContractVersion: "latest" }, { ...expected, databaseSchemaVersion: "x".repeat(100_000) },
      { ...expected, scope: "preview" }, { ...expected, schemaVersion: 2 }, { ...expected, secret: "private-marker" },
      Object.create(expected)]) expect(validateReleaseEvidence(document, modified).ok).toBe(false);
  });

  it("does not mistake an artifact boolean or duplicate artifact identity for complete evidence", () => {
    const expected = candidate(), document = evidence(expected);
    check(document, "restoreDrill").artifactId = check(document, "databaseBackup").artifactId;
    expect(validateReleaseEvidence(document, expected).errors).toContain("ARTIFACT_ID_INVALID:restoreDrill");
    for (const artifactSha256 of [null, "", "x".repeat(64)]) {
      check(document, "verify").artifactSha256 = artifactSha256;
      expect(validateReleaseEvidence(document, expected).errors).toContain("ARTIFACT_DIGEST_INVALID:verify");
    }
  });

  it.each([
    { field: "suiteCount", value: 0 }, { field: "suiteCount", value: 1.5 }, { field: "suitesPassed", value: 15 },
    { field: "testsFailed", value: 1 }, { field: "testsSkipped", value: 1 }, { field: "testsPassed", value: 0 },
    { field: "isolatedDatabases", value: false }, { field: "cleanupVerified", value: false },
  ])("rejects incomplete PostgreSQL $field", ({ field, value }) => {
    const expected = candidate(), document = evidence(expected);
    check(document, "postgresContracts")[field] = value;
    expect(validateReleaseEvidence(document, expected).errors).toContain("POSTGRES_CONTRACT_EVIDENCE_INCOMPLETE");
  });

  it.each([
    { field: "backupSha256", value: "d".repeat(64) }, { field: "sourceDatabaseId", value: restoredDatabaseId },
    { field: "restoredDatabaseId", value: sourceDatabaseId }, { field: "restoredSchemaVersion", value: "0093_ai_generation_job_state_authority" },
    { field: "dataVerified", value: false }, { field: "ledgerVerified", value: false },
  ])("requires a distinct restored database and matching backup: $field", ({ field, value }) => {
    const expected = candidate(), document = evidence(expected);
    check(document, "restoreDrill")[field] = value;
    expect(validateReleaseEvidence(document, expected).errors).toContain("RESTORE_EVIDENCE_INVALID");
  });

  it("rejects invalid chronology or a backup that is not a custom dump", () => {
    const expected = candidate(), document = evidence(expected);
    check(document, "databaseBackup").format = "file-exists-only";
    check(document, "restoreDrill").completedAt = "2026-09-05T00:03:00.000Z";
    check(document, "verify").completedAt = "2026-09-05T00:11:00.000Z";
    expect(validateReleaseEvidence(document, expected).errors).toEqual(expect.arrayContaining([
      "BACKUP_EVIDENCE_INVALID", "RESTORE_PRECEDES_BACKUP", "ARTIFACT_TIMESTAMP_INVALID:verify",
    ]));
    for (const generatedAt of [null, "2026-02-30T00:00:00.000Z", "2026-09-05"]) {
      expect(validateReleaseEvidence({ ...document, generatedAt }, expected).errors).toContain("EVIDENCE_TIMESTAMP_INVALID");
    }
  });

  it("uses independently reviewed PostgreSQL totals, not positive self-declared evidence counts", () => {
    const expected = candidate(), document = evidence(expected);
    Object.assign(check(document, "postgresContracts"), { suiteCount: 1, suitesPassed: 1, testsPassed: 1 });
    expect(validateReleaseEvidence(document, expected).errors).toContain("POSTGRES_CONTRACT_EVIDENCE_INCOMPLETE");
    const future = { ...candidate(), postgresSuiteCount: 17, postgresTestCount: 176 };
    const futureEvidence = evidence(future);
    expect(validateReleaseEvidence(futureEvidence, future).ok).toBe(false);
    Object.assign(check(futureEvidence, "postgresContracts"), { suiteCount: 17, suitesPassed: 17, testsPassed: 176 });
    expect(validateReleaseEvidence(futureEvidence, future).ok).toBe(true);
    expect(validateReleaseEvidence(futureEvidence, expected).ok).toBe(false);
    for (const counts of [{ postgresSuiteCount: 0 }, { postgresTestCount: undefined }, { postgresSuiteCount: 1.5 }, { postgresTestCount: "175" }]) {
      expect(validateReleaseEvidence(document, { ...expected, ...counts }).errors).toContain("CANDIDATE_POSTGRES_COUNTS_INVALID");
    }
  });

  it("requires actual readiness receipts and full-release worker/alert success claims", () => {
    const expected = candidate("full-release"), document = evidence(expected);
    check(document, "apiReadiness").httpStatus = 201;
    check(document, "apiReadiness").requestId = "short";
    check(document, "workerRelease").compatible = false;
    check(document, "alertDelivery").delivered = false;
    expect(validateReleaseEvidence(document, expected).errors).toEqual(expect.arrayContaining([
      "READINESS_EVIDENCE_INVALID", "WORKER_RELEASE_NOT_VERIFIED", "ALERT_DELIVERY_NOT_VERIFIED",
    ]));
  });

  it("rejects arbitrary nested evidence without reflecting field names, private values or recursive objects", () => {
    const expected = candidate(), document = evidence(expected);
    const marker = "private-authorization-marker";
    check(document, "verify")[marker] = { token: marker, url: `https://example.test/?secret=${marker}` };
    check(document, "apiReadiness").binding = { ...binding(expected), credential: marker };
    document[marker] = document;
    const result = validateReleaseEvidence(document, expected);
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeLessThanOrEqual(64);
    expect(JSON.stringify(result)).not.toContain(marker);
    expect(JSON.stringify(result)).not.toContain("https:");
    expect(result.deploymentReady).toBe(false);
  });

  it("requires exactly two separately named CLI inputs and refuses legacy or write switches", () => {
    expect(parseReleaseEvidenceArguments(["--evidence", "e.json", "--candidate", "c.json"]))
      .toEqual({ candidatePath: "c.json", evidencePath: "e.json" });
    for (const args of [[], ["old-evidence.json"], ["--candidate", "c.json"], ["--candidate", "c.json", "--candidate", "d.json"],
      ["--apply", "e.json", "--candidate", "c.json"], ["--candidate", "", "--evidence", "e.json"]]) {
      expect(() => parseReleaseEvidenceArguments(args)).toThrow("EVIDENCE_ARGUMENTS_INVALID");
    }
  });

  it("validates bounded independent local files but never executes or approves their claims", () => {
    const expected = candidate();
    withCliArtifacts(expected, evidence(expected), (candidatePath, evidencePath) => {
      const result = spawnSync(process.execPath, [script, "--candidate", candidatePath, "--evidence", evidencePath], { encoding: "utf8", timeout: 10_000 });
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({ ok: true, artifactValidationOnly: true, liveChecksPerformed: false, deploymentReady: false });
      const same = spawnSync(process.execPath, [script, "--candidate", candidatePath, "--evidence", candidatePath], { encoding: "utf8", timeout: 10_000 });
      expect(same.status).toBe(1);
      expect(JSON.parse(same.stderr).errors).toEqual(["CANDIDATE_EVIDENCE_MUST_BE_SEPARATE"]);
    });
  });

  it("bounds CLI bytes and redacts parse failures instead of printing supplied paths or payloads", () => {
    for (const [payload, code] of [["x".repeat(RELEASE_EVIDENCE_MAX_BYTES + 1), "EVIDENCE_FILE_SIZE_INVALID"],
      ["{ synthetic-private-marker not valid JSON", "EVIDENCE_JSON_INVALID"]]) {
      withCliArtifacts(candidate(), payload, (candidatePath, evidencePath) => {
        const result = spawnSync(process.execPath, [script, "--candidate", candidatePath, "--evidence", evidencePath], { encoding: "utf8", timeout: 10_000 });
        expect(result.status).toBe(1);
        expect(JSON.parse(result.stderr).errors).toEqual([code]);
        expect(result.stderr).not.toContain("synthetic-private-marker");
        expect(result.stderr).not.toContain(evidencePath);
      });
    }
  });
});
