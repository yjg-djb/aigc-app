import type { Database, QueryExecutor } from "../../core/database.ts";

const MIGRATION_ID_PATTERN = /^\d{4}_[a-z0-9_]+$/u;
const MIGRATION_CHECKSUM_PATTERN = /^[a-f0-9]{64}$/u;
const MIGRATION_LOCK_KEY = 1_908_202_608;

export interface PostgresMigration {
  readonly id: string;
  readonly checksum: string;
  up(transaction: QueryExecutor): Promise<void>;
}

export interface MigrationResult {
  readonly applied: readonly string[];
  readonly current: readonly string[];
}

interface AppliedMigrationRow {
  readonly id: string;
  readonly checksum: string;
}

function validateMigrations(migrations: readonly PostgresMigration[]): void {
  let previous = "";
  const ids = new Set<string>();
  for (const migration of migrations) {
    if (!MIGRATION_ID_PATTERN.test(migration.id)) {
      throw new Error(`Invalid PostgreSQL migration id: ${migration.id}`);
    }
    if (!MIGRATION_CHECKSUM_PATTERN.test(migration.checksum)) {
      throw new Error(`Invalid PostgreSQL migration checksum: ${migration.id}`);
    }
    if (ids.has(migration.id)) throw new Error(`Duplicate PostgreSQL migration: ${migration.id}`);
    if (previous && migration.id.localeCompare(previous) <= 0) {
      throw new Error("PostgreSQL migrations must be sorted by id");
    }
    ids.add(migration.id);
    previous = migration.id;
  }
}

export async function applyPostgresMigrations(
  database: Database,
  migrations: readonly PostgresMigration[],
): Promise<MigrationResult> {
  validateMigrations(migrations);
  return database.run(async transaction => {
    await transaction.query("select pg_advisory_xact_lock($1)", [MIGRATION_LOCK_KEY]);
    await transaction.query(`
      create table if not exists app_schema_migrations (
        id text primary key,
        checksum text not null,
        applied_at timestamptz not null default now()
      )
    `);

    const existing = await transaction.query<AppliedMigrationRow>(
      "select id, checksum from app_schema_migrations order by id",
    );
    const appliedById = new Map(existing.rows.map(row => [row.id, row.checksum]));
    const applied: string[] = [];

    for (const migration of migrations) {
      const checksum = appliedById.get(migration.id);
      if (checksum && checksum !== migration.checksum) {
        throw new Error(`PostgreSQL migration checksum changed: ${migration.id}`);
      }
      if (checksum) continue;
      await migration.up(transaction);
      await transaction.query(
        "insert into app_schema_migrations (id, checksum) values ($1, $2)",
        [migration.id, migration.checksum],
      );
      applied.push(migration.id);
      appliedById.set(migration.id, migration.checksum);
    }

    return {
      applied,
      current: [...appliedById.keys()].sort(),
    };
  });
}
