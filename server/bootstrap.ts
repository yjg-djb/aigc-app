import type { Database, DatabaseHealth } from "./core/database.ts";
import { createPostgresDatabase } from "./storage/postgres/database.ts";
import {
  applyPostgresMigrations,
  type MigrationResult,
  type PostgresMigration,
} from "./storage/postgres/migrations.ts";
import { installOrderCancelLifecycleOverlay } from "./storage/postgres/order-cancel-lifecycle-schema.ts";

export interface PostgresRuntimeConfiguration {
  readonly databaseUrl: string;
  readonly poolMax: number;
  readonly connectionTimeoutMs: number;
  readonly idleTimeoutMs: number;
}

export interface PostgresRuntime {
  readonly database: Database;
  initialize(): Promise<MigrationResult>;
  health(): Promise<DatabaseHealth>;
  close(): Promise<void>;
}

function positiveInteger(value: string | undefined, fallback: number, name: string): number {
  if (!value?.trim()) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${name} must be a positive integer`);
  return parsed;
}

export function loadPostgresRuntimeConfiguration(
  environment: NodeJS.ProcessEnv = process.env,
): PostgresRuntimeConfiguration {
  const databaseUrl = String(environment.DATABASE_URL ?? "").trim();
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  return {
    databaseUrl,
    poolMax: positiveInteger(environment.POSTGRES_POOL_MAX, 10, "POSTGRES_POOL_MAX"),
    connectionTimeoutMs: positiveInteger(
      environment.POSTGRES_CONNECTION_TIMEOUT_MS,
      5_000,
      "POSTGRES_CONNECTION_TIMEOUT_MS",
    ),
    idleTimeoutMs: positiveInteger(
      environment.POSTGRES_IDLE_TIMEOUT_MS,
      30_000,
      "POSTGRES_IDLE_TIMEOUT_MS",
    ),
  };
}

export function createPostgresRuntime(
  configuration: PostgresRuntimeConfiguration,
  migrations: readonly PostgresMigration[] = [],
): PostgresRuntime {
  const database = createPostgresDatabase({
    connectionString: configuration.databaseUrl,
    maxConnections: configuration.poolMax,
    connectionTimeoutMs: configuration.connectionTimeoutMs,
    idleTimeoutMs: configuration.idleTimeoutMs,
  });
  return {
    database,
    initialize: async () => {
      const result = await applyPostgresMigrations(database, migrations);
      await installOrderCancelLifecycleOverlay(database);
      return result;
    },
    health: () => database.health(),
    close: () => database.close(),
  };
}
