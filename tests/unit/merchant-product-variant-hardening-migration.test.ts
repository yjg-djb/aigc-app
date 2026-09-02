import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("merchant product variant hardening migration",()=>{
  it("adds the keyset index and serialized 500-variant database guard",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0051_merchant_product_variant_hardening"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");
    expect(sql).toContain("product_variants_product_updated_page_idx on product_variants(product_id,updated_at desc,id desc)");expect(sql).toContain("pg_advisory_xact_lock");expect(sql).toContain(">=500");expect(sql).toContain("product_variants_limit_guard");
  });
});
