import { describe,expect,it,vi } from "vitest";

import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

describe("content safety authorization audit migration",()=>{
  it("backfills exact immutable audit links and installs deferred database guards",async()=>{const migration=postgresSchemaMigrations.find(item=>item.id==="0047_content_safety_authorization_audit"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");expect(sql).toContain("platform.content.moderate");expect(sql).toContain("CONTENT_MODERATION_AUDIT_BACKFILL_INCOMPLETE");expect(sql).toContain("CONTENT_PUBLICATION_AUDIT_BACKFILL_INCOMPLETE");expect(sql).toContain("platform_content_audit_event_idx");expect(sql).toContain("create constraint trigger content_moderation_platform_audit_required");expect(sql).toContain("create constraint trigger content_publication_platform_audit_required");expect(sql).toContain("deferrable initially deferred");expect(sql).toContain("CONTENT_MODERATION_PLATFORM_AUDIT_REQUIRED");expect(sql).toContain("CONTENT_PUBLICATION_PLATFORM_AUDIT_REQUIRED");});
});
