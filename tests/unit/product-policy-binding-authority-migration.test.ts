import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("product policy binding authority migration contract",()=>{
  it("installs policy foreign keys, lookup indexes, a database-time trigger and a fail-closed audit",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0043_product_policy_binding_authority");
    expect(migration).toBeDefined();
    const statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    await migration!.up(transaction);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain("products_brand_policy_resource_fkey");
    expect(statements[0]).toContain("products_ip_license_policy_resource_fkey");
    expect(statements[0]).toContain("products_policy_binding_authority");
    expect(statements[0]).toContain("statement_timestamp()");
    expect(statements[0]).toContain("PRODUCT_POLICY_BINDING_BACKFILL_INVALID");
    expect(statements[0]).toContain("PRODUCT_IP_LICENSE_CATEGORY_FORBIDDEN");
  });
});
