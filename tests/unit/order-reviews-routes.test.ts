import { describe, expect, it, vi } from "vitest";

import { createOrderReviewsRoutes } from "../../server/api/routes/order-reviews-routes.ts";
import {
  decodeOrderReviewCursor,
  encodeOrderReviewCursor,
  normalizeCreateOrderReviewInput,
  normalizeOrderReviewListQuery,
} from "../../server/context/order-reviews.ts";
import { createOrderReviewsService } from "../../server/orchestration/order-reviews-service.ts";
import { createPostgresOrderReviewsRepository } from "../../server/storage/postgres/order-reviews-repository.ts";
import { orderReviewsSchemaSql } from "../../server/storage/postgres/order-reviews-schema.ts";
import type { QueryExecutor } from "../../server/core/database.ts";

const principal = {
  accountId: "90000000-0000-4000-8000-000000000001",
  subject: "consumer",
  issuer: "https://identity.example.test",
  email: null,
  displayName: "具象用户",
  avatarUrl: null,
  role: "consumer" as const,
  assuranceLevel: "aal1" as const,
  authenticationMethods: [],
};

const orderId = "90000000-0000-4000-8000-000000000010";
const orderItemId = "90000000-0000-4000-8000-000000000011";
const key = "90000000-0000-4000-8000-000000000012";

