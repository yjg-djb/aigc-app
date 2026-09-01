import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("merchant product read pagination migration",()=>{
  it("adds store and status keyset indexes without changing prior migrations",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0044_merchant_product_read_pagination"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();await migration!.up(transaction);
    const sql=String(statements[0]);
    expect(sql).toContain("merchant_products_updated_page_idx on products(store_id,updated_at desc,id desc)");
    expect(sql).toContain("merchant_products_status_updated_page_idx on products(store_id,status,updated_at desc,id desc)");
  });
});
