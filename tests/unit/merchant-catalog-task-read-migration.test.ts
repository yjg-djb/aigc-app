import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("merchant catalog task read authority migration",()=>{
  it("bounds task summaries and installs task-item and active-category lookup indexes",async()=>{
    const migration=postgresSchemaMigrations.find(item=>item.id==="0053_merchant_catalog_task_read_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");expect(sql).toContain("CATALOG_TASK_RESULT_PAYLOAD_TOO_LARGE");expect(sql).toContain("merchant_catalog_tasks_result_bounds");expect(sql).toContain("merchant_catalog_tasks_rollback_receipt_shape");expect(sql).toContain("merchant_catalog_tasks_rollback_idempotency_idx");expect(sql).toContain("merchant_catalog_task_items_page_idx on merchant_catalog_task_items(task_id,source_row,id)");expect(sql).toContain("product_categories_active_name_idx on product_categories(name,id)");
  });
});
