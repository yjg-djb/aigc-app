import { describe, expect, it, vi } from "vitest";

import {
  decodeAdminOrderQueueCursor,
  decodeMerchantFulfillmentQueueCursor,
  encodeAdminOrderQueueCursor,
  encodeMerchantFulfillmentQueueCursor,
  normalizeAdminOrderQueueQuery,
  normalizeMerchantFulfillmentQueueQuery,
  normalizeOrderAction,
} from "../../server/context/commerce.ts";
import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const actor = "91000000-0000-4000-8000-000000000001";
const otherActor = "91000000-0000-4000-8000-000000000002";
const store = "91000000-0000-4000-8000-000000000003";
const otherStore = "91000000-0000-4000-8000-000000000004";
const item = "91000000-0000-4000-8000-000000000005";
const at = "2026-09-02T08:09:10.123456Z";

describe("order operations read authority", () => {
  it("binds strict microsecond admin cursors to actor and filter", () => {
    const cursor = encodeAdminOrderQueueCursor(at, item, actor, "processing");
    expect(decodeAdminOrderQueueCursor(cursor, actor, "processing")).toEqual({ at, id:item });
    expect(() => decodeAdminOrderQueueCursor(cursor, otherActor, "processing")).toThrow(expect.objectContaining({ code:"ADMIN_ORDER_CURSOR_INVALID" }));
    expect(() => decodeAdminOrderQueueCursor(cursor, actor, "all")).toThrow(expect.objectContaining({ code:"ADMIN_ORDER_CURSOR_INVALID" }));
    expect(() => encodeAdminOrderQueueCursor("2026-09-02T08:09:10.123Z", item, actor, "all")).toThrow(expect.objectContaining({ code:"ADMIN_ORDER_CURSOR_TIMESTAMP_INVALID" }));
    expect(() => normalizeAdminOrderQueueQuery({ limit:0 }, actor)).toThrow(expect.objectContaining({ code:"ADMIN_ORDER_PAGE_LIMIT_INVALID" }));
    expect(() => normalizeAdminOrderQueueQuery({ limit:51 }, actor)).toThrow(expect.objectContaining({ code:"ADMIN_ORDER_PAGE_LIMIT_INVALID" }));
  });

  it("binds merchant cursors to actor, store and filter", () => {
    const cursor = encodeMerchantFulfillmentQueueCursor(at, item, actor, store, "paid");
    expect(decodeMerchantFulfillmentQueueCursor(cursor, actor, "paid", store)).toEqual({ at, id:item, storeId:store });
    expect(() => decodeMerchantFulfillmentQueueCursor(cursor, actor, "paid", otherStore)).toThrow(expect.objectContaining({ code:"MERCHANT_FULFILLMENT_CURSOR_INVALID" }));
    expect(() => normalizeMerchantFulfillmentQueueQuery({ cursor, status:"processing" }, actor)).toThrow(expect.objectContaining({ code:"MERCHANT_FULFILLMENT_CURSOR_INVALID" }));
    expect(() => normalizeMerchantFulfillmentQueueQuery({ limit:"1.5" }, actor)).toThrow(expect.objectContaining({ code:"MERCHANT_FULFILLMENT_PAGE_LIMIT_INVALID" }));
  });

  it("adds bounded keyset indexes for platform and merchant queues", async () => {
    const migration = postgresSchemaMigrations.find(candidate => candidate.id === "0055_order_operations_read_pagination");
    const statements: string[] = [];
    const transaction: QueryExecutor = { query:vi.fn(async (statement: string) => { statements.push(statement);return { rows:[], rowCount:0 }; }) };
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql = statements.join("\n");
    expect(sql).toContain("orders_admin_created_page_idx on orders(created_at desc,id desc)");
    expect(sql).toContain("orders_admin_status_created_page_idx on orders(status,created_at desc,id desc)");
    expect(sql).toContain("order_fulfillments_order_page_idx on order_fulfillments(order_id,created_at,id)");
    expect(sql).toContain("order_fulfillments_store_updated_page_idx on order_fulfillments(store_id,updated_at desc,id desc)");
    expect(sql).toContain("order_fulfillments_store_status_updated_page_idx on order_fulfillments(store_id,status,updated_at desc,id desc)");
    expect(sql).toContain("order_items_fulfillment_page_idx on order_items(fulfillment_id,created_at,id)");
  });

  it("requires one exact caller-owned key and fails closed for payment and refund", () => {
    const key = "91000000-0000-4000-8000-000000000006";
    expect(normalizeOrderAction({ action:"cancel", note:"明确取消", idempotency_key:key }, key)).toMatchObject({ action:"cancel", idempotencyKey:key });
    expect(() => normalizeOrderAction({ action:"cancel", note:"明确取消", idempotency_key:key }, otherActor)).toThrow(expect.objectContaining({ code:"ORDER_ACTION_IDEMPOTENCY_KEY_MISMATCH" }));
    expect(() => normalizeOrderAction({ action:"confirm_payment", idempotency_key:key }, key)).toThrow(expect.objectContaining({ code:"PAYMENT_NOT_CONFIGURED", statusCode:503 }));
    expect(() => normalizeOrderAction({ action:"refund", idempotency_key:key }, key)).toThrow(expect.objectContaining({ code:"ORDER_REFUND_PROVIDER_REQUIRED", statusCode:503 }));
  });

  it("makes mutation receipts object-shaped, target-indexed and immutable", async () => {
    const migration = postgresSchemaMigrations.find(candidate => candidate.id === "0056_order_operations_mutation_receipts");
    const statements: string[] = [];
    const transaction: QueryExecutor = { query:vi.fn(async (statement: string) => { statements.push(statement);return { rows:[], rowCount:0 }; }) };
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql = statements.join("\n");
    expect(sql).toContain("commerce_action_idempotency_response_object");
    expect(sql).toContain("commerce_action_idempotency_target_idx");
    expect(sql).toContain("commerce_action_idempotency_immutable");
    expect(sql).toContain("COMMERCE_ACTION_RECEIPT_IMMUTABLE");
  });
});
