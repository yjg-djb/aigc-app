import { describe,expect,it } from "vitest";

import { decodeCatalogTaskCursor,decodeCatalogTaskItemCursor,encodeCatalogTaskCursor,encodeCatalogTaskItemCursor,normalizeCatalogTaskItemListQuery,normalizeCatalogTaskListQuery } from "../../server/context/merchant-catalog.ts";

const account="e1000000-0000-4000-8000-000000000001",otherAccount="e2000000-0000-4000-8000-000000000002",store="e3000000-0000-4000-8000-000000000003",otherStore="e4000000-0000-4000-8000-000000000004",task="e5000000-0000-4000-8000-000000000005",otherTask="e6000000-0000-4000-8000-000000000006",item="e7000000-0000-4000-8000-000000000007";

describe("merchant catalog task pagination",()=>{
  it("preserves PostgreSQL microseconds and binds task cursors to account and store",()=>{
    const cursor=encodeCatalogTaskCursor("2026-09-02T01:02:03.123456Z",task,account,store);expect(decodeCatalogTaskCursor(cursor,account,store)).toEqual({at:"2026-09-02T01:02:03.123456Z",id:task});expect(()=>decodeCatalogTaskCursor(cursor,otherAccount,store)).toThrow(expect.objectContaining({code:"CATALOG_TASK_CURSOR_INVALID"}));expect(()=>decodeCatalogTaskCursor(cursor,account,otherStore)).toThrow(expect.objectContaining({code:"CATALOG_TASK_CURSOR_INVALID"}));
  });

  it("binds item cursors to the exact task and enforces strict page sizes",()=>{
    const cursor=encodeCatalogTaskItemCursor(17,item,account,store,task);expect(decodeCatalogTaskItemCursor(cursor,account,store,task)).toEqual({sourceRow:17,id:item});expect(()=>decodeCatalogTaskItemCursor(cursor,account,store,otherTask)).toThrow(expect.objectContaining({code:"CATALOG_TASK_ITEM_CURSOR_INVALID"}));expect(normalizeCatalogTaskListQuery({},account,store).limit).toBe(20);expect(normalizeCatalogTaskItemListQuery({limit:"50"},account,store,task).limit).toBe(50);expect(()=>normalizeCatalogTaskListQuery({limit:"0"},account,store)).toThrow(expect.objectContaining({code:"CATALOG_TASK_PAGE_LIMIT_INVALID"}));expect(()=>normalizeCatalogTaskItemListQuery({limit:"51"},account,store,task)).toThrow(expect.objectContaining({code:"CATALOG_TASK_ITEM_PAGE_LIMIT_INVALID"}));
  });
});
