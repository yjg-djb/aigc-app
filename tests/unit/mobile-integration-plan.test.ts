import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import plan from "../../config/mobile-integration-rehearsal-plan.json";
import { API_CONTRACT_VERSION } from "../../server/api/contracts.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { buildIntegrationInventory, inspectCompatibility, migrationManifestDigest, migrationSqlSignals, readIntegrationSources,
  validateIntegrationPlan } from "../../scripts/inspect-mobile-integration-plan.ts";

describe("static integration preparation is complete without granting execution", () => {
  it("pins all 93 migration fingerprints and covers the 82 pending entries exactly once", () => {
    const result = validateIntegrationPlan(plan, postgresSchemaMigrations, API_CONTRACT_VERSION);
    expect(result).toMatchObject({ planValid: true, errors: [], baselineIndex: 10 });
    expect(plan.target.manifestSha256).toBe(migrationManifestDigest(postgresSchemaMigrations));
    expect(result.groups).toHaveLength(6);
    expect(result.groups.reduce((count, group) => count + group.through - group.from + 1, 0)).toBe(82);
  });

  it("rejects omissions, overlaps, reversed ranges and duplicate review groups", () => {
    const groups = plan.migrationGroups;
    for (const migrationGroups of [[], groups.slice(1), groups.slice(0, -1), [...groups, groups[0]],
      [{ ...groups[0], through: groups[0].through + 1 }, ...groups.slice(1)],
      [{ ...groups[0], from: groups[0].from + 1 }, ...groups.slice(1)],
      [{ ...groups[0], from: 19, through: 12 }, ...groups.slice(1)]]) {
      expect(validateIntegrationPlan({ ...plan, migrationGroups }, postgresSchemaMigrations, API_CONTRACT_VERSION).planValid).toBe(false);
    }
  });

  it("rejects future migrations, changed checksums, sequence drift and changed API", () => {
    const last = postgresSchemaMigrations.at(-1)!;
    for (const migrations of [postgresSchemaMigrations.slice(0, -1),
      [...postgresSchemaMigrations, { ...last, id: "0094_unreviewed" }],
      [{ ...postgresSchemaMigrations[0], checksum: "a".repeat(64) }, ...postgresSchemaMigrations.slice(1)],
      [postgresSchemaMigrations[1], postgresSchemaMigrations[0], ...postgresSchemaMigrations.slice(2)]]) {
      expect(validateIntegrationPlan(plan, migrations, API_CONTRACT_VERSION).planValid).toBe(false);
    }
    expect(validateIntegrationPlan(plan, postgresSchemaMigrations, "new-contract").errors).toContain("TARGET_SOURCE_DRIFT");
  });

  it("cannot promote the preparation plan or remove authority restrictions", () => {
    for (const status of ["ready", "approved", "complete", undefined]) {
      expect(validateIntegrationPlan({ ...plan, status }, postgresSchemaMigrations, API_CONTRACT_VERSION).errors).toContain("PLAN_NOT_PREPARATION_ONLY");
    }
    for (const key of Object.keys(plan.constraints)) {
      for (const value of [true, undefined, "false"]) {
        const result = validateIntegrationPlan({ ...plan, constraints: { ...plan.constraints, [key]: value } }, postgresSchemaMigrations, API_CONTRACT_VERSION);
        expect(result.errors).toContain(`AUTHORITY_NOT_CLOSED:${key}`);
      }
    }
  });

  it("rejects incomplete or purportedly passed database rehearsal evidence", () => {
    const scenarios = plan.requiredRehearsals;
    for (const requiredRehearsals of [scenarios.slice(1), [...scenarios, scenarios[0]],
      [{ ...scenarios[0], status: "passed" }, ...scenarios.slice(1)],
      [{ ...scenarios[0], requirement: "" }, ...scenarios.slice(1)]]) {
      expect(validateIntegrationPlan({ ...plan, requiredRehearsals }, postgresSchemaMigrations, API_CONTRACT_VERSION).errors)
        .toContain("REHEARSAL_EVIDENCE_NOT_PENDING_OR_INCOMPLETE");
    }
  });

  it("collects SQL signals, original failure codes and checksums, never a passing release", async () => {
    const sources = await readIntegrationSources();
    const report = await buildIntegrationInventory(plan, sources);
    expect(report).toMatchObject({ reportKind: "static-preparation-inventory", planValid: true,
      sqlExecuted: false, liveChecksPerformed: false, deploymentReady: false, pendingMigrationCount: 82 });
    expect(report.inventory).toHaveLength(82);
    expect(report.inventory.find(item => item.id.startsWith("0089_"))?.failureCodes).toContain("AI_DISPLAY_ANGLE_RECEIPT_BACKFILL_VERSION_INVALID");
    expect(report.pendingRehearsals).toHaveLength(8);
    expect(report.compatibility).toMatchObject({ mobileApiVersion: "2026-09-05-b80", mobileSchemaVersion: plan.target.schemaId, serverApiVersion: "2026-09-05-b80",
      releaseVerifierSchema: null, releaseVerifierMode: "independent-candidate-v2", runnerIsolationMarkersPresent: true,
      staticMarkersOnly: true, listedPostgresSuites: 22, discoveredPostgresSuites: sources.postgresSuites.length });
    // New suites must remain visible as pending coverage; this historical plan is not a release gate.
    expect(report.compatibility.omittedSuites.length).toBe(sources.postgresSuites.length - 22);
    expect(report.blockers.includes("POSTGRES_RUNNER_SUITE_COVERAGE_INCOMPLETE"))
      .toBe(report.compatibility.omittedSuites.length > 0);
    expect(report.blockers).not.toContain("MOBILE_SERVER_API_CONTRACT_MISMATCH");
    expect(report.blockers).not.toContain("MOBILE_SERVER_SCHEMA_CONTRACT_MISMATCH");
    expect(report.blockers).not.toContain("RELEASE_VERIFIER_CANDIDATE_BINDING_MISSING");
    expect(report.blockers).toContain("DATABASE_REHEARSALS_NOT_EXECUTED");
    expect(JSON.stringify(report)).not.toContain("create table");
  });

  it("does not confuse missing source markers with compatible versions", () => {
    const result = inspectCompatibility({ baselineEvidence: "", mobileRuntime: "", releaseVerifier: "", postgresRunner: "", postgresPolicy: "", postgresSuites: ["commerce-postgres.test.ts"] }, plan.target.schemaId, API_CONTRACT_VERSION);
    expect(result.blockers).toEqual(["MOBILE_SERVER_API_CONTRACT_MISMATCH", "MOBILE_SERVER_SCHEMA_CONTRACT_MISMATCH",
      "RELEASE_VERIFIER_CANDIDATE_BINDING_MISSING", "POSTGRES_RUNNER_SUITE_COVERAGE_INCOMPLETE", "POSTGRES_RUNNER_ISOLATION_PROTOCOL_MISSING"]);
  });

  it("detects absent tooling, inventory drift and shared teardown without treating source markers as execution", async () => {
    const sources = await readIntegrationSources();
    for (const [override, code] of [
      [{ releaseVerifier: "databaseSchemaVersion === '0093_ai_generation_job_state_authority'" }, "RELEASE_VERIFIER_CANDIDATE_BINDING_MISSING"],
      [{ postgresPolicy: "" }, "POSTGRES_RUNNER_SUITE_COVERAGE_INCOMPLETE"],
      [{ postgresRunner: "" }, "POSTGRES_RUNNER_ISOLATION_PROTOCOL_MISSING"],
      [{ postgresSuites: [...sources.postgresSuites, "future-postgres.test.ts"] }, "POSTGRES_RUNNER_SUITE_COVERAGE_INCOMPLETE"],
      [{ postgresRunner: sources.postgresRunner + "\ndocker compose down --volumes" }, "POSTGRES_RUNNER_SHARED_COMPOSE_LIFECYCLE"],
    ] as const) {
      const report = await buildIntegrationInventory(plan, { ...sources, ...override });
      expect(report.blockers).toContain(code);
      expect(report.deploymentReady).toBe(false);
      expect(report.liveChecksPerformed).toBe(false);
    }
  });

  it("detects independently pinned mobile API/schema drift without accepting deployment", async () => {
    const sources = await readIntegrationSources();
    for (const [before, after, blocker] of [
      [API_CONTRACT_VERSION, "2026-08-13-b13", "MOBILE_SERVER_API_CONTRACT_MISMATCH"],
      [plan.target.schemaId, "0011_legacy_data_continuity", "MOBILE_SERVER_SCHEMA_CONTRACT_MISMATCH"],
    ]) {
      const report = await buildIntegrationInventory(plan, { ...sources, mobileRuntime: sources.mobileRuntime.replace(before, after) });
      expect(report.blockers).toContain(blocker);
      expect(report.deploymentReady).toBe(false);
    }
  });

  it("labels static patterns as signals including function bodies, not execution outcomes", () => {
    const result = migrationSqlSignals("create function f() returns void as $$ begin raise exception 'EXAMPLE_INVALID'; update t set a=1; end $$ language plpgsql;");
    expect(result).toEqual({ signals: ["historical-data-rejection", "existing-data-write"], failureCodes: ["EXAMPLE_INVALID"] });
  });

  it("requires recorded baseline provenance and validates the plan before invoking any SQL recorder", async () => {
    const sources = await readIntegrationSources(), migrations = postgresSchemaMigrations.map(item => ({ ...item, up: vi.fn(item.up) }));
    await expect(buildIntegrationInventory({ ...plan, status: "ready" }, sources, migrations)).rejects.toThrow("INTEGRATION_PLAN_INVALID");
    expect(migrations.every(item => item.up.mock.calls.length === 0)).toBe(true);
    await expect(buildIntegrationInventory(plan, { ...sources, baselineEvidence: "" })).rejects.toThrow("RECORDED_BASELINE_EVIDENCE_MISMATCH");
  });

  it("rejects unrecorded or checksum-inconsistent SQL instead of claiming a complete inventory", async () => {
    const sources = await readIntegrationSources();
    for (const up of [async () => {}, async (transaction: Parameters<(typeof postgresSchemaMigrations)[number]["up"]>[0]) => { await transaction.query("unexpected SQL"); }]) {
      const migrations = postgresSchemaMigrations.map((item, index) => index === 11 ? { ...item, up } : item);
      await expect(buildIntegrationInventory(plan, sources, migrations)).rejects.toThrow(/MIGRATION_CAPTURE_(EMPTY|CHECKSUM_MISMATCH)/u);
    }
  });

  it("runs as a read-only CLI from any cwd and refuses database/apply arguments", () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
    const script = resolve(root, "scripts/inspect-mobile-integration-plan.ts");
    const stdout = execFileSync(process.execPath, [script, "--json"], { cwd: resolve(root, "apps/mobile"), encoding: "utf8" });
    expect(JSON.parse(stdout)).toMatchObject({ planValid: true, deploymentReady: false, sqlExecuted: false });
    expect(() => execFileSync(process.execPath, [script, "--apply"], { stdio: "pipe" })).toThrow();
    expect(() => execFileSync(process.execPath, [script, "--database-url", "not-a-real-target"], { stdio: "pipe" })).toThrow();
  });

  it("does not import a database driver, execution runner or network client", async () => {
    const source = await readFile("scripts/inspect-mobile-integration-plan.ts", "utf8");
    expect(source.replace(/^import type .*;\r?\n/gmu, "")).not.toMatch(/from\s+["'](?:pg|node:child_process|node:https?|.*\/database\.ts)["']/u);
    expect(source).not.toMatch(/\b(?:fetch|applyPostgresMigrations|createPostgresDatabase|execFile|spawn)\s*\(/u);
    expect(source).not.toMatch(/process\.env/u);
  });
});
