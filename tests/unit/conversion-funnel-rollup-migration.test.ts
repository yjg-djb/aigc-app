import { describe,expect,it,vi } from "vitest";
import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("conversion funnel rollup migration contract",()=>{
  it("locks the source, caps legacy backfill, and installs one set-based insert trigger",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0041_conversion_funnel_daily_rollups");
    expect(migration).toBeDefined();
    const statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    await migration!.up(transaction);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain("lock table conversion_funnel_events in share row exclusive mode");
    expect(statements[0]).toContain("limit 500001");
    expect(statements[0]).toContain("CONVERSION_FUNNEL_ROLLUP_BACKFILL_TOO_LARGE");
    expect(statements[0]).toContain("referencing new table as inserted_conversion_events for each statement");
  });
});
