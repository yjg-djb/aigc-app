import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  EXTERNAL_DEPENDENCY_DEFINITIONS,
} from "../../scripts/verify-external-dependencies.mjs";
import {
  isSafeRelativeArtifactPath,
  loadReleaseGateBundle,
  validateReleaseGate,
} from "../../scripts/verify-release-gate.mjs";

const root = resolve(process.cwd());
const policyTemplate = JSON.parse(readFileSync(resolve(
  root,
  "ops",
  "policy-enforcement-evidence.example.json",
), "utf8"));

const now = Date.parse("2026-08-01T12:00:00.000Z");
const releaseSha = "a".repeat(40);
const migrationVersion = "20260801060925";
const preflightSqlSha256 = "b".repeat(64);
const runtimeConfigContractSha256 = "c".repeat(64);
const productionProjectRef = "c".repeat(20);
const stagingProjectRef = "d".repeat(20);
const retainUntil = new Date(now + 180 * 24 * 60 * 60 * 1000).toISOString();

function validBundle() {
  const releaseEvidence = {
    environment: "production",
    projectRef: productionProjectRef,
    releaseSha,
    schemaVersion: migrationVersion,
    remoteMigrationVersion: migrationVersion,
    backup: {
      mode: "external",
      createdAt: "2026-08-01T10:00:00.000Z",
      reference: "backup-20260801",
      includesDatabase: true,
      includesStorageObjects: true,
    },
    restoreDrill: {
      status: "passed",
      completedAt: "2026-07-25T10:00:00.000Z",
      targetProjectRef: stagingProjectRef,
    },
  };
  const policyEvidence = {
    ...structuredClone(policyTemplate),
    projectRef: stagingProjectRef,
    productionProjectRef,
    releaseSha,
    recordedAt: "2026-08-01T11:40:00.000Z",
    preflightSqlSha256,
    typeGeneration: {
      status: "passed",
      drift: false,
      generatedAt: "2026-08-01T11:42:00.000Z",
    },
  };
  const healthEvidence = {
    environment: "production",
    projectRef: productionProjectRef,
    releaseSha,
    schemaVersion: migrationVersion,
    recordedAt: "2026-08-01T11:55:00.000Z",
    readinessHttpStatus: 200,
    workerHttpStatus: 200,
    readiness: {
      ok: true,
      status: "ready",
      releaseSha,
      expectedSchemaVersion: migrationVersion,
      databaseSchemaVersion: migrationVersion,
      schemaCompatible: true,
    },
    worker: {
      ok: true,
      releaseSha,
      expectedWorkerReleaseSha: releaseSha,
      workerReleaseCompatible: true,
    },
  };
  const externalDependencies = {
    formatVersion: 1,
    environment: "production",
    projectRef: productionProjectRef,
    releaseSha,
    schemaVersion: migrationVersion,
    recordedAt: "2026-08-01T11:50:00.000Z",
    unresolvedDecisionIds: [],
    exceptionIds: [],
    dependencies: EXTERNAL_DEPENDENCY_DEFINITIONS.map((definition, index) => {
      const notRequired = definition.id === "payment-alipay";
      const providerCode = {
        "payment-wechat": "wechat-pay-v3",
        "payment-alipay": "not-required-by-launch-scope",
        "ai-provider": "doubao",
        alerting: "pagerduty",
        compliance: "internal-legal-review",
      }[definition.id] || `${definition.id}-provider`;
      return {
        id: definition.id,
        required: !notRequired,
        status: notRequired ? "not-required" : "ready",
        ownerRole: `${definition.id}-operations`,
        providerCode,
        decisionHash: String((index + 1) % 10).repeat(64),
        stopConditionCode: definition.stopConditionCode,
        credential: notRequired ? null : definition.credentialRequired ? {
          source: "deployment-vault",
          referenceHash: "4".repeat(64),
          verifiedAt: "2026-08-01T11:45:00.000Z",
          rotationDueAt: "2026-11-01T00:00:00.000Z",
          rotationRunbookHash: "5".repeat(64),
        } : null,
        recovery: notRequired ? null : {
          status: "passed",
          completedAt: "2026-07-25T10:00:00.000Z",
          evidenceHash: "6".repeat(64),
        },
        checks: notRequired ? [] : definition.checks.map(id => ({
          id,
          status: "passed",
          completedAt: id === "runtime-config"
            ? "2026-08-01T11:52:00.000Z"
            : "2026-08-01T11:40:00.000Z",
          evidenceHash: id === "runtime-config"
            ? "5".repeat(64)
            : "7".repeat(64),
        })),
      };
    }),
  };
  const runtimeConfiguration = {
    formatVersion: 1,
    recordedAt: "2026-08-01T11:52:00.000Z",
    contractSha256: runtimeConfigContractSha256,
    environment: "production",
    projectRef: productionProjectRef,
    releaseSha,
    schemaVersion: migrationVersion,
    ok: true,
    errors: [],
    summary: {
      checkedVariableCount: 58,
      selectedPaymentIds: ["payment-wechat"],
      aiProvider: "doubao",
      alertProvider: "pagerduty",
      sensitiveValueCount: 0,
    },
  };

  const hashes = {
    "release-evidence": "1".repeat(64),
    "policy-enforcement-evidence": "2".repeat(64),
    "deployment-health": "3".repeat(64),
    "external-dependencies": "4".repeat(64),
    "runtime-config": "5".repeat(64),
  };
  const createdAt = {
    "release-evidence": "2026-08-01T11:45:00.000Z",
    "policy-enforcement-evidence": policyEvidence.recordedAt,
    "deployment-health": healthEvidence.recordedAt,
    "external-dependencies": externalDependencies.recordedAt,
    "runtime-config": runtimeConfiguration.recordedAt,
  };
  const manifest = {
    formatVersion: 1,
    environment: "production",
    projectRef: productionProjectRef,
    productionProjectRef,
    releaseSha,
    schemaVersion: migrationVersion,
    createdAt: "2026-08-01T12:00:00.000Z",
    retentionDays: 180,
    retainUntil,
    artifacts: [
      ["release-evidence", "release-evidence.json"],
      ["policy-enforcement-evidence", "policy-enforcement-evidence.json"],
      ["deployment-health", "deployment-health.json"],
      ["external-dependencies", "external-dependencies.json"],
      ["runtime-config", "runtime-config.json"],
    ].map(([id, path]) => ({
      id,
      path,
      sha256: hashes[id],
      createdAt: createdAt[id],
      retainUntil,
    })),
  };
  const artifactContents = {
    "release-evidence": {
      evidence: releaseEvidence,
      sha256: hashes["release-evidence"],
    },
    "policy-enforcement-evidence": {
      evidence: policyEvidence,
      sha256: hashes["policy-enforcement-evidence"],
    },
    "deployment-health": {
      evidence: healthEvidence,
      sha256: hashes["deployment-health"],
    },
    "external-dependencies": {
      evidence: externalDependencies,
      sha256: hashes["external-dependencies"],
    },
    "runtime-config": {
      evidence: runtimeConfiguration,
      sha256: hashes["runtime-config"],
    },
  };

  return { manifest, artifactContents };
}

