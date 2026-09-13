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

type TransactionLease = {
  client: PoolClient;
  connectionError: Error | null;
  queryFailure: { cause: unknown } | null;
  onError(error: Error): void;
};

type ConnectionDiagnostic = "POSTGRES_IDLE_CONNECTION_FAILED" | "POSTGRES_ACTIVE_CONNECTION_FAILED"
  | "POSTGRES_ROLLBACK_FAILED" | "POSTGRES_CLIENT_RELEASE_FAILED";
function observeConnectionFailure(code: ConnectionDiagnostic, cause: unknown): void {
  const candidate = (cause as { code?: unknown } | null)?.code;
  const sqlState = typeof candidate === "string" && /^[0-9A-Z]{5}$/u.test(candidate) ? candidate : null;
  // Driver errors may contain credentials, query text, parameters and a client object. Never log them.
  process.emitWarning(JSON.stringify({ code, sqlState }), { code, type: "PostgresConnectionWarning" });
}

function requireConnected(lease: TransactionLease): void {
  if (lease.connectionError) throw lease.connectionError;
}

function clientExecutor(lease: TransactionLease): QueryExecutor {
  return {
    async query<Row extends object>(statement: string, parameters: readonly unknown[] = []) {
      try {
        requireConnected(lease);
        const result = await lease.client.query<QueryResultRow>(statement, [...parameters]);
        requireConnected(lease);
        return mapQueryResult<Row>(result);
      } catch (cause) {
        lease.queryFailure ??= { cause };
        throw cause;
      }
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
    // pg-pool removes failed idle clients before emitting this event. Observe it without crashing the process.
    this.#pool.on("error", error => { observeConnectionFailure("POSTGRES_IDLE_CONNECTION_FAILED", error); });
  }

  #checkoutTransaction(): Promise<TransactionLease> {
    return new Promise((resolve, reject) => {
      // Callback form installs the checked-out listener synchronously, before the await continuation can run.
      // pg-pool has removed its idle listener at this point; an unhandled Client 'error' would terminate Node.
      this.#pool.connect((error, client) => {
        if (error) { reject(error); return; }
        if (!client) { reject(new Error("POSTGRES_CLIENT_NOT_ACQUIRED")); return; }
        const lease: TransactionLease = { client, connectionError: null, queryFailure: null,
          onError(connectionError) {
            lease.connectionError ??= connectionError;
            observeConnectionFailure("POSTGRES_ACTIVE_CONNECTION_FAILED", connectionError);
          } };
        client.on("error", lease.onError);
        resolve(lease);
      });
    });
  }

  async query<Row extends object>(
    statement: string,
    parameters: readonly unknown[] = [],
  ): Promise<DatabaseQueryResult<Row>> {
    const result = await this.#pool.query<QueryResultRow>(statement, [...parameters]);
    return mapQueryResult<Row>(result);
  }

  async run<Result>(operation: (transaction: QueryExecutor) => Promise<Result>): Promise<Result> {
    const lease = await this.#checkoutTransaction(), { client } = lease;
    let failure: { cause: unknown } | null = null, discard: Error | undefined, result!: Result;
    try {
      requireConnected(lease);
      await client.query("BEGIN");
      requireConnected(lease);
      result = await operation(clientExecutor(lease));
      requireConnected(lease);
      const committed = await client.query("COMMIT");
      requireConnected(lease);
      // COMMIT on an already-aborted transaction can resolve with the ROLLBACK tag. That is not success.
      if (committed.command !== "COMMIT") {
        if (lease.queryFailure) throw lease.queryFailure.cause;
        throw new Error("POSTGRES_TRANSACTION_NOT_COMMITTED");
      }
    } catch (error) {
      failure = { cause: error };
      try { await client.query("ROLLBACK"); }
      catch (rollbackError) {
        discard = rollbackError instanceof Error ? rollbackError : new Error("POSTGRES_ROLLBACK_FAILED", { cause: rollbackError });
        observeConnectionFailure("POSTGRES_ROLLBACK_FAILED", rollbackError);
      }
    } finally {
      try {
        // Destroy a failed connection; do not return it to the pool or replay the transaction.
        client.release(lease.connectionError ?? discard);
        // pg-pool reinstalls its idle listener during release. Remove ours only after that handoff succeeds.
        client.removeListener("error", lease.onError);
      } catch (releaseError) {
        observeConnectionFailure("POSTGRES_CLIENT_RELEASE_FAILED", releaseError);
        // Retain our error listener if handoff failed, avoiding a new unhandled-event crash on that client.
        failure ??= { cause: releaseError };
      }
    }
    // Preserve even falsy original failures; rollback/release errors must not replace a business/SQL/commit failure.
    if (failure) throw failure.cause;
    return result;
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
