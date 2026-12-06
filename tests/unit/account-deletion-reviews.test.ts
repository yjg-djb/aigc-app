import { describe, expect, it, vi } from "vitest";
import { ACCOUNT_DELETION_EXECUTION, eraseAccountData } from "../../server/storage/postgres/account-deletion-execution.ts";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { assertContentReceiptErasureReady } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import { contentMutationSchemaCatalog } from "../fixtures/content-mutation-schema-catalog.ts";

describe("account deletion review anonymization and viewer block cleanup (#04, #29)", () => {
  it("requires the receipt upgrade and an erasure-capable database identity before removing the login", async () => {
    for (const restricted of [true, false]) {
      const tx: QueryExecutor = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes("row_security_active('public.account_deletion_requests')")) {
            return { rows: [{ present: true, restricted }], rowCount: 1 };
          }
          // Redeliver the exact verified v1 catalog captured on PostgreSQL.
          const entry = contentMutationSchemaCatalog.find(fixture => fixture.statement === sql);
          if (!entry) throw new Error("Unexpected schema query");
          return { rows: entry.rows, rowCount: entry.rows.length };
        }) as QueryExecutor["query"],
      };
      await expect(assertContentReceiptErasureReady(tx)).rejects.toThrow("ACCOUNT_DELETION_RECEIPT_COVERAGE_REQUIRED");
    }
  });

  it("anonymizes only the deleted account's non-anonymous public reviews via review_id + order ownership, preserves anonymous reviews and same-named users, and deletes viewer blocks", async () => {
    const userA = "90000000-0000-4000-8000-000000000001";
    const userD = "90000000-0000-4000-8000-000000000004";
    const requestId = "90000000-0000-4000-8000-000000000099";

    // Simulate in-memory rows for product_reviews + order_item_reviews + orders + blocks
    const productReviews = [
      { id: "rev-a-named", reviewer_name: "重名用户", body: "面料扎实", rating: 5 },
      { id: "rev-a-anon", reviewer_name: "匿名买家", body: "低调好评", rating: 5 },
      { id: "rev-d-same-name", reviewer_name: "重名用户", body: "D 的评价", rating: 4 },
    ];
    const orderItemReviews = [
      { review_id: "rev-a-named", order_id: "ord-a", user_id: userA },
      { review_id: "rev-a-anon", order_id: "ord-a", user_id: userA },
      { review_id: "rev-d-same-name", order_id: "ord-d", user_id: userD },
    ];
    const orders = [
      { id: "ord-a", user_id: userA },
      { id: "ord-d", user_id: userD },
    ];
    const blockedAuthors = [
      { user_id: userA, author_id: userD },
      { user_id: userD, author_id: userA },
      { user_id: userD, author_id: "90000000-0000-4000-8000-000000000009" },
    ];
    const hiddenCreations = [
      { user_id: userA, creation_id: "c1" },
      { user_id: userD, creation_id: "c2" },
    ];

    const executedSql: string[] = [];

    const tx: QueryExecutor = {
      query: vi.fn(async (sql: string, params: readonly unknown[] = []) => {
        executedSql.push(sql);
        if (sql.includes("from account_deletion_requests") && sql.includes("for update")) {
          return { rows: [{ id: requestId, user_id: userA, status: "executing" }], rowCount: 1 };
        }
        if (sql.includes("row_security_active('public.account_deletion_requests')")) {
          return { rows: [{ present: false, restricted: false }], rowCount: 1 };
        }
        if (sql.includes("ai_wearable_items")) {
          return { rows: [{ items: false, grants: false, vehicle: false }], rowCount: 1 };
        }
        if (sql.includes("to_regclass('public.order_item_reviews')")) {
          return { rows: [{ present: true }], rowCount: 1 };
        }
        if (sql.includes("update public.product_reviews pr")) {
          expect(sql).toContain("from public.order_item_reviews oir");
          expect(sql).toContain("join public.orders o on o.id = oir.order_id");
          expect(sql).toContain("pr.reviewer_name <> '匿名买家'");
          expect(sql).toContain("pr.reviewer_name <> $2");
          const [targetUserId, anonName] = params as [string, string];
          let changed = 0;
          for (const pr of productReviews) {
            const link = orderItemReviews.find(r => r.review_id === pr.id);
            const ord = link ? orders.find(o => o.id === link.order_id) : null;
            if (
              link && ord
              && (link.user_id === targetUserId || ord.user_id === targetUserId)
              && pr.reviewer_name !== anonName
              && pr.reviewer_name !== "匿名买家"
            ) {
              pr.reviewer_name = anonName;
              changed += 1;
            }
          }
          return { rows: [], rowCount: changed };
        }
        if (sql.includes("to_regclass('public.content_blocked_authors')")) {
          return { rows: [{ blocked: true, hidden: true }], rowCount: 1 };
        }
        if (sql.includes("delete from public.content_blocked_authors")) {
          const targetUserId = String(params[0]);
          let removed = 0;
          for (let i = blockedAuthors.length - 1; i >= 0; i -= 1) {
            if (blockedAuthors[i]!.user_id === targetUserId || blockedAuthors[i]!.author_id === targetUserId) {
              blockedAuthors.splice(i, 1);
              removed += 1;
            }
          }
          return { rows: [], rowCount: removed };
        }
        if (sql.includes("delete from public.content_hidden_creations")) {
          const targetUserId = String(params[0]);
          let removed = 0;
          for (let i = hiddenCreations.length - 1; i >= 0; i -= 1) {
            if (hiddenCreations[i]!.user_id === targetUserId) {
              hiddenCreations.splice(i, 1);
              removed += 1;
            }
          }
          return { rows: [], rowCount: removed };
        }
        return { rows: [], rowCount: 0 };
      }) as QueryExecutor["query"],
    };

    const database: Database = {
      query: tx.query,
      run: async <T>(work: (executor: QueryExecutor) => Promise<T>) => work(tx),
      close: async () => undefined,
    };

    // First erasure run
    const counts1 = await eraseAccountData(database, requestId, userA);
    expect(counts1.productReviewsAnonymized).toBe(1);
    expect(counts1["public.content_blocked_authors"]).toBe(2);
    expect(counts1["public.content_hidden_creations"]).toBe(1);

    // User A's non-anonymous review is anonymized; body/rating preserved
    expect(productReviews[0]).toEqual({
      id: "rev-a-named",
      reviewer_name: ACCOUNT_DELETION_EXECUTION.anonymousName,
      body: "面料扎实",
      rating: 5,
    });
    // User A's already-anonymous review stays '匿名买家'
    expect(productReviews[1]!.reviewer_name).toBe("匿名买家");
    // User D with identical display name is completely untouched
    expect(productReviews[2]!.reviewer_name).toBe("重名用户");
    // Retention linkage in order_item_reviews is never deleted
    expect(executedSql.some(s => /delete\s+from\s+.*order_item_reviews/iu.test(s))).toBe(false);
    expect(executedSql.some(s => /delete\s+from\s+.*product_reviews/iu.test(s))).toBe(false);
    // Viewer blocks/hides for userA are deleted; userD's own unrelated rows remain intact
    expect(blockedAuthors).toEqual([{ user_id: userD, author_id: "90000000-0000-4000-8000-000000000009" }]);
    expect(hiddenCreations).toEqual([{ user_id: userD, creation_id: "c2" }]);

    // Idempotent second run changes 0 rows and keeps all invariants intact
    const counts2 = await eraseAccountData(database, requestId, userA);
    expect(counts2.productReviewsAnonymized).toBe(0);
    expect(productReviews[0]!.reviewer_name).toBe(ACCOUNT_DELETION_EXECUTION.anonymousName);
    expect(productReviews[1]!.reviewer_name).toBe("匿名买家");
    expect(productReviews[2]!.reviewer_name).toBe("重名用户");
  });
});
