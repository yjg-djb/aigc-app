import { describe,expect,it,vi } from "vitest";

import { decodeManualTaskCursor,encodeManualTaskCursor,normalizeManualTaskListQuery } from "../../server/context/ai-generation.ts";
import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const admin="a3000000-0000-4000-8000-000000000003",other="a4000000-0000-4000-8000-000000000004",task="a5000000-0000-4000-8000-000000000005";

describe("AI manual task pagination",()=>{
  it("preserves microseconds and binds cursors to the admin and status",()=>{const cursor=encodeManualTaskCursor(2,"2026-09-03T09:10:11.123456Z",task,admin,"open");expect(decodeManualTaskCursor(cursor,admin,"open")).toEqual({priorityRank:2,at:"2026-09-03T09:10:11.123456Z",id:task});expect(()=>decodeManualTaskCursor(cursor,other,"open")).toThrow(expect.objectContaining({code:"AI_MANUAL_TASK_CURSOR_INVALID"}));expect(()=>decodeManualTaskCursor(cursor,admin,"resolved")).toThrow(expect.objectContaining({code:"AI_MANUAL_TASK_CURSOR_INVALID"}));expect(normalizeManualTaskListQuery({status:"all",cursor:null,limit:50},admin).limit).toBe(50);expect(()=>normalizeManualTaskListQuery({status:"all",cursor:null,limit:51},admin)).toThrow(expect.objectContaining({code:"AI_MANUAL_TASK_PAGE_LIMIT_INVALID"}));});
  it("adds indexes for filtered and unfiltered operational ordering",async()=>{const migration=postgresSchemaMigrations.find(item=>item.id==="0076_ai_manual_task_read_pagination"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");expect(sql).toContain("ai_manual_tasks_operations_page_idx");expect(sql).toContain("ai_manual_tasks_status_operations_page_idx");expect(sql).toContain("created_at,id");});
});
