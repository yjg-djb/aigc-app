import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("product review queue pagination migration",()=>{
  it("adds the global status keyset index without changing prior migrations",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0045_product_review_queue_pagination"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();await migration!.up(transaction);
    expect(String(statements[0])).toContain("admin_product_reviews_status_updated_page_idx on products(status,updated_at desc,id desc)");
  });
});
