import { describe,expect,it } from "vitest";

import { decodeInventoryAlertCursor,decodeInventoryMovementCursor,encodeInventoryAlertCursor,encodeInventoryMovementCursor,normalizeInventoryAlertListQuery,normalizeInventoryMovementListQuery } from "../../server/context/product-governance.ts";

const actor="a1000000-0000-4000-8000-000000000001",store="a2000000-0000-4000-8000-000000000002",otherActor="a3000000-0000-4000-8000-000000000003",otherStore="a4000000-0000-4000-8000-000000000004",variant="a5000000-0000-4000-8000-000000000005",movement="a6000000-0000-4000-8000-000000000006";

describe("merchant inventory read pagination",()=>{
  it("binds alert cursors to the exact account and store",()=>{
    const cursor=encodeInventoryAlertCursor(variant,actor,store);expect(decodeInventoryAlertCursor(cursor,actor,store)).toEqual({id:variant});expect(normalizeInventoryAlertListQuery({cursor,limit:"17"},actor,store)).toMatchObject({limit:17,cursor:{id:variant}});expect(()=>decodeInventoryAlertCursor(cursor,otherActor,store)).toThrow(expect.objectContaining({code:"INVENTORY_ALERT_CURSOR_INVALID"}));expect(()=>decodeInventoryAlertCursor(cursor,actor,otherStore)).toThrow(expect.objectContaining({code:"INVENTORY_ALERT_CURSOR_INVALID"}));
    for(const limit of [0,51,"2.5","unknown"])expect(()=>normalizeInventoryAlertListQuery({cursor:null,limit},actor,store)).toThrow(expect.objectContaining({code:"INVENTORY_ALERT_PAGE_LIMIT_INVALID"}));
  });

  it("preserves PostgreSQL microseconds and binds movement cursors to account and store",()=>{
    const at="2026-09-02T03:04:05.123456Z",cursor=encodeInventoryMovementCursor(at,movement,actor,store);expect(decodeInventoryMovementCursor(cursor,actor,store)).toEqual({at,id:movement});expect(normalizeInventoryMovementListQuery({cursor,limit:50},actor,store)).toMatchObject({limit:50,cursor:{at,id:movement}});expect(()=>decodeInventoryMovementCursor(cursor,otherActor,store)).toThrow(expect.objectContaining({code:"INVENTORY_MOVEMENT_CURSOR_INVALID"}));expect(()=>decodeInventoryMovementCursor(cursor,actor,otherStore)).toThrow(expect.objectContaining({code:"INVENTORY_MOVEMENT_CURSOR_INVALID"}));expect(()=>normalizeInventoryMovementListQuery({cursor:"not-a-cursor",limit:20},actor,store)).toThrow(expect.objectContaining({code:"INVENTORY_MOVEMENT_CURSOR_INVALID"}));
    for(const limit of [-1,51,"1e2",null]){if(limit===null)expect(normalizeInventoryMovementListQuery({cursor:null,limit},actor,store).limit).toBe(20);else expect(()=>normalizeInventoryMovementListQuery({cursor:null,limit},actor,store)).toThrow(expect.objectContaining({code:"INVENTORY_MOVEMENT_PAGE_LIMIT_INVALID"}));}
  });
});
