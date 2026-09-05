import { describe, expect, it } from "vitest";
import type { Database, DatabaseQueryResult } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { assertEmptyRehearsalDatabase, assertLegacyInvariantsEqual, assertMigrationLedger, assertRehearsalManifest,
  CURRENT_REHEARSAL_HEAD, LATE_REHEARSAL_FAILURE, LEGACY_FIXTURE_IDS, LEGACY_PROJECTIONS, LEGACY_REHEARSAL_HEAD,
  readLegacyInvariants, seedLegacyBaseline } from "../fixtures/mobile-legacy-rehearsal.ts";
import type { LegacyInvariantSummary } from "../fixtures/mobile-legacy-rehearsal.ts";
import { assertRehearsalSnapshotEqual, runLegacyUpgradeScenarios } from "../fixtures/mobile-upgrade-scenarios.ts";
import type { RehearsalDatabaseSnapshot } from "../fixtures/mobile-upgrade-scenarios.ts";

// Pure unit fixtures verify admission and comparison only; SQL execution/rollback/lock/restore evidence comes from the owned PG CLI.
function databaseFixture(name = "synthetic-unique", options: { tableCount?: number; payload?: string; summary?: Partial<LegacyInvariantSummary> } = {}) {
  const statements: string[] = [];
  let transactions = 0;
  const database: Database = {
    async query<Row extends object>(statement: string): Promise<DatabaseQueryResult<Row>> {
      statements.push(statement);
      let rows: readonly object[];
      if (statement.includes("pg_catalog.pg_class")) rows = [{ count: options.tableCount ?? 0 }];
      else if (statement.includes("jsonb_agg")) rows = [{ payload: options.payload ?? '[{"id":"synthetic","created_at":"2026-08-01T00:00:00.123456Z"}]' }];
      else if (statement.includes("identity_count")) rows = [{ identity_count: 3, unpaid_orders: 2, order_total_minor: "5985", stock_quantity: 17,
        provider_invocations: 0, published_creations: 1, private_drafts: 1, comments: 1, ...options.summary }];
      else throw new Error("UNEXPECTED_UNIT_QUERY");
      return { rows: rows as readonly Row[], rowCount: rows.length };
    },
    async run() { transactions += 1; throw new Error("UNIT_FIXTURE_MUST_NOT_EXECUTE_SQL_TRANSACTION"); },
    async health() { return { configured: true, reachable: true, database: name, latencyMs: 0 }; },
    async close() { throw new Error("UNIT_FIXTURE_MUST_NOT_CLOSE_CALLER_DATABASE"); },
  };
  return { database, statements, transactions: () => transactions };
}
const snapshot: RehearsalDatabaseSnapshot = { dataSha256: "a".repeat(64), schemaSha256: "b".repeat(64), sequenceSha256: "c".repeat(64), tableCount: 12, rowCount: 25 };

