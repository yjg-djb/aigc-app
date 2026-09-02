import { describe,expect,it } from "vitest";

import { encodeStoreGovernanceHistoryCursor,encodeStoreGovernanceQueueCursor,normalizeStoreGovernanceHistoryQuery,normalizeStoreGovernanceQueueQuery } from "../../server/context/merchant-catalog.ts";

const admin="e1000000-0000-4000-8000-000000000001",otherAdmin="e1000000-0000-4000-8000-000000000002",store="e2000000-0000-4000-8000-000000000001",otherStore="e2000000-0000-4000-8000-000000000002",item="e3000000-0000-4000-8000-000000000001",at="2026-09-02T01:02:03.123456Z",asOf="2026-09-02T02:03:04.654321Z";

describe("merchant store governance pagination",()=>{
  it("requires strict 1–50 integer page sizes",()=>{
    for(const limit of ["0","51","1.5","abc"])expect(()=>normalizeStoreGovernanceQueueQuery({status:"pending",qualification:null,cursor:null,limit},admin)).toThrow(expect.objectContaining({code:"STORE_GOVERNANCE_QUEUE_PAGE_LIMIT_INVALID"}));
    expect(normalizeStoreGovernanceQueueQuery({status:"pending",qualification:null,cursor:null,limit:"20"},admin).limit).toBe(20);
    expect(()=>normalizeStoreGovernanceHistoryQuery({cursor:null,limit:"51"},admin,store)).toThrow(expect.objectContaining({code:"STORE_GOVERNANCE_HISTORY_PAGE_LIMIT_INVALID"}));
  });

  it("binds microsecond queue cursors to actor, status and qualification",()=>{
    const cursor=encodeStoreGovernanceQueueCursor(at,item,asOf,admin,"active","current"),query=normalizeStoreGovernanceQueueQuery({status:"active",qualification:"current",cursor,limit:10},admin);
    expect(query.cursor).toEqual({at,id:item,asOf});
    expect(()=>normalizeStoreGovernanceQueueQuery({status:"active",qualification:"expiring",cursor,limit:10},admin)).toThrow(expect.objectContaining({code:"STORE_GOVERNANCE_QUEUE_CURSOR_INVALID"}));
    expect(()=>normalizeStoreGovernanceQueueQuery({status:"disabled",qualification:null,cursor,limit:10},admin)).toThrow(expect.objectContaining({code:"STORE_GOVERNANCE_QUEUE_CURSOR_INVALID"}));
    expect(()=>normalizeStoreGovernanceQueueQuery({status:"active",qualification:"current",cursor,limit:10},otherAdmin)).toThrow(expect.objectContaining({code:"STORE_GOVERNANCE_QUEUE_CURSOR_INVALID"}));
  });

  it("binds history cursors to actor and exact store",()=>{
    const cursor=encodeStoreGovernanceHistoryCursor(at,item,admin,store);expect(normalizeStoreGovernanceHistoryQuery({cursor,limit:20},admin,store).cursor).toEqual({at,id:item});
    expect(()=>normalizeStoreGovernanceHistoryQuery({cursor,limit:20},otherAdmin,store)).toThrow(expect.objectContaining({code:"STORE_GOVERNANCE_HISTORY_CURSOR_INVALID"}));
    expect(()=>normalizeStoreGovernanceHistoryQuery({cursor,limit:20},admin,otherStore)).toThrow(expect.objectContaining({code:"STORE_GOVERNANCE_HISTORY_CURSOR_INVALID"}));
  });
});
