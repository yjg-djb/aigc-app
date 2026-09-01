import { describe,expect,it,vi } from "vitest";
import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("merchant policy option pagination migration contract",()=>{
  it("requires active option shapes and installs store-scoped keyset indexes",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0042_merchant_policy_option_pagination");
    expect(migration).toBeDefined();
    const statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    await migration!.up(transaction);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain("merchant_policy_active_brand_option_shape");
    expect(statements[0]).toContain("merchant_policy_active_license_option_shape");
    expect(statements[0]).toContain("merchant_policy_owned_brands_page_idx");
    expect(statements[0]).toContain("merchant_policy_active_licenses_page_idx");
    expect(statements[0]).toContain("evidence_object_path");
  });
});
