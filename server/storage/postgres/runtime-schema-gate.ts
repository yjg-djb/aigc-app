import type { Database, QueryExecutor } from "../../core/database.ts";
import { applyPostgresMigrations } from "./migrations.ts";
import type { PostgresMigration } from "./migrations.ts";

export type PostgresSchemaGate = {
  compatible: boolean;
  status: "ready" | "schema_configuration_invalid" | "schema_ledger_missing" | "schema_ledger_mismatch" | "schema_ledger_unavailable";
  databaseSchemaVersion: string | null;
};
type LedgerRow = { id: string; checksum: string };
const MIGRATION_LOCK_KEY = 1_908_202_608;
const SCHEMA_ID = /^[0-9]{4}_[a-z0-9_]{1,123}$/u;
function configured(migrations: readonly PostgresMigration[], expected: string): boolean {
  return migrations.length > 0 && migrations.length <= 1_000 && expected === migrations.at(-1)?.id
    && migrations.every((migration, index) => SCHEMA_ID.test(migration.id)
      && /^[a-f0-9]{64}$/u.test(migration.checksum) && (index === 0 || migrations[index - 1]!.id < migration.id));
}
async function ledger(database: QueryExecutor, maximum: number): Promise<readonly LedgerRow[] | null> {
  const present = await database.query<{ present: boolean }>("select to_regclass('public.app_schema_migrations') is not null as present");
  if (present.rows.length !== 1 || typeof present.rows[0]?.present !== "boolean") throw new Error("SCHEMA_LEDGER_READ_INVALID");
  if (!present.rows[0].present) return null;
  return (await database.query<LedgerRow>("select id,checksum from public.app_schema_migrations order by id limit $1", [maximum + 1])).rows;
}
function matches(rows: readonly LedgerRow[], migrations: readonly PostgresMigration[], prefix: boolean): boolean {
  return (prefix ? rows.length <= migrations.length : rows.length === migrations.length)
    && rows.every((row, index) => row.id === migrations[index]?.id && row.checksum === migrations[index]?.checksum);
}

/** A health probe is not a schema check. Read the bounded complete ledger afresh on every readiness call. */
export async function readPostgresSchemaGate(database: QueryExecutor, migrations: readonly PostgresMigration[],
  expectedSchemaVersion: string): Promise<PostgresSchemaGate> {
  if (!configured(migrations, expectedSchemaVersion)) return { compatible: false, status: "schema_configuration_invalid", databaseSchemaVersion: null };
  try {
    const rows = await ledger(database, migrations.length);
    if (!rows) return { compatible: false, status: "schema_ledger_missing", databaseSchemaVersion: null };
    const compatible = matches(rows, migrations, false), head = rows.at(-1)?.id;
    return { compatible, status: compatible ? "ready" : "schema_ledger_mismatch",
      databaseSchemaVersion: typeof head === "string" && SCHEMA_ID.test(head) ? head : null };
  } catch { return { compatible: false, status: "schema_ledger_unavailable", databaseSchemaVersion: null }; }
}

/** Startup validation and migration share one real transaction and advisory lock. The generic slice executor stays unchanged. */
export async function initializePostgresSchemaGate(database: Database, migrations: readonly PostgresMigration[], expectedSchemaVersion: string) {
  if (!configured(migrations, expectedSchemaVersion)) throw new Error("SCHEMA_CONFIGURATION_INVALID");
  return database.run(async transaction => {
    await transaction.query("select pg_advisory_xact_lock($1)", [MIGRATION_LOCK_KEY]);
    await transaction.query("set local search_path = public, pg_catalog");
    const rows = await ledger(transaction, migrations.length);
    if (rows && !matches(rows, migrations, true)) throw new Error("SCHEMA_LEDGER_PREFIX_INVALID");
    const bound: Database = { query: (statement, parameters) => transaction.query(statement, parameters),
      run: operation => operation(transaction), health: () => database.health(),
      close: async () => { throw new Error("SCHEMA_GATE_DOES_NOT_OWN_DATABASE"); } };
    const result = await applyPostgresMigrations(bound, migrations);
    const final = await readPostgresSchemaGate(transaction, migrations, expectedSchemaVersion);
    if (!final.compatible) throw new Error("SCHEMA_LEDGER_FINAL_INVALID");
    return result;
  });
}
