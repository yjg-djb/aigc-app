import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  POLICY_ENFORCEMENT_CONSTRAINTS,
  POLICY_ENFORCEMENT_FUNCTION_SIGNATURES,
  validatePolicyEnforcementEvidence,
} from "../../scripts/verify-policy-enforcement-evidence.mjs";

const root = resolve(process.cwd());
const template = JSON.parse(readFileSync(resolve(
  root,
  "ops",
  "policy-enforcement-evidence.example.json",
), "utf8"));
const sql = readFileSync(resolve(
  root,
  "ops",
  "sql",
  "policy-enforcement-preflight.sql",
), "utf8");

const now = Date.parse("2026-08-01T12:00:00.000Z");
const releaseSha = "a".repeat(40);
const migrationVersion = "20260801060925";
const preflightSqlSha256 = "b".repeat(64);

function validEvidence() {
  return {
    ...structuredClone(template),
    projectRef: "c".repeat(20),
    productionProjectRef: "d".repeat(20),
    releaseSha,
    recordedAt: "2026-08-01T11:30:00.000Z",
    preflightSqlSha256,
    typeGeneration: {
      status: "passed",
      drift: false,
      generatedAt: "2026-08-01T11:35:00.000Z",
    },
  };
}

const options = { now, releaseSha, migrationVersion, preflightSqlSha256 };

describe("policy enforcement release evidence", () => {
  it("accepts complete isolated staging evidence", () => {
    expect(validatePolicyEnforcementEvidence(validEvidence(), options)).toEqual({
      ok: true,
      errors: [],
    });
  });

  it("blocks production reuse, stale evidence and a mismatched preflight contract", () => {
    const evidence = validEvidence();
    evidence.environment = "production";
    evidence.productionProjectRef = evidence.projectRef;
    evidence.recordedAt = "2026-07-30T11:30:00.000Z";
    evidence.preflightSqlSha256 = "e".repeat(64);

    const result = validatePolicyEnforcementEvidence(evidence, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "STAGING_REQUIRED",
      "STAGING_NOT_ISOLATED",
      "EVIDENCE_EXPIRED",
      "PREFLIGHT_SQL_MISMATCH",
    ]));
  });

  it("blocks missing functions, browser execute rights and unvalidated constraints", () => {
    const evidence = validEvidence();
    evidence.databaseContract.discoveredFunctionCount = 21;
    evidence.databaseContract.anonExecutableSignatures = [
      "public.create_content_comment_idempotent_v2(uuid)",
    ];
    evidence.databaseContract.unvalidatedConstraints = [
      "public.content_comments.content_comments_policy_summary_v2_check",
    ];

    const result = validatePolicyEnforcementEvidence(evidence, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "FUNCTION_DISCOVERY_INCOMPLETE",
      "DATABASE_CONTRACT_ANON_EXECUTABLE_SIGNATURES",
      "DATABASE_CONTRACT_UNVALIDATED_CONSTRAINTS",
    ]));
  });

  it("blocks deadlocks, consistency violations and lock or plan budget overruns", () => {
    const evidence = validEvidence();
    evidence.concurrency.deadlocksAfter = 1;
    evidence.concurrency.maxObservedLockWaitMs = 2001;
    evidence.concurrency.scenarios[0].consistencyViolations = 1;
    evidence.performance.plans[0].executionTimeMs = 201;

    const result = validatePolicyEnforcementEvidence(evidence, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "DEADLOCK_DETECTED",
      "LOCK_WAIT_BUDGET_EXCEEDED",
      "CONCURRENCY_SCENARIO_FAILED",
      "PLAN_BUDGET_FAILED",
    ]));
  });

  it("rejects evidence containing credentials or raw request material", () => {
    const credentialEvidence = validEvidence();
    credentialEvidence.notes = "postgresql://operator:password@example.invalid/db";
    expect(validatePolicyEnforcementEvidence(credentialEvidence, options).errors)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "SENSITIVE_EVIDENCE_REJECTED" }),
      ]));

    const requestEvidence = validEvidence();
    requestEvidence.rawSql = "select private payload";
    expect(validatePolicyEnforcementEvidence(requestEvidence, options).errors)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "SENSITIVE_EVIDENCE_REJECTED" }),
      ]));
  });

  it("keeps the database preflight read-only, privacy-minimized and in sync", () => {
    expect(sql).not.toMatch(/^\s*(?:alter|call|create|delete|drop|grant|insert|revoke|truncate|update)\b/imu);
    expect(sql).not.toMatch(/(?:pg_stat_activity\s*\.\s*query|activity\.query|query_text)/iu);
    expect(sql).toContain("pg_catalog.pg_stat_database");
    expect(sql).toContain("pg_catalog.pg_stat_activity");
    expect(sql).toContain("pg_catalog.pg_locks");
    expect(sql).toContain("pg_catalog.aclexplode");

    for (const signature of POLICY_ENFORCEMENT_FUNCTION_SIGNATURES) {
      expect(sql).toContain(`('${signature}')`);
    }
    for (const constraint of POLICY_ENFORCEMENT_CONSTRAINTS) {
      const [schema, table, name] = constraint.split(".");
      expect(sql).toContain(`('${schema}','${table}','${name}')`);
    }
  });
});
