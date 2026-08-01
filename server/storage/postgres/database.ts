import { performance } from "node:perf_hooks";

import { Pool, type PoolClient, type PoolConfig, type QueryResultRow } from "pg";

import type {
  Database,
  DatabaseHealth,
  DatabaseQueryResult,
  QueryExecutor,
} from "../../core/database.ts";

export interface PostgresDatabaseOptions {
  readonly connectionString: string;
  readonly applicationName?: string;
  readonly maxConnections?: number;
  readonly connectionTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
}

function requirePositiveInteger(value: number | undefined, fallback: number, name: string): number {
  const resolved = value ?? fallback;
  if (!Number.isInteger(resolved) || resolved <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return resolved;
}

function requireConnectionString(value: string): string {
  const connectionString = value.trim();
  if (!connectionString) throw new Error("DATABASE_URL is required");
  return connectionString;
}

function mapQueryResult<Row extends object>(result: {
  readonly rows: readonly QueryResultRow[];
  readonly rowCount: number | null;
}): DatabaseQueryResult<Row> {
  return {
    rows: result.rows as readonly Row[],
    rowCount: result.rowCount ?? 0,
  };
}

function clientExecutor(client: PoolClient): QueryExecutor {
  return {
    async query<Row extends object>(statement: string, parameters: readonly unknown[] = []) {
      const result = await client.query<QueryResultRow>(statement, [...parameters]);
      return mapQueryResult<Row>(result);
    },
  };
}

export class PostgresDatabase implements Database {
  readonly #pool: Pool;

  constructor(options: PostgresDatabaseOptions) {
    const config: PoolConfig = {
      connectionString: requireConnectionString(options.connectionString),
      application_name: options.applicationName ?? "aigc-app-api",
      max: requirePositiveInteger(options.maxConnections, 10, "POSTGRES_POOL_MAX"),
      connectionTimeoutMillis: requirePositiveInteger(
        options.connectionTimeoutMs,
        5_000,
        "POSTGRES_CONNECTION_TIMEOUT_MS",
      ),
      idleTimeoutMillis: requirePositiveInteger(
        options.idleTimeoutMs,
        30_000,
        "POSTGRES_IDLE_TIMEOUT_MS",
      ),
    };
    this.#pool = new Pool(config);
  }

  async query<Row extends object>(
    statement: string,
    parameters: readonly unknown[] = [],
  ): Promise<DatabaseQueryResult<Row>> {
    const result = await this.#pool.query<QueryResultRow>(statement, [...parameters]);
    return mapQueryResult<Row>(result);
  }

  async run<Result>(operation: (transaction: QueryExecutor) => Promise<Result>): Promise<Result> {
    const client = await this.#pool.connect();
    try {
      await client.query("BEGIN");
      const result = await operation(clientExecutor(client));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async health(): Promise<DatabaseHealth> {
    const startedAt = performance.now();
    try {
      const result = await this.query<{ database_name: string }>(
        "select current_database() as database_name",
      );
      return {
        configured: true,
        reachable: true,
        database: result.rows[0]?.database_name ?? null,
        latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
      };
    } catch {
      return {
        configured: true,
        reachable: false,
        database: null,
        latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
      };
    }
  }

  async close(): Promise<void> {
    await this.#pool.end();
  }
}

export function createPostgresDatabase(options: PostgresDatabaseOptions): Database {
  return new PostgresDatabase(options);
}