describe("synthetic legacy migration rehearsal admission and invariants", () => {
  it("pins the actual 0011 baseline and all 82 currently reviewed pending migrations", () => {
    expect(() => assertRehearsalManifest()).not.toThrow();
    expect(postgresSchemaMigrations[10].id).toBe(LEGACY_REHEARSAL_HEAD);
    expect(postgresSchemaMigrations[92].id).toBe(CURRENT_REHEARSAL_HEAD);
    expect(postgresSchemaMigrations.slice(11)).toHaveLength(82);
    expect(new Set(Object.values(LEGACY_FIXTURE_IDS)).size).toBe(Object.values(LEGACY_FIXTURE_IDS).length);
    expect(Object.values(LEGACY_FIXTURE_IDS).every(value => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/u.test(value))).toBe(true);
  });
  it("checks exact IDs and checksums, not merely the highest ledger entry", () => {
    const baseline = postgresSchemaMigrations.slice(0, 11).map(({ id, checksum }) => ({ id, checksum }));
    const current = postgresSchemaMigrations.map(({ id, checksum }) => ({ id, checksum }));
    expect(() => assertMigrationLedger(baseline, 11)).not.toThrow(); expect(() => assertMigrationLedger(current, 93)).not.toThrow();
    for (const rows of [baseline.slice(1), [...baseline, baseline[0]], [...baseline.slice(0, 10), { ...baseline[10], checksum: "0".repeat(64) }],
      [...baseline.slice(0, 10), { ...baseline[10], id: CURRENT_REHEARSAL_HEAD }]]) {
      expect(() => assertMigrationLedger(rows, 11)).toThrow("REHEARSAL_LEDGER_MISMATCH");
    }
  });
  it("uses the real 0073 version default and real 0089 backfill exception rather than injecting a fake SQL failure", async () => {
    const statements: string[] = [];
    const transaction = { async query<Row extends object>(statement: string): Promise<DatabaseQueryResult<Row>> {
      statements.push(statement); return { rows: [], rowCount: 0 };
    } };
    await postgresSchemaMigrations[72].up(transaction); await postgresSchemaMigrations[87].up(transaction); await postgresSchemaMigrations[88].up(transaction);
    expect(statements[0]).toContain("add column version integer not null default 1");
    expect(statements[1]).toContain("AI_DISPLAY_SESSION_CREATE_RECEIPT_BACKFILL_INVALID");
    expect(statements[2]).toContain("binding.key<>'front' and s.version<2");
    expect(statements[2]).toContain(`raise exception '${LATE_REHEARSAL_FAILURE}'`);
  });
  it("rejects nonempty seed targets before any migration or write transaction", async () => {
    const fixture = databaseFixture("occupied", { tableCount: 1 });
    await expect(assertEmptyRehearsalDatabase(fixture.database)).rejects.toThrow("REHEARSAL_DATABASE_NOT_EMPTY");
    await expect(seedLegacyBaseline(fixture.database)).rejects.toThrow("REHEARSAL_DATABASE_NOT_EMPTY");
    expect(fixture.transactions()).toBe(0); expect(fixture.statements.every(statement => statement.includes("pg_catalog.pg_class"))).toBe(true);
  });
  it("compares bounded explicit legacy-column hashes and retains microseconds in database JSON", async () => {
    const first = databaseFixture(), second = databaseFixture();
    const before = await readLegacyInvariants(first.database), after = await readLegacyInvariants(second.database);
    expect(() => assertLegacyInvariantsEqual(before, after)).not.toThrow();
    expect(Object.keys(before.projections)).toEqual(Object.keys(LEGACY_PROJECTIONS));
    expect(first.statements.filter(statement => statement.includes("jsonb_agg")).every(statement => statement.includes("limit 201"))).toBe(true);
    const drift = await readLegacyInvariants(databaseFixture("changed", { payload: '[{"id":"synthetic","created_at":"2026-08-01T00:00:00.123457Z"}]' }).database);
    expect(() => assertLegacyInvariantsEqual(before, drift)).toThrow("REHEARSAL_LEGACY_DATA_CHANGED");
  });
  it("refuses legacy projection reads beyond the finite synthetic fixture budget", async () => {
    const fixture = databaseFixture("too-large", { payload: JSON.stringify(Array.from({ length: 201 }, (_, index) => ({ id: index }))) });
    await expect(readLegacyInvariants(fixture.database)).rejects.toThrow("REHEARSAL_PROJECTION_LIMIT_EXCEEDED");
  });
  it("does not accept monetary or provider-invocation drift with otherwise unchanged row hashes", async () => {
    const before = await readLegacyInvariants(databaseFixture().database);
    for (const summary of [{ order_total_minor: "5986" }, { provider_invocations: 1 }, { stock_quantity: 16 }]) {
      const after = await readLegacyInvariants(databaseFixture("changed", { summary }).database);
      expect(() => assertLegacyInvariantsEqual(before, after)).toThrow("REHEARSAL_LEGACY_DATA_CHANGED");
    }
  });
  it("requires all three exact database hashes and both bounded counts to survive rollback or restore", () => {
    expect(() => assertRehearsalSnapshotEqual(snapshot, { ...snapshot })).not.toThrow();
    for (const changed of [{ ...snapshot, dataSha256: "d".repeat(64) }, { ...snapshot, schemaSha256: "d".repeat(64) },
      { ...snapshot, sequenceSha256: "d".repeat(64) }, { ...snapshot, tableCount: 13 }, { ...snapshot, rowCount: 26 }]) {
      expect(() => assertRehearsalSnapshotEqual(snapshot, changed)).toThrow("REHEARSAL_DATABASE_SNAPSHOT_CHANGED");
    }
    expect(() => assertRehearsalSnapshotEqual({ ...snapshot, dataSha256: "" }, { ...snapshot, dataSha256: "" })).toThrow("REHEARSAL_DATABASE_SNAPSHOT_CHANGED");
  });
  it("refuses aliasing the same database across scenarios before issuing any SQL", async () => {
    const fixture = databaseFixture();
    await expect(runLegacyUpgradeScenarios({ positive: fixture.database, negativeSide: fixture.database, negativeBack: fixture.database,
      concurrent: fixture.database, fresh: fixture.database, readSnapshot: async () => snapshot })).rejects.toThrow("REHEARSAL_DISTINCT_DATABASES_REQUIRED");
    expect(fixture.statements).toEqual([]); expect(fixture.transactions()).toBe(0);
  });
  it("checks every scenario database is empty before modifying even the positive database", async () => {
    const fixtures = [0, 1, 2, 3, 4].map(index => databaseFixture(`isolated-${index}`, { tableCount: index === 4 ? 1 : 0 }));
    await expect(runLegacyUpgradeScenarios({ positive: fixtures[0].database, negativeSide: fixtures[1].database, negativeBack: fixtures[2].database,
      concurrent: fixtures[3].database, fresh: fixtures[4].database, readSnapshot: async () => snapshot })).rejects.toThrow("REHEARSAL_DATABASE_NOT_EMPTY");
    expect(fixtures.every(fixture => fixture.transactions() === 0)).toBe(true);
  });
});
