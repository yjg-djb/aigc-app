import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("product review authorization audit migration",()=>{
  it("backfills review evidence and installs immutable deferred database guards",async()=>{const migration=postgresSchemaMigrations.find(item=>item.id==="0048_product_review_authorization_audit"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");expect(sql).toContain("platform.catalog.review");expect(sql).toContain("PRODUCT_REVIEW_AUDIT_BACKFILL_INCOMPLETE");expect(sql).toContain("PRODUCT_REVIEW_BATCH_ITEM_AUDIT_BACKFILL_INCOMPLETE");expect(sql).toContain("PRODUCT_REVIEW_BATCH_AUDIT_BACKFILL_INCOMPLETE");expect(sql).toContain("platform_catalog_review_receipt_audit_idx");expect(sql).toContain("product_review_batch_items_immutable");expect(sql).toContain("create constraint trigger product_review_transition_audit_required");expect(sql).toContain("create constraint trigger product_review_batch_item_audit_required");expect(sql).toContain("create constraint trigger product_review_batch_audit_required");expect(sql).toContain("PRODUCT_REVIEW_PLATFORM_AUDIT_REQUIRED");expect(sql).toContain("PRODUCT_REVIEW_BATCH_ITEM_AUDIT_REQUIRED");expect(sql).toContain("PRODUCT_REVIEW_BATCH_AUDIT_REQUIRED");});
});