describe("order reviews routes and validation", () => {
  it("scopes review pagination cursors to account, tab, and optional order", () => {
    const at = "2026-12-05 08:50:20.123456+00";
    const cursor = encodeOrderReviewCursor("pending", at, orderItemId, principal.accountId, null);
    expect(decodeOrderReviewCursor("pending", cursor, principal.accountId, null)).toEqual({ at, id: orderItemId });
    expect(() => decodeOrderReviewCursor("submitted", cursor, principal.accountId, null))
      .toThrowError(expect.objectContaining({ code: "ORDER_REVIEW_CURSOR_INVALID" }));
    expect(() => decodeOrderReviewCursor("pending", cursor, "90000000-0000-4000-8000-000000000099", null))
      .toThrowError(expect.objectContaining({ code: "ORDER_REVIEW_CURSOR_INVALID" }));
    expect(() => normalizeOrderReviewListQuery({ tab: "pending", limit: "0" }, principal.accountId))
      .toThrowError(expect.objectContaining({ code: "ORDER_REVIEW_LIMIT_INVALID" }));
    expect(() => normalizeOrderReviewListQuery({ tab: "unknown" }, principal.accountId))
      .toThrowError(expect.objectContaining({ code: "ORDER_REVIEW_TAB_INVALID" }));
  });

  it("validates review rating, length, and sensitive content policy", () => {
    expect(() => normalizeCreateOrderReviewInput({ order_item_id: orderItemId, rating: 0, body: "好", idempotency_key: key }))
      .toThrowError(expect.objectContaining({ code: "ORDER_REVIEW_RATING_INVALID" }));
    expect(() => normalizeCreateOrderReviewInput({ order_item_id: orderItemId, rating: 6, body: "好", idempotency_key: key }))
      .toThrowError(expect.objectContaining({ code: "ORDER_REVIEW_RATING_INVALID" }));
    expect(() => normalizeCreateOrderReviewInput({ order_item_id: orderItemId, rating: 5, body: "a".repeat(501), idempotency_key: key }))
      .toThrowError(expect.objectContaining({ code: "ORDER_REVIEW_BODY_TOO_LONG" }));
    expect(() => normalizeCreateOrderReviewInput({ order_item_id: orderItemId, rating: 5, body: "交易毒品", idempotency_key: key }))
      .toThrowError(expect.objectContaining({ code: "SENSITIVE_POLICY_BLOCKED", statusCode: 422 }));
    const parsed = normalizeCreateOrderReviewInput({ order_item_id: orderItemId, rating: 5, body: "  版型很好  ", anonymous: true, idempotency_key: key });
    expect(parsed.input).toEqual({ orderItemId, rating: 5, body: "版型很好", anonymous: true });
    expect(parsed.decision).toBe("allow");
  });

  it("forwards GET /api/orders/reviews and POST /api/orders/:orderId/reviews with idempotency headers", async () => {
    const listReviews = vi.fn().mockResolvedValue({ tab: "pending", items: [], counts: { pending: 0, submitted: 0 }, next_cursor: null });
    const createdItem = {
      id: "90000000-0000-4000-8000-000000000020",
      order_id: orderId,
      order_no: "OD001",
      order_item_id: orderItemId,
      product_id: "90000000-0000-4000-8000-000000000021",
      product_name: "砂岩直筒长裤",
      product_image: null,
      variant_name: "砂岩卡其",
      reviewer_name: "具象用户",
      rating: 5,
      body: "很满意",
      status: "active",
      published_at: "2026-12-05T08:00:00.000Z",
    };
    const createReview = vi.fn().mockResolvedValue({ status: 201, item: createdItem, replayed: false });
    const send = vi.fn();
    const setHeader = vi.fn();
    const route = createOrderReviewsRoutes({
      service: { listReviews, createReview },
      authenticate: vi.fn().mockResolvedValue(principal),
      readJsonBody: vi.fn().mockResolvedValue({ order_item_id: orderItemId, rating: 5, body: "很满意", anonymous: false, idempotency_key: key }),
      send,
    });

    expect(await route({
      req: { method: "GET", headers: {} } as never,
      res: {} as never,
      url: new URL(`https://api.example.test/api/orders/reviews?tab=pending&orderId=${orderId}&limit=10`),
    })).toBe(true);
    expect(listReviews).toHaveBeenCalledWith(principal, { tab: "pending", orderId, cursor: null, limit: "10" });

    expect(await route({
      req: { method: "POST", headers: { "idempotency-key": key } } as never,
      res: { setHeader } as never,
      url: new URL(`https://api.example.test/api/orders/${orderId}/reviews`),
    })).toBe(true);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key", key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed", "false");
    expect(send).toHaveBeenCalledWith(expect.anything(), 201, createdItem);
  });

  it("rejects mismatched header/body idempotency keys before touching repository", async () => {
    const createReview = vi.fn();
    const service = createOrderReviewsService({ listPending: vi.fn(), listSubmitted: vi.fn(), createReview });
    await expect(service.createReview(
      principal,
      orderId,
      { order_item_id: orderItemId, rating: 5, body: "满意", idempotency_key: key },
      "90000000-0000-4000-8000-000000000099",
    )).rejects.toMatchObject({ code: "ORDER_REVIEW_IDEMPOTENCY_KEY_MISMATCH", statusCode: 400 });
    expect(createReview).not.toHaveBeenCalled();
  });

  it("enforces order/fulfillment completed + non-refunded eligibility, converts concurrent 23505 to 409, isolates pending_review as hidden, and fails closed without runtime DDL (#02, #05, #06, #09)", async () => {
    // #09: RLS policy has explicit WITH CHECK
    expect(orderReviewsSchemaSql).toMatch(/for all\s+using\s*\(/iu);
    expect(orderReviewsSchemaSql).toMatch(/with check\s*\(/iu);

    // #09: Missing schema throws 503 with zero CREATE TABLE DDL in request path
    const ddlCheckQueries: string[] = [];
    const missingSchemaTx: QueryExecutor = {
      query: vi.fn(async (sql: string) => {
        ddlCheckQueries.push(sql);
        if (sql.includes("to_regclass('public.order_item_reviews')")) return { rows: [{ reg: null }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }) as QueryExecutor["query"],
    };
    const missingRepo = createPostgresOrderReviewsRepository({ query: missingSchemaTx.query, run: async work => work(missingSchemaTx), close: async () => undefined });
    await expect(missingRepo.listPending(principal.accountId, { tab: "pending", orderId: null, cursor: null, limit: 10 }))
      .rejects.toMatchObject({ code: "ORDER_REVIEWS_SCHEMA_REQUIRED", statusCode: 503 });
    expect(ddlCheckQueries.some(q => /create\s+table/iu.test(q))).toBe(false);

    // #02 & #06: Eligible SQL checks parent order completed + fulfillment completed + excludes refund_confirmed;
    // review decision='review' writes hidden product_review + pending_review moderation_status
    const executedSql: { sql: string; params: readonly unknown[] }[] = [];
    const validTx: QueryExecutor = {
      query: vi.fn(async (sql: string, params: readonly unknown[] = []) => {
        executedSql.push({ sql, params });
        if (sql.includes("to_regclass('public.order_item_reviews')")) return { rows: [{ present: true }], rowCount: 1 };
        if (sql.includes("where r.source_event_key")) return { rows: [], rowCount: 0 };
        if (sql.includes("from public.profiles where id")) return { rows: [{ display_name: "测试买家", account_status: "active" }], rowCount: 1 };
        if (sql.includes("from public.orders where id")) return { rows: [{ id: orderId, order_no: "OD001", status: "completed" }], rowCount: 1 };
        if (sql.includes("where oi.id = $1::uuid and oi.order_id = $2::uuid")) {
          return {
            rows: [{
              order_item_id: orderItemId,
              product_id: "90000000-0000-4000-8000-000000000021",
              product_name: "砂岩直筒长裤",
              product_image: null,
              variant_name: "M",
              eligible: true,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes("select review_id::text from public.order_item_reviews")) return { rows: [], rowCount: 0 };
        if (sql.includes("insert into public.product_reviews")) {
          return { rows: [{ published_at: "2026-12-06T00:00:00.000Z" }], rowCount: 1 };
        }
        if (sql.includes("select count(*)::text")) return { rows: [{ count: "0" }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }) as QueryExecutor["query"],
    };
    const validRepo = createPostgresOrderReviewsRepository({ query: validTx.query, run: async work => work(validTx), close: async () => undefined });
    await validRepo.listPending(principal.accountId, { tab: "pending", orderId: null, cursor: null, limit: 10 });
    const listSql = executedSql.find(entry => entry.sql.includes("from public.order_items oi"))!.sql;
    expect(listSql).toContain("o.status = 'completed'");
    expect(listSql).toContain("ofu.status = 'completed'");
    expect(listSql).toContain("refund_confirmed");

    const pendingResult = await validRepo.createReview(
      principal.accountId,
      orderId,
      { orderItemId, rating: 4, body: "包含暴力词待审核", anonymous: false },
      key,
      "fp-review",
      "review",
    );
    expect(pendingResult.item.status).toBe("pending_review");
    const insertProductReview = executedSql.find(entry => entry.sql.includes("insert into public.product_reviews"))!;
    expect(insertProductReview.params[5]).toBe("hidden");
    const insertOrderItemReview = executedSql.find(entry => entry.sql.includes("insert into public.order_item_reviews"))!;
    expect(insertOrderItemReview.params[4]).toBe("pending_review");

    // #05: Concurrent 23505 on order_item_reviews unique constraint maps cleanly to 409 ORDER_ITEM_ALREADY_REVIEWED
    const conflictTx: QueryExecutor = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("to_regclass('public.order_item_reviews')")) return { rows: [{ present: true }], rowCount: 1 };
        if (sql.includes("where r.source_event_key")) return { rows: [], rowCount: 0 };
        if (sql.includes("from public.profiles where id")) return { rows: [{ display_name: "测试买家", account_status: "active" }], rowCount: 1 };
        if (sql.includes("from public.orders where id")) return { rows: [{ id: orderId, order_no: "OD001", status: "completed" }], rowCount: 1 };
        if (sql.includes("where oi.id = $1::uuid and oi.order_id = $2::uuid")) {
          return {
            rows: [{
              order_item_id: orderItemId,
              product_id: "90000000-0000-4000-8000-000000000021",
              product_name: "砂岩直筒长裤",
              product_image: null,
              variant_name: "M",
              eligible: true,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes("select review_id::text from public.order_item_reviews")) return { rows: [], rowCount: 0 };
        if (sql.includes("insert into public.product_reviews")) return { rows: [{ published_at: "2026-12-06T00:00:00.000Z" }], rowCount: 1 };
        if (sql.includes("insert into public.order_item_reviews")) {
          throw Object.assign(new Error("duplicate key"), { code: "23505", constraint: "order_item_reviews_order_item_id_key" });
        }
        return { rows: [], rowCount: 0 };
      }) as QueryExecutor["query"],
    };
    const conflictRepo = createPostgresOrderReviewsRepository({ query: conflictTx.query, run: async work => work(conflictTx), close: async () => undefined });
    await expect(conflictRepo.createReview(
      principal.accountId,
      orderId,
      { orderItemId, rating: 5, body: "并发测试", anonymous: false },
      key,
      "fp-conflict",
      "allow",
    )).rejects.toMatchObject({ code: "ORDER_ITEM_ALREADY_REVIEWED", statusCode: 409 });

    // #02: Cancelled or refund_confirmed fulfillment item is rejected with 409 ORDER_ITEM_NOT_REVIEWABLE
    const cancelledTx: QueryExecutor = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("to_regclass('public.order_item_reviews')")) return { rows: [{ present: true }], rowCount: 1 };
        if (sql.includes("where r.source_event_key")) return { rows: [], rowCount: 0 };
        if (sql.includes("from public.profiles where id")) return { rows: [{ display_name: "测试买家", account_status: "active" }], rowCount: 1 };
        if (sql.includes("from public.orders where id")) return { rows: [{ id: orderId, order_no: "OD001", status: "completed" }], rowCount: 1 };
        if (sql.includes("where oi.id = $1::uuid and oi.order_id = $2::uuid")) {
          return {
            rows: [{
              order_item_id: orderItemId,
              product_id: "90000000-0000-4000-8000-000000000021",
              product_name: "砂岩直筒长裤",
              product_image: null,
              variant_name: "M",
              eligible: false,
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }) as QueryExecutor["query"],
    };
    const cancelledRepo = createPostgresOrderReviewsRepository({ query: cancelledTx.query, run: async work => work(cancelledTx), close: async () => undefined });
    await expect(cancelledRepo.createReview(
      principal.accountId,
      orderId,
      { orderItemId, rating: 5, body: "已退款商品不应可评", anonymous: false },
      key,
      "fp-refunded",
      "allow",
    )).rejects.toMatchObject({ code: "ORDER_ITEM_NOT_REVIEWABLE", statusCode: 409 });
  });
});
