import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("after-sale message read authority migration",()=>{
  it("creates a role-bound exact target without rewriting legacy read timestamps",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0062_after_sale_message_read_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();
    await migration!.up(transaction);
    const sql=statements.join("\n");
    expect(sql).toContain("create table after_sale_message_read_authority");
    expect(sql).toContain("primary key(request_id,user_id,reader_role)");
    expect(sql).toContain("last_read_message_id uuid not null");
    expect(sql).toContain("AFTER_SALE_MESSAGE_READ_TARGET_INVALID");
    expect(sql).toContain("AFTER_SALE_MESSAGE_READ_REGRESSION");
    expect(sql).toContain("account_roles ar");
    expect(sql).not.toMatch(/alter table after_sale_message_reads|update after_sale_message_reads|delete from after_sale_message_reads/u);
  });
});
