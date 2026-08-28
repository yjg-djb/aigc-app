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
  it("hydrates a page with a constant four queries instead of per-order reads", async () => {
    const statements: string[] = [];
    const rowsByQuery = (statement: string): readonly Record<string, unknown>[] => {
      if (statement.includes("set_config")) return [];
      if (statement.includes("from orders where")) return [
        order(firstOrderId, "OD-2", "2026-08-28T02:00:00.000Z"),
        order(secondOrderId, "OD-1", "2026-08-28T01:00:00.000Z"),
      ];
      if (statement.startsWith("select * from order_items where order_id=any")) return [
        { id:"93000000-0000-4000-8000-000000000001",order_id:firstOrderId,product_name:"First",unit_price:10,quantity:1,line_total:10,customization:{},created_at:"2026-08-28T02:00:00.000Z" },
        { id:"93000000-0000-4000-8000-000000000002",order_id:secondOrderId,product_name:"Second",unit_price:10,quantity:1,line_total:10,customization:{},created_at:"2026-08-28T01:00:00.000Z" },
      ];
      if (statement.startsWith("select * from order_fulfillments where order_id=any")) return [
        { id:"94000000-0000-4000-8000-000000000001",order_id:firstOrderId,store_id:"95000000-0000-4000-8000-000000000001",store_name:"Store",status:"completed",subtotal:10,created_at:"2026-08-28T02:00:00.000Z",updated_at:"2026-08-28T02:00:00.000Z" },
        { id:"94000000-0000-4000-8000-000000000002",order_id:secondOrderId,store_id:"95000000-0000-4000-8000-000000000001",store_name:"Store",status:"completed",subtotal:10,created_at:"2026-08-28T01:00:00.000Z",updated_at:"2026-08-28T01:00:00.000Z" },
      ];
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

    expect(statements).toHaveLength(4);
    expect(statements.filter((statement) => statement.includes("order_id=any($1::uuid[])"))).toHaveLength(2);
    expect(page.items.map((item) => item.order_items[0]?.product_name)).toEqual(["First", "Second"]);
    expect(page.items.every((item) => item.order_fulfillments.length === 1)).toBe(true);
    expect(page.nextCursor).toBeNull();
  });
});
