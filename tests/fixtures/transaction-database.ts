import type { Database, QueryExecutor } from "../../server/core/database.ts";

/** Database adapter for repository tests that already supply a transaction executor. */
export function transactionDatabase(transaction: QueryExecutor): Database {
  return {
    query: transaction.query.bind(transaction),
    run: operation => operation(transaction),
    health: async () => { throw new Error("Unexpected database health probe in repository test"); },
    close: async () => undefined,
  };
}