const options = {
  now,
  releaseSha,
  migrationVersion,
  preflightSqlSha256,
  runtimeConfigContractSha256,
};

describe("unified release gate", () => {
  it("accepts one consistent production evidence bundle", () => {
    const { manifest, artifactContents } = validBundle();
    expect(validateReleaseGate(manifest, artifactContents, options)).toEqual({
      ok: true,
      errors: [],
      summary: {
        environment: "production",
        projectRef: productionProjectRef,
        releaseSha,
        schemaVersion: migrationVersion,
        retentionDays: 180,
        artifactCount: 5,
      },
    });
  });

  it("loads and hashes a real evidence directory without following external paths", () => {
    const directory = mkdtempSync(join(tmpdir(), "ido-release-gate-"));
    try {
      const { manifest, artifactContents } = validBundle();
      const runtimeRaw = `${JSON.stringify(
        artifactContents["runtime-config"].evidence,
        null,
        2,
      )}\n`;
      const runtimeHash = createHash("sha256").update(runtimeRaw).digest("hex");
      for (const dependency of artifactContents["external-dependencies"].evidence.dependencies) {
        const runtimeCheck = dependency.checks?.find(item => item.id === "runtime-config");
        if (runtimeCheck) runtimeCheck.evidenceHash = runtimeHash;
      }
      for (const definition of manifest.artifacts) {
        const raw = `${JSON.stringify(artifactContents[definition.id].evidence, null, 2)}\n`;
        definition.sha256 = createHash("sha256").update(raw).digest("hex");
        writeFileSync(join(directory, definition.path), raw, "utf8");
      }
      const manifestPath = join(directory, "release-gate.json");
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

      const loaded = loadReleaseGateBundle(manifestPath);
      expect(validateReleaseGate(
        loaded.manifest,
        loaded.artifactContents,
        options,
      ).ok).toBe(true);
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it("blocks mixed projects, releases and evidence hashes", () => {
    const { manifest, artifactContents } = validBundle();
    manifest.releaseSha = "e".repeat(40);
    manifest.artifacts[0].sha256 = "f".repeat(64);
    artifactContents["release-evidence"].evidence.projectRef = stagingProjectRef;

    const result = validateReleaseGate(manifest, artifactContents, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "GATE_RELEASE_MISMATCH",
      "GATE_ARTIFACT_HASH_MISMATCH",
      "RELEASE_TARGET_MISMATCH",
    ]));
  });

  it("blocks stale or incompatible deployment health", () => {
    const { manifest, artifactContents } = validBundle();
    const health = artifactContents["deployment-health"].evidence;
    health.recordedAt = "2026-08-01T11:40:00.000Z";
    health.worker.workerReleaseCompatible = false;
    manifest.artifacts.find(item => item.id === "deployment-health").createdAt
      = health.recordedAt;

    const result = validateReleaseGate(manifest, artifactContents, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "HEALTH_EVIDENCE_EXPIRED",
      "HEALTH_WORKER_RELEASE_MISMATCH",
    ]));
  });

  it("blocks an unready or sensitive external dependency matrix", () => {
    const { manifest, artifactContents } = validBundle();
    const matrix = artifactContents["external-dependencies"].evidence;
    matrix.dependencies[0].status = "blocked";
    matrix.dependencies[0].credential.apiKey = "must-not-be-recorded";

    const result = validateReleaseGate(manifest, artifactContents, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "EXTERNAL_DEPENDENCY_NOT_READY",
      "EXTERNAL_DEPENDENCY_SENSITIVE_MATERIAL_REJECTED",
      "GATE_SENSITIVE_MATERIAL_REJECTED",
    ]));
  });

  it("blocks runtime evidence drift and a dependency bound to another runtime hash", () => {
    const { manifest, artifactContents } = validBundle();
    artifactContents["runtime-config"].evidence.summary.aiProvider = "openai";
    const runtimeCheck = artifactContents["external-dependencies"].evidence
      .dependencies.find(item => item.id === "ai-provider")
      .checks.find(item => item.id === "runtime-config");
    runtimeCheck.evidenceHash = "9".repeat(64);

    const result = validateReleaseGate(manifest, artifactContents, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "RUNTIME_EVIDENCE_AI_PROVIDER_MISMATCH",
      "RUNTIME_EXTERNAL_BINDING_MISMATCH",
    ]));
  });

  it("blocks short retention and incomplete or duplicated artifact sets", () => {
    const { manifest, artifactContents } = validBundle();
    manifest.retentionDays = 30;
    manifest.retainUntil = "2026-08-31T12:00:00.000Z";
    manifest.artifacts[2] = {
      ...manifest.artifacts[1],
      path: manifest.artifacts[0].path,
    };

    const result = validateReleaseGate(manifest, artifactContents, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "GATE_RETENTION_TOO_SHORT",
      "GATE_RETAIN_UNTIL_INVALID",
      "GATE_ARTIFACT_SET_INVALID",
      "GATE_ARTIFACT_PATH_REUSED",
    ]));
  });

  it("rejects path traversal, absolute paths and Windows separator ambiguity", () => {
    expect(isSafeRelativeArtifactPath("evidence/release.json")).toBe(true);
    expect(isSafeRelativeArtifactPath("../release.json")).toBe(false);
    expect(isSafeRelativeArtifactPath("C:/release.json")).toBe(false);
    expect(isSafeRelativeArtifactPath("evidence\\release.json")).toBe(false);
    expect(isSafeRelativeArtifactPath("evidence//release.json")).toBe(false);
    expect(isSafeRelativeArtifactPath("release.txt")).toBe(false);
  });

  it("rejects secrets and raw business material across every artifact", () => {
    const { manifest, artifactContents } = validBundle();
    artifactContents["deployment-health"].evidence.notes
      = "postgresql://operator:credential@example.invalid/app";

    const result = validateReleaseGate(manifest, artifactContents, options);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "GATE_SENSITIVE_MATERIAL_REJECTED" }),
    ]));
  });
});
