export interface DatabaseQueryResult<Row extends object = Record<string, unknown>> {
  readonly rows: readonly Row[];
  readonly rowCount: number;
}

export interface QueryExecutor {
  query<Row extends object = Record<string, unknown>>(
    statement: string,
    parameters?: readonly unknown[],
  ): Promise<DatabaseQueryResult<Row>>;
}

export interface TransactionManager {
  run<Result>(operation: (transaction: QueryExecutor) => Promise<Result>): Promise<Result>;
}

export interface DatabaseHealth {
  readonly configured: true;
  readonly reachable: boolean;
  readonly database: string | null;
  readonly latencyMs: number;
}

export interface Database extends QueryExecutor, TransactionManager {
  health(): Promise<DatabaseHealth>;
  close(): Promise<void>;
}
