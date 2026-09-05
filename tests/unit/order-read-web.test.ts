import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../src/app/services/httpClient", async importOriginal => ({
  ...await importOriginal<typeof import("../../src/app/services/httpClient")>(), apiRequestWithMetadata: request,
}));
import { ApiRequestError } from "../../src/app/services/httpClient";
import { listOrders } from "../../src/app/features/orders/api";

const time = "2026-09-05T01:00:00.123456Z";
const summary = { id: "91000000-0000-4000-8000-000000000001", order_no: "ORDER-1", status: "pending_payment", payment_status: "unpaid",
  total: 120, currency: "CNY", item_count: 2, first_item: { product_name: "权威商品", product_image: null }, created_at: time, updated_at: time };
const page = { items: [summary], next_cursor: null, has_more: false };
function response(data: unknown = page, status = 200, requestId: string | null = "orders-trace") {
  return { data, status, requestId, idempotencyKey: null, idempotencyReplayed: null };
}

describe("owned order read transport and bounded protocol", () => {
  beforeEach(() => request.mockReset());

  it("uses one authenticated GET, retains microseconds and strips private fields", async () => {
    request.mockResolvedValue(response({ ...page, items: [{ ...summary, user_id: "private", addresses: { phone: "private" }, metadata: { secret: "private" } }] }));
    const result = await listOrders();
    expect(request).toHaveBeenCalledExactlyOnceWith("/api/orders?limit=20");
    expect(result.items).toEqual([summary]);
    expect(result.evidence).toEqual({ auth: "required", scope: "owned-order-page", requestId: "orders-trace" });
    expect(result.items[0].updated_at).toBe(time);
  });

  it.each([[201, "trace"], [206, "trace"], [200, null], [200, "  "]] as const)("rejects status %s / request ID %s", async (status, requestId) => {
    request.mockResolvedValue(response(page, status, requestId));
    await expect(listOrders()).rejects.toMatchObject({ code: "ORDER_PAGE_READ_EVIDENCE_INVALID" });
  });

  it("rejects invalid input before any request, including empty and coerced cursors", async () => {
    for (const limit of [0, 51, 1.5, NaN, Infinity]) await expect(listOrders({ limit })).rejects.toMatchObject({ code: "ORDER_PAGE_LIMIT_INVALID" });
    for (const cursor of ["", " ", "a=b", "a/b", "x".repeat(1001)]) await expect(listOrders({ cursor })).rejects.toMatchObject({ code: "ORDER_PAGE_CURSOR_INVALID" });
    expect(request).not.toHaveBeenCalled();
  });

  it("accepts both page-size boundaries and exact opaque continuation without cursor date conversion", async () => {
    request.mockResolvedValueOnce(response({ items: [summary], next_cursor: "microseconds-cursor", has_more: true }));
    await expect(listOrders({ limit: 1 })).resolves.toMatchObject({ next_cursor: "microseconds-cursor" });
    request.mockResolvedValueOnce(response({ items: [], next_cursor: null, has_more: false }));
    await expect(listOrders({ limit: 50, cursor: "microseconds-cursor" })).resolves.toMatchObject({ items: [] });
    expect(request).toHaveBeenLastCalledWith("/api/orders?limit=50&cursor=microseconds-cursor");
  });

  it("fails closed with the original trace on malformed pages and summaries", async () => {
    const invalid: unknown[] = [
      null, [], { ...page, next_cursor: undefined }, { ...page, has_more: undefined },
      { ...page, next_cursor: "" }, { ...page, next_cursor: "x".repeat(1001) },
      { ...page, next_cursor: "next", has_more: true }, // nonterminal short page
      { items: [], next_cursor: "next", has_more: true },
      { ...page, has_more: true }, { ...page, items: Array.from({ length: 21 }, () => summary) },
      { ...page, items: [summary, summary] },
      { ...page, items: [summary, { ...summary, id: "91000000-0000-4000-8000-000000000002" }] },
      ...[{ id: "invalid" }, { status: "success" }, { payment_status: "ok" }, { total: null }, { total: true }, { total: -1 },
        { item_count: "2" }, { item_count: 0 }, { first_item: null }, { first_item: { product_name: "", product_image: null } },
        { updated_at: "invalid" }, { currency: "" }].map(change => ({ ...page, items: [{ ...summary, ...change }] })),
    ];
    for (const data of invalid) {
      request.mockResolvedValueOnce(response(data));
      await expect(listOrders()).rejects.toMatchObject({ code: "ORDER_PAGE_PROTOCOL_INVALID", traceId: "orders-trace" });
    }
    request.mockResolvedValueOnce(response({ ...page, next_cursor: "stalled", has_more: true }));
    await expect(listOrders({ limit: 1, cursor: "stalled" })).rejects.toMatchObject({ code: "ORDER_PAGE_PROTOCOL_INVALID", traceId: "orders-trace" });
  });

  it("preserves explicit authentication, outage and network failures without a fallback page", async () => {
    for (const status of [401, 403, 503]) {
      const failure = new ApiRequestError("读取失败", status, "ORDER_READ_DENIED", "server-trace");
      request.mockRejectedValueOnce(failure);
      await expect(listOrders()).rejects.toBe(failure);
    }
    const offline = new Error("网络不可用"); request.mockRejectedValueOnce(offline);
    await expect(listOrders()).rejects.toBe(offline);
  });
});
