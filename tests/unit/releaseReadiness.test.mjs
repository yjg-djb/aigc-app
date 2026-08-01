import { describe, expect, it } from "vitest";

import { evaluateReleaseReadiness } from "../../server/release-readiness.mjs";
import {
  createDeploymentHealthEvidence,
  validateDeploymentHealth,
  validateDeploymentHealthEvidence,
} from "../../scripts/verify-deployment-health.mjs";
import { validateReleaseEvidence } from "../../scripts/release-evidence.mjs";

const releaseSha = "a".repeat(40);
const schemaVersion = "20260726122140";

describe("release readiness", () => {
  it("accepts matching API and database release metadata", () => {
    expect(evaluateReleaseReadiness({
      runtime: { ready: true, status: "ready", inFlightRequests: 0 },
      releaseSha,
      expectedSchemaVersion: schemaVersion,
      databaseSchemaVersion: schemaVersion,
    })).toMatchObject({
      ok: true,
      status: "ready",
      releaseSha,
      schemaCompatible: true,
    });
  });

  it("rejects missing or mismatched database schema probes", () => {
    expect(evaluateReleaseReadiness({
      runtime: { ready: true, status: "ready", inFlightRequests: 0 },
      expectedSchemaVersion: schemaVersion,
      databaseSchemaVersion: "20260726000000",
    })).toMatchObject({
      ok: false,
      status: "schema_version_mismatch",
      reasons: ["schema_version_mismatch"],
    });

    expect(evaluateReleaseReadiness({
      runtime: { ready: true, status: "ready", inFlightRequests: 0 },
      expectedSchemaVersion: schemaVersion,
      schemaProbeFailed: true,
    })).toMatchObject({
      ok: false,
      status: "schema_probe_failed",
      reasons: ["schema_probe_failed"],
    });
  });

  it("requires matching API, database and Worker releases after deployment", () => {
    const readiness = {
      ok: true,
      releaseSha,
      expectedSchemaVersion: schemaVersion,
      databaseSchemaVersion: schemaVersion,
      schemaCompatible: true,
    };
    const worker = {
      ok: true,
      releaseSha,
      expectedWorkerReleaseSha: releaseSha,
      workerReleaseCompatible: true,
    };

    expect(validateDeploymentHealth({
      readiness,
      worker,
      expectedReleaseSha: releaseSha,
      expectedSchemaVersion: schemaVersion,
    })).toEqual({ ok: true, errors: [] });

    expect(validateDeploymentHealth({
      readiness,
      worker: { ...worker, workerReleaseCompatible: false },
      expectedReleaseSha: releaseSha,
      expectedSchemaVersion: schemaVersion,
    })).toMatchObject({ ok: false, errors: ["WORKER_RELEASE_MISMATCH"] });
  });

  it("captures a fresh deployment health artifact without credentials", () => {
    const recordedAt = "2026-07-26T11:55:00.000Z";
    const projectRef = "c".repeat(20);
    const evidence = createDeploymentHealthEvidence({
      environment: "staging",
      projectRef,
      releaseSha,
      schemaVersion,
      recordedAt,
      readinessHttpStatus: 200,
      workerHttpStatus: 200,
      readiness: {
        ok: true,
        releaseSha,
        expectedSchemaVersion: schemaVersion,
        databaseSchemaVersion: schemaVersion,
        schemaCompatible: true,
      },
      worker: {
        ok: true,
        releaseSha,
        expectedWorkerReleaseSha: releaseSha,
        workerReleaseCompatible: true,
      },
    });

    expect(validateDeploymentHealthEvidence(evidence, {
      now: Date.parse("2026-07-26T12:00:00.000Z"),
      expectedEnvironment: "staging",
      expectedProjectRef: projectRef,
      expectedReleaseSha: releaseSha,
      expectedSchemaVersion: schemaVersion,
    })).toEqual({ ok: true, errors: [] });
    expect(JSON.stringify(evidence)).not.toMatch(/(?:secret|password|token)/iu);
  });

  it("blocks production evidence without recent database, Storage and restore proof", () => {
    const now = Date.parse("2026-07-26T12:00:00.000Z");
    const base = {
      environment: "production",
      projectRef: "a".repeat(20),
      releaseSha,
      schemaVersion,
      remoteMigrationVersion: schemaVersion,
      backup: {
        mode: "external",
        createdAt: "2026-07-26T10:00:00.000Z",
        reference: "backup-20260726",
        includesDatabase: true,
        includesStorageObjects: true,
      },
      restoreDrill: {
        status: "passed",
        completedAt: "2026-07-20T10:00:00.000Z",
        targetProjectRef: "b".repeat(20),
      },
    };
    const options = { now, releaseSha, migrationVersion: schemaVersion };

    expect(validateReleaseEvidence(base, options)).toEqual({ ok: true, errors: [] });

    const invalid = validateReleaseEvidence({
      ...base,
      backup: { ...base.backup, includesStorageObjects: false },
      restoreDrill: { ...base.restoreDrill, targetProjectRef: base.projectRef },
    }, options);
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.map(error => error.code)).toEqual([
      "STORAGE_BACKUP_MISSING",
      "UNSAFE_RESTORE_TARGET",
    ]);
  });
});
