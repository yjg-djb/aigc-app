import { describe, expect, it } from "vitest";

import type { Database, DatabaseQueryResult, QueryExecutor } from "../../server/core/database.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";

const userId = "91000000-0000-4000-8000-000000000001";
const firstOrderId = "92000000-0000-4000-8000-000000000001";
const secondOrderId = "92000000-0000-4000-8000-000000000002";

function order(id: string, number: string, createdAt: string) {
  return {
    id,
    order_no: number,
    user_id: userId,
    address_snapshot: null,
    status: "completed",
    payment_status: "paid",
    subtotal: 10,
    shipping_fee: 0,
    discount: 0,
    total: 10,
    currency: "CNY",
    note: "",
    created_at: createdAt,
    updated_at: createdAt,
  };
}

describe("commerce order pagination query shape", () => {
  it("projects a minimal page with one data query and no detail hydration", async () => {
    const statements: string[] = [];
    const rowsByQuery = (statement: string): readonly Record<string, unknown>[] => {
      if (statement.includes("set_config")) return [];
      if (statement.includes("from orders o left join lateral")) return [
        { ...order(firstOrderId, "OD-2", "2026-08-28T02:00:00.000Z"),item_count:2,first_product_name:"First",first_product_image:"/first.png",cursor_at:"2026-08-28T02:00:00.000000Z" },
        { ...order(secondOrderId, "OD-1", "2026-08-28T01:00:00.000Z"),item_count:1,first_product_name:"Second",first_product_image:null,cursor_at:"2026-08-28T01:00:00.000000Z" },
      ];
      if (statement.includes("count(*) filter")) return [{ all_count: 2, pending_payment: 1, pending_shipment: 0, pending_receipt: 0, completed: 1 }];
      throw new Error(`Unexpected query: ${statement}`);
    };
    const query = async <Row extends object = Record<string, unknown>>(statement: string): Promise<DatabaseQueryResult<Row>> => {
      statements.push(statement);
      const rows = rowsByQuery(statement) as readonly Row[];
      return { rows, rowCount: rows.length };
    };
    const database: Database = {
      query,
      run: <Result>(operation: (transaction: QueryExecutor) => Promise<Result>) => operation({ query }),
      health: async () => ({ configured:true,reachable:true,database:"contract",latencyMs:0 }),
      close: async () => undefined,
    };

    const page = await createPostgresCommerceRepository(database).listOrders(userId, null, 20);

    // Account binding, the page, then one aggregate for the bucket counts; never per-order detail hydration.
    expect(statements).toHaveLength(3);
    expect(statements.filter((statement) => statement.includes("order_id=any($1::uuid[])"))).toHaveLength(0);
    expect(page.counts).toEqual({ all: 2, pending_payment: 1, pending_shipment: 0, pending_receipt: 0, completed: 1 });
    expect(page.items.map((item) => item.first_item?.product_name)).toEqual(["First", "Second"]);
    expect(page.items.map((item) => item.item_count)).toEqual([2, 1]);
    expect(page.items[0]).not.toHaveProperty("order_items");
    expect(page.items[0]).not.toHaveProperty("addresses");
    expect(page.nextCursor).toBeNull();
  });
});
