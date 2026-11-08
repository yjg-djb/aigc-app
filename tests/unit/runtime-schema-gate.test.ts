// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { PostgresMigration } from "../../server/storage/postgres/migrations.ts";
import { initializePostgresSchemaGate, readPostgresSchemaGate } from "../../server/storage/postgres/runtime-schema-gate.ts";

type Row = { id: string; checksum: string };
function harness(initial: readonly Row[] | null = null) {
  let rows = initial === null ? null : [...initial], transactions = 0, failRead = false, rollbackCount = 0;
  const statements: string[] = [], applied: string[] = [];
  const migrations: PostgresMigration[] = [1, 2, 3].map(n => ({ id: `000${n}_fixture`, checksum: String(n).repeat(64),
    up: async tx => { applied.push(String(n)); await tx.query(`select fixture_${n}`); } }));
  const database: Database = {
    async query<Result extends object>(statement: string, parameters: readonly unknown[] = []) {
      statements.push(statement);
      let result: readonly object[] = [];
      if (failRead) throw new Error("private database connection detail");
      if (statement.startsWith("select to_regclass")) result = [{ present: rows !== null }];
      else if (statement.startsWith("select id")) result = [...(rows ?? [])].sort((a, b) => a.id.localeCompare(b.id)).slice(0, Number(parameters[0] ?? 100));
      else if (statement.includes("create table if not exists app_schema_migrations")) rows ??= [];
      else if (statement.startsWith("insert into app_schema_migrations")) rows!.push({ id: String(parameters[0]), checksum: String(parameters[1]) });
      else if (!statement.startsWith("select pg_advisory_xact_lock") && !statement.startsWith("select fixture_")
        && statement !== "set local search_path = public, pg_catalog") throw new Error("UNEXPECTED_SYNTHETIC_QUERY");
      return { rows: result as readonly Result[], rowCount: result.length };
    },
    async run(operation) {
      transactions += 1; const saved = rows === null ? null : [...rows];
      try { return await operation(database); } catch (cause) { rows = saved; rollbackCount += 1; throw cause; }
    },
    health: async () => ({ configured: true, reachable: true, database: "synthetic-schema-gate", latencyMs: 0 }),
    close: async () => { throw new Error("GATE_MUST_NOT_CLOSE_CALLER_POOL"); },
  };
  return { database, migrations, statements, applied, rows: () => rows, transactions: () => transactions,
    rollbackCount: () => rollbackCount, replace: (next: readonly Row[] | null) => { rows = next === null ? null : next.map(({ id, checksum }) => ({ id, checksum })); },
    failRead: () => { failRead = true; } };
}
describe("live PostgreSQL runtime schema gate", () => {
  it("requires an independently configured exact server head before any DB I/O", async () => {
    for (const expected of ["", "0002_fixture", "9999_future", " 0003_fixture "]) {
      const test = harness();
      expect(await readPostgresSchemaGate(test.database, test.migrations, expected)).toMatchObject({ compatible: false, status: "schema_configuration_invalid" });
      await expect(initializePostgresSchemaGate(test.database, test.migrations, expected)).rejects.toThrow("SCHEMA_CONFIGURATION_INVALID");
      expect(test.statements).toEqual([]);
    }
  });
  it("requires a nonempty, ordered, unique, valid reviewed manifest", async () => {
    const test = harness();
    for (const migrations of [[], [...test.migrations].reverse(), [test.migrations[0], test.migrations[0]],
      [{ ...test.migrations[0], checksum: "invalid" }]]) {
      expect((await readPostgresSchemaGate(test.database, migrations, migrations.at(-1)?.id ?? "")).compatible).toBe(false);
    }
    expect(test.statements).toEqual([]);
  });
  it("distinguishes an absent ledger from a complete matching ledger", async () => {
    const test = harness();
    expect(await readPostgresSchemaGate(test.database, test.migrations, "0003_fixture")).toEqual({ compatible: false, status: "schema_ledger_missing", databaseSchemaVersion: null });
    test.replace(test.migrations);
    expect(await readPostgresSchemaGate(test.database, test.migrations, "0003_fixture")).toEqual({ compatible: true, status: "ready", databaseSchemaVersion: "0003_fixture" });
  });
  it.each(["missing", "future", "checksum", "duplicate", "unknown"])("rejects %s ledger evidence without trusting the head alone", async kind => {
    const test = harness(); let rows: Row[] = test.migrations.map(({ id, checksum }) => ({ id, checksum }));
    if (kind === "missing") rows = rows.slice(1);
    if (kind === "future") rows.push({ id: "0004_future", checksum: "4".repeat(64) });
    if (kind === "checksum") rows[0]!.checksum = "a".repeat(64);
    if (kind === "duplicate") rows[0] = rows[1]!;
    if (kind === "unknown") rows[0]!.id = "0001_unknown";
    test.replace(rows);
    expect((await readPostgresSchemaGate(test.database, test.migrations, "0003_fixture")).status).toBe("schema_ledger_mismatch");
    await expect(initializePostgresSchemaGate(test.database, test.migrations, "0003_fixture")).rejects.toThrow("SCHEMA_LEDGER_PREFIX_INVALID");
    expect(test.applied).toEqual([]); expect(test.rollbackCount()).toBe(1);
  });
  it("does not cache readiness after another writer changes the schema ledger", async () => {
    const test = harness(); test.replace(test.migrations);
    expect((await readPostgresSchemaGate(test.database, test.migrations, "0003_fixture")).compatible).toBe(true);
    test.replace(test.migrations.slice(0, 2));
    expect((await readPostgresSchemaGate(test.database, test.migrations, "0003_fixture")).compatible).toBe(false);
  });
  it("does not echo an unbounded or malformed database ledger head", async () => {
    const test = harness();
    for (const head of ["9999_" + "a".repeat(124), "9999_private details"]) {
      test.replace([...test.migrations, { id: head, checksum: "a".repeat(64) }]);
      expect(await readPostgresSchemaGate(test.database, test.migrations, "0003_fixture"))
        .toEqual({ compatible: false, status: "schema_ledger_mismatch", databaseSchemaVersion: null });
    }
  });
  it("reports DB failures explicitly without exposing raw errors", async () => {
    const test = harness(); test.failRead();
    expect(await readPostgresSchemaGate(test.database, test.migrations, "0003_fixture")).toEqual({ compatible: false, status: "schema_ledger_unavailable", databaseSchemaVersion: null });
  });
  it.each(["empty", "prefix", "replay"])("initializes %s state under one transaction and the executor lock", async mode => {
    const test = harness();
    if (mode !== "empty") test.replace(test.migrations.slice(0, mode === "prefix" ? 1 : 3));
    const result = await initializePostgresSchemaGate(test.database, test.migrations, "0003_fixture");
    expect(result.applied.length).toBe(mode === "empty" ? 3 : mode === "prefix" ? 2 : 0);
    expect(test.transactions()).toBe(1); expect(test.statements[0]).toBe("select pg_advisory_xact_lock($1)");
    expect(test.rows()).toEqual(test.migrations.map(({ id, checksum }) => ({ id, checksum })));
  });
  it("rolls back initialization on a late migration failure", async () => {
    const test = harness(); test.migrations[2]!.up = async () => { throw new Error("SYNTHETIC_LATE_FAILURE"); };
    await expect(initializePostgresSchemaGate(test.database, test.migrations, "0003_fixture")).rejects.toThrow("SYNTHETIC_LATE_FAILURE");
    expect(test.rows()).toBeNull(); expect(test.rollbackCount()).toBe(1);
  });
  it("wires the actual bootstrap to startup and live-readiness gates without changing the generic executor", () => {
    const bootstrap = readFileSync("server/bootstrap.mjs", "utf8");
    expect(bootstrap).toContain(": candidateConfiguration ? privateOperationsRuntimeMigrations : postgresSchemaMigrations;");
    // 2026-11-08 (E1): each order profile selects its own ledger (0138 or 0148), never a fixed 0138 list.
    expect(bootstrap).toContain("const selectedMigrations = orderProfile ? designerOrderLedger(orderProfile.schema) : companionConfiguration && MANAGEMENT_ACCOUNTS_ENABLED ? managementAppRuntimeMigrations");
    expect(bootstrap).toContain(": MANAGEMENT_SUPERVISION_ENABLED ? [...baseMigrations, platformSupervisionMigration, ...(MANAGEMENT_ACCOUNTS_ENABLED ? [managementAccountMigration] : [])] : baseMigrations;");
    // Companion APIs never migrate; they must find an exact ledger before serving.
    expect(bootstrap).toContain("if (companionConfiguration && !(await readPostgresSchemaGate(postgresRuntime.database, selectedMigrations, APP_SCHEMA_VERSION)).compatible)");
    expect(bootstrap).toContain(": await initializePostgresSchemaGate(postgresRuntime.database, selectedMigrations, APP_SCHEMA_VERSION)");
    const readiness = bootstrap.slice(bootstrap.indexOf("readiness: async () => {"), bootstrap.indexOf("closeResources: async () => {"));
    expect(readiness).toContain("await readPostgresSchemaGate(postgresRuntime.database, selectedMigrations, APP_SCHEMA_VERSION)");
    expect(readiness).not.toContain("databaseSchemaVersion === APP_SCHEMA_VERSION");
  });
});
