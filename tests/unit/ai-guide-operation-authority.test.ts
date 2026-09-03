import { describe,expect,it,vi } from "vitest";

import { aiGuideOperationsView,type AiGuideCommand } from "../../server/context/ai-guide.ts";
import { decodeAiGuideOperationsCursor,encodeAiGuideOperationsCursor,normalizeAiGuideOperationsListQuery } from "../../server/context/ai-generation.ts";
import type { QueryExecutor } from "../../server/core/database.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const admin="a3000000-0000-4000-8000-000000000003",otherAdmin="a3100000-0000-4000-8000-000000000003",user="a1000000-0000-4000-8000-000000000001",key="a3930000-0000-4000-8000-000000000003";

describe("AI guide operation authority",()=>{
  it("binds microsecond cursors to administrator and status",()=>{const cursor=encodeAiGuideOperationsCursor("2026-09-03T12:00:00.123456Z",user,key,admin,"outcome_unknown");expect(decodeAiGuideOperationsCursor(cursor,admin,"outcome_unknown")).toEqual({at:"2026-09-03T12:00:00.123456Z",userId:user,idempotencyKey:key});expect(()=>decodeAiGuideOperationsCursor(cursor,otherAdmin,"outcome_unknown")).toThrowError(expect.objectContaining({code:"AI_GUIDE_OPERATIONS_CURSOR_INVALID"}));expect(()=>decodeAiGuideOperationsCursor(cursor,admin,"failed")).toThrowError(expect.objectContaining({code:"AI_GUIDE_OPERATIONS_CURSOR_INVALID"}));});

  it("enforces strict status and page limits",()=>{expect(normalizeAiGuideOperationsListQuery({status:"outcome_unknown",cursor:null,limit:50},admin)).toMatchObject({status:"outcome_unknown",limit:50});expect(()=>normalizeAiGuideOperationsListQuery({status:"unknown",cursor:null,limit:20},admin)).toThrowError(expect.objectContaining({code:"AI_GUIDE_OPERATIONS_STATUS_INVALID"}));expect(()=>normalizeAiGuideOperationsListQuery({status:"all",cursor:null,limit:51},admin)).toThrowError(expect.objectContaining({code:"AI_GUIDE_OPERATIONS_PAGE_LIMIT_INVALID"}));});

  it("redacts result content and Provider response identifiers",()=>{const command:AiGuideCommand={idempotencyKey:key,userId:user,requestFingerprint:"f".repeat(64),status:"completed",provider:"doubao",model:"guide-v1",providerInvoked:true,result:{mode:"live",status:"ready_to_generate",reply:"private reply",nextQuestion:"",missingFields:[],brief:{},concepts:[],generationPrompt:"private prompt",responseId:"private-provider-id"},failureCode:null,createdAt:"2026-09-03T12:00:00.000Z",completedAt:"2026-09-03T12:00:01.000Z",updatedAt:"2026-09-03T12:00:01.000Z"},view=aiGuideOperationsView(command);expect(view).toMatchObject({idempotencyKey:key,userRef:user,status:"completed",providerInvoked:true});expect(view).not.toHaveProperty("result");expect(view).not.toHaveProperty("reply");expect(view).not.toHaveProperty("generationPrompt");expect(view).not.toHaveProperty("responseId");});

  it("adds terminal outcome fencing plus recovery and page indexes",async()=>{const migration=postgresSchemaMigrations.find(item=>item.id==="0082_ai_guide_operation_authority"),statements:string[]=[],transaction:QueryExecutor={query:vi.fn(async(statement:string)=>{statements.push(statement);return{rows:[],rowCount:0};})};expect(migration).toBeTruthy();await migration!.up(transaction);const sql=statements.join("\n");expect(sql).toContain("status in('processing','completed','failed','outcome_unknown')");expect(sql).toContain("failure_code='AI_GUIDE_OUTCOME_UNKNOWN'");expect(sql).toContain("AI_GUIDE_COMMAND_TERMINAL_IMMUTABLE");expect(sql).toContain("ai_guide_commands_created_idx");expect(sql).toContain("ai_guide_commands_status_created_idx");expect(sql).toContain("ai_guide_commands_stale_processing_idx");});
});
