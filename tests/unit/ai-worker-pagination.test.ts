import { describe,expect,it } from "vitest";

import { decodeAiWorkerCursor,encodeAiWorkerCursor,normalizeAiWorkerListQuery,requireAiWorkerId } from "../../server/context/ai-generation.ts";

const admin="a3000000-0000-4000-8000-000000000003",other="a4000000-0000-4000-8000-000000000004";

describe("AI worker roster pagination",()=>{
  it("binds stable worker-id cursors to one administrator",()=>{const cursor=encodeAiWorkerCursor("worker:release-001",admin);expect(decodeAiWorkerCursor(cursor,admin)).toEqual({id:"worker:release-001"});expect(()=>decodeAiWorkerCursor(cursor,other)).toThrow(expect.objectContaining({code:"AI_WORKER_CURSOR_INVALID"}));});
  it("enforces bounded pages and rejects unsafe worker identifiers",()=>{expect(normalizeAiWorkerListQuery({cursor:null,limit:50},admin)).toMatchObject({actorId:admin,limit:50,cursor:null});expect(()=>normalizeAiWorkerListQuery({cursor:null,limit:51},admin)).toThrow(expect.objectContaining({code:"AI_WORKER_PAGE_LIMIT_INVALID"}));expect(requireAiWorkerId(" worker-1 ")).toBe("worker-1");expect(()=>requireAiWorkerId("worker\nforged")).toThrow(expect.objectContaining({code:"AI_WORKER_ID_INVALID"}));});
});
