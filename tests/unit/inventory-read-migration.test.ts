import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("merchant inventory read migration",()=>{
  it("adds the bounded low-stock page index after the existing ledger page index",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0054_merchant_inventory_read_pagination"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");expect(sql).toContain("merchant_inventory_alert_page_idx on product_variants(id)");expect(sql).toContain("where stock<=low_stock_threshold");
  });
});
