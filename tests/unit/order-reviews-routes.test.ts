import { describe, expect, it, vi } from "vitest";

import { createOrderReviewsRoutes } from "../../server/api/routes/order-reviews-routes.ts";
import {
  decodeOrderReviewCursor,
  encodeOrderReviewCursor,
  normalizeCreateOrderReviewInput,
  normalizeOrderReviewListQuery,
} from "../../server/context/order-reviews.ts";
import { createOrderReviewsService } from "../../server/orchestration/order-reviews-service.ts";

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
});
