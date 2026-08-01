import { describe, expect, it } from "vitest";

import {
  EXTERNAL_DEPENDENCY_DEFINITIONS,
  validateExternalDependencies,
} from "../../scripts/verify-external-dependencies.mjs";

const now = Date.parse("2026-08-01T12:00:00.000Z");
const environment = "production";
const projectRef = "a".repeat(20);
const releaseSha = "b".repeat(40);
const schemaVersion = "20260801060925";
const hash = value => value.repeat(64).slice(0, 64);

function validEvidence() {
  return {
    formatVersion: 1,
    environment,
    projectRef,
    releaseSha,
    schemaVersion,
    recordedAt: "2026-08-01T11:50:00.000Z",
    unresolvedDecisionIds: [],
    exceptionIds: [],
    dependencies: EXTERNAL_DEPENDENCY_DEFINITIONS.map((definition, index) => ({
      id: definition.id,
      required: true,
      status: "ready",
      ownerRole: `${definition.id}-operations`,
      providerCode: definition.id === "compliance"
        ? "internal-legal-review"
        : `${definition.id}-provider`,
      decisionHash: hash(String((index + 1) % 10)),
      stopConditionCode: definition.stopConditionCode,
      credential: definition.credentialRequired ? {
        source: index === 5 ? "managed-provider" : "deployment-vault",
        referenceHash: hash("a"),
        verifiedAt: "2026-08-01T11:45:00.000Z",
        rotationDueAt: "2026-11-01T00:00:00.000Z",
        rotationRunbookHash: hash("c"),
      } : null,
      recovery: {
        status: "passed",
        completedAt: "2026-07-25T10:00:00.000Z",
        evidenceHash: hash("d"),
      },
      checks: definition.checks.map(checkId => ({
        id: checkId,
        status: "passed",
        completedAt: "2026-08-01T11:40:00.000Z",
        evidenceHash: hash("e"),
      })),
    })),
  };
}

const options = {
  now,
  expectedEnvironment: environment,
  expectedProjectRef: projectRef,
  expectedReleaseSha: releaseSha,
  expectedSchemaVersion: schemaVersion,
};

describe("external dependency release evidence", () => {
  it("accepts a complete, fresh and secret-free production matrix", () => {
    expect(validateExternalDependencies(validEvidence(), options)).toEqual({
      ok: true,
      errors: [],
      summary: {
        environment,
        projectRef,
        dependencyCount: 8,
        readyCount: 8,
      },
    });
  });

  it("fails closed when a dependency is missing or a decision remains open", () => {
    const evidence = validEvidence();
    evidence.dependencies.pop();
    evidence.unresolvedDecisionIds.push("select-alert-provider");

    const result = validateExternalDependencies(evidence, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "EXTERNAL_DEPENDENCY_DECISIONS_OPEN",
      "EXTERNAL_DEPENDENCY_SET_INVALID",
    ]));
  });

  it("rejects placeholders, bypass exceptions and an unready dependency", () => {
    const evidence = validEvidence();
    const payment = evidence.dependencies[0];
    payment.status = "blocked";
    payment.ownerRole = "unassigned";
    payment.providerCode = "replace-provider";
    evidence.exceptionIds.push("temporary-payment-bypass");

    const result = validateExternalDependencies(evidence, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "EXTERNAL_DEPENDENCY_EXCEPTIONS_OPEN",
      "EXTERNAL_DEPENDENCY_NOT_READY",
      "EXTERNAL_DEPENDENCY_OWNER_INVALID",
      "EXTERNAL_DEPENDENCY_PROVIDER_INVALID",
    ]));
  });

  it("allows one payment channel to be explicitly excluded by a hashed launch decision", () => {
    const evidence = validEvidence();
    const alipay = evidence.dependencies.find(item => item.id === "payment-alipay");
    alipay.required = false;
    alipay.status = "not-required";
    alipay.providerCode = "not-required-by-launch-scope";
    alipay.credential = null;
    alipay.recovery = null;
    alipay.checks = [];

    const result = validateExternalDependencies(evidence, options);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("does not allow both payment channels or a core dependency to be disabled", () => {
    const evidence = validEvidence();
    for (const id of ["payment-wechat", "payment-alipay"]) {
      const payment = evidence.dependencies.find(item => item.id === id);
      payment.required = false;
      payment.status = "not-required";
      payment.providerCode = "not-required-by-launch-scope";
      payment.credential = null;
      payment.recovery = null;
      payment.checks = [];
    }
    evidence.dependencies.find(item => item.id === "smtp-auth").required = false;

    const result = validateExternalDependencies(evidence, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "EXTERNAL_PAYMENT_CHANNEL_REQUIRED",
      "EXTERNAL_DEPENDENCY_CANNOT_BE_DISABLED",
    ]));
  });

  it("rejects stale checks, expired recovery evidence and unsafe rotation dates", () => {
    const evidence = validEvidence();
    const smtp = evidence.dependencies.find(item => item.id === "smtp-auth");
    smtp.credential.verifiedAt = "2026-07-30T00:00:00.000Z";
    smtp.credential.rotationDueAt = "2028-01-01T00:00:00.000Z";
    smtp.recovery.completedAt = "2026-01-01T00:00:00.000Z";
    smtp.checks[0].completedAt = "2026-07-30T00:00:00.000Z";

    const result = validateExternalDependencies(evidence, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "EXTERNAL_DEPENDENCY_CREDENTIAL_NOT_VERIFIED",
      "EXTERNAL_DEPENDENCY_ROTATION_INVALID",
      "EXTERNAL_DEPENDENCY_RECOVERY_NOT_PASSED",
      "EXTERNAL_DEPENDENCY_CHECK_NOT_PASSED",
    ]));
  });

  it("rejects raw credential material and credentials on compliance evidence", () => {
    const evidence = validEvidence();
    evidence.dependencies[0].credential.apiKey = "should-never-be-recorded";
    evidence.dependencies.at(-1).credential = {
      source: "deployment-vault",
    };

    const result = validateExternalDependencies(evidence, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "EXTERNAL_DEPENDENCY_CREDENTIAL_FIELDS_INVALID",
      "EXTERNAL_DEPENDENCY_CREDENTIAL_NOT_APPLICABLE",
      "EXTERNAL_DEPENDENCY_SENSITIVE_MATERIAL_REJECTED",
    ]));
  });
});
