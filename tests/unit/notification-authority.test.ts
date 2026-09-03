import { readFileSync } from "node:fs";

import { describe,expect,it,vi } from "vitest";

import { decodeNotificationCursor,encodeNotificationCursor,normalizeNotificationPage,normalizeNotificationPreferences,normalizeNotificationRead } from "../../server/context/commerce.ts";
import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const account="92000000-0000-4000-8000-000000000001",otherAccount="92000000-0000-4000-8000-000000000002",notification="92000000-0000-4000-8000-000000000003",otherNotification="92000000-0000-4000-8000-000000000004",key="92000000-0000-4000-8000-000000000005",at="2026-09-02T08:09:10.123456Z";

describe("notification read and write authority",()=>{
  it("binds strict microsecond cursors to one account and enforces 1 to 50 pages",()=>{
    const cursor=encodeNotificationCursor(at,notification,account);
    expect(decodeNotificationCursor(cursor,account)).toEqual({at,id:notification,userId:account});
    expect(()=>decodeNotificationCursor(cursor,otherAccount)).toThrow(expect.objectContaining({code:"NOTIFICATION_CURSOR_INVALID"}));
    expect(()=>encodeNotificationCursor("2026-09-02T08:09:10.123Z",notification,account)).toThrow(expect.objectContaining({code:"NOTIFICATION_CURSOR_TIMESTAMP_INVALID"}));
    expect(normalizeNotificationPage({cursor,limit:"50"},account)).toEqual({cursor:{at,id:notification,userId:account},limit:50});
    expect(()=>normalizeNotificationPage({limit:0},account)).toThrow(expect.objectContaining({code:"NOTIFICATION_PAGE_LIMIT_INVALID"}));
    expect(()=>normalizeNotificationPage({limit:51},account)).toThrow(expect.objectContaining({code:"NOTIFICATION_PAGE_LIMIT_INVALID"}));
  });

  it("requires explicit unique ids and one exact caller-owned key",()=>{
    expect(normalizeNotificationRead({ids:[notification,otherNotification],idempotency_key:key},key)).toEqual({ids:[notification,otherNotification],idempotencyKey:key});
    expect(()=>normalizeNotificationRead({ids:[],idempotency_key:key},key)).toThrow(expect.objectContaining({code:"NOTIFICATION_READ_IDS_INVALID"}));
    expect(()=>normalizeNotificationRead({ids:[notification,notification],idempotency_key:key},key)).toThrow(expect.objectContaining({code:"NOTIFICATION_READ_IDS_DUPLICATE"}));
    expect(()=>normalizeNotificationRead({ids:[notification],idempotency_key:key},otherNotification)).toThrow(expect.objectContaining({code:"NOTIFICATION_READ_IDEMPOTENCY_KEY_MISMATCH"}));
  });

  it("requires boolean preferences, a positive expected version and exact key",()=>{
    const input={follow_enabled:true,interaction_enabled:false,include_message_preview:true,expected_version:3,idempotency_key:key};
    expect(normalizeNotificationPreferences(input,key)).toMatchObject({follow_enabled:true,interaction_enabled:false,include_message_preview:true,expectedVersion:3,idempotencyKey:key});
    expect(()=>normalizeNotificationPreferences({...input,expected_version:0},key)).toThrow(expect.objectContaining({code:"NOTIFICATION_PREFERENCES_VERSION_INVALID"}));
    expect(()=>normalizeNotificationPreferences({...input,follow_enabled:"yes"},key)).toThrow(expect.objectContaining({code:"NOTIFICATION_PREFERENCES_INVALID"}));
    expect(()=>normalizeNotificationPreferences(input,notification)).toThrow(expect.objectContaining({code:"NOTIFICATION_PREFERENCES_IDEMPOTENCY_KEY_MISMATCH"}));
  });

  it("adds bounded payload, read-state, unread-index and version constraints",async()=>{
    const migration=postgresSchemaMigrations.find(candidate=>candidate.id==="0057_notification_read_write_authority"),statements:string[]=[];
    const transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");
    expect(sql).toContain("notifications_display_shape");expect(sql).toContain("notifications_read_state");expect(sql).toContain("notifications_user_unread_idx");expect(sql).toContain("notification_preferences_version_positive");
  });

  it("adds leased delivery outcomes, dead letters and independent worker dispatch",async()=>{
    const migration=postgresSchemaMigrations.find(candidate=>candidate.id==="0058_notification_outbox_delivery_authority"),statements:string[]=[];
    const transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};
    expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n"),worker=readFileSync("server/worker.ts","utf8");
    expect(sql).toContain("commerce_outbox_delivery_state");expect(sql).toContain("commerce_outbox_expired_lease_idx");expect(sql).toContain("suppressed_preference");expect(sql).toContain("dead_letter");
    expect(worker).toContain("createPostgresContentRepository");expect(worker).toContain("NOTIFICATION_OUTBOX_POLL_MS");expect(worker).toContain("notification_outbox_dispatch_failed");expect(worker).toContain("serializeError(error,fallbackCode)");expect(worker).not.toContain("error.message");expect(worker).not.toContain("if(expired>0)await commerceRepository.dispatchOutbox");
  });
});
