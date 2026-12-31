// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import type { Database, QueryExecutor } from "../../server/core/database.ts";

const USER_ID = "10000000-0000-4000-8000-000000000001";
const PRODUCT_ID = "20000000-0000-4000-8000-000000000002";
const IDEMPOTENCY_KEY = "30000000-0000-4000-8000-000000000003";
const FINGERPRINT = "a".repeat(64);

function makeDatabase() {
  const queries: string[] = [];
  const tx: QueryExecutor = {
    async query<R extends object>(sql: string) {
      queries.push(sql);
      if (sql.includes("from content_favorite_mutation_receipts")) {
        return { rows: [] as R[], rowCount: 0 };
      }
      if (sql.includes("from ido_public_catalog.products") || sql.includes("from products where")) {
        return { rows: [{ id: PRODUCT_ID } as unknown as R], rowCount: 1 };
      }
      if (sql.includes("insert into product_favorites")) {
        return {
          rows: [{ product_id: PRODUCT_ID, created_at: "2026-12-14T07:00:00.000Z" } as unknown as R],
          rowCount: 1,
        };
      }
      return { rows: [] as R[], rowCount: 0 };
    },
  };
  const database: Database = {
    query: tx.query,
    async run<T>(operation: (executor: QueryExecutor) => Promise<T>) {
      return operation(tx);
    },
    async health() { throw new Error("Unexpected health check in a repository test"); },
    async close() {},
  };
  return { database, queries };
}

describe("content-community-repository restricted product lookup", () => {
  const previous = process.env.WEB_CONSUMER_IDENTITY_SYNC;
  afterEach(() => {
    if (previous === undefined) delete process.env.WEB_CONSUMER_IDENTITY_SYNC;
    else process.env.WEB_CONSUMER_IDENTITY_SYNC = previous;
  });

  it("queries ido_public_catalog.products in setProductFavorite when restricted-v1 is enabled", async () => {
    process.env.WEB_CONSUMER_IDENTITY_SYNC = "restricted-v1";
    const { database, queries } = makeDatabase();
    const repo = createPostgresContentRepository(database);
    const result = await repo.setProductFavorite(USER_ID, PRODUCT_ID, true, IDEMPOTENCY_KEY, FINGERPRINT);
    expect(result.status).toBe(201);
    expect(queries.some(sql => sql.includes("from ido_public_catalog.products where id=$1::uuid and status='active'"))).toBe(true);
    expect(queries.some(sql => /\bfrom products where\b/u.test(sql))).toBe(false);
  });

  it("keeps ordinary public products lookup when restricted-v1 is not enabled", async () => {
    delete process.env.WEB_CONSUMER_IDENTITY_SYNC;
    const { database, queries } = makeDatabase();
    const repo = createPostgresContentRepository(database);
    const result = await repo.setProductFavorite(USER_ID, PRODUCT_ID, true, IDEMPOTENCY_KEY, FINGERPRINT);
    expect(result.status).toBe(201);
    expect(queries.some(sql => sql.includes("from products where id=$1::uuid and status='active'"))).toBe(true);
  });
});
