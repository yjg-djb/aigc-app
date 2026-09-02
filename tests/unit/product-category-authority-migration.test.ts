import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("product category authority migration",()=>{
  it("bounds category payloads and installs page, attribute-cap, and product authority guards",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0052_product_category_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");expect(sql).toContain("product_categories_active_product_page_idx on product_categories(sort_order,name,id)");expect(sql).toContain("PRODUCT_CATEGORY_ATTRIBUTE_LIMIT_EXCEEDED");expect(sql).toContain("PRODUCT_CATEGORY_AUTHORITY_BACKFILL_INVALID");expect(sql).toContain("create trigger products_category_authority");expect(sql).toContain("PRODUCT_CATEGORY_REQUIRED");expect(sql).toContain("PRODUCT_CATEGORY_NOT_ACTIVE");expect(sql).toContain("new.category=authoritative_name");
  });
});
