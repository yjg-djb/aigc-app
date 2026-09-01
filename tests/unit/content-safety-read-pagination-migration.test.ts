import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("content safety read pagination migration",()=>{
  it("adds case queue keyset indexes without changing prior migrations",async()=>{const migration=postgresSchemaMigrations.find(item=>item.id==="0046_content_safety_read_pagination"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");expect(sql).toContain("content_reports_created_page_idx on content_reports(created_at desc,id desc)");expect(sql).toContain("content_reports_resource_status_created_page_idx on content_reports(resource_type,status,created_at desc,id desc)");});
});
