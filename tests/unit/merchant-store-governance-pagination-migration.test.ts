import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("merchant store governance pagination migration",()=>{
  it("adds bounded qualification queue indexes without replacing the existing history index",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0050_merchant_store_governance_pagination"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");
    expect(sql).toContain("stores_governance_qualification_page_idx");expect(sql).toContain("stores_governance_missing_qualification_page_idx");
    expect(sql).not.toContain("drop index");expect(sql).not.toContain("store_governance_events_store_created_idx");
  });
});
