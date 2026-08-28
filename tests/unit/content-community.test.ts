import { describe,expect,it } from "vitest";

import { assessContent,contentFingerprint,encodeCursor,normalizeComment,normalizeCreation,normalizePublication,normalizeReport,parseCursor } from "../../server/context/content-community.ts";

describe("content community context",()=>{
  it("classifies allowed, review and blocked policy inputs",()=>{expect(assessContent("普通的设计灵感")).toBe("allow");expect(assessContent("内容提及暴力场景")).toBe("review");expect(assessContent("这是交易毒品内容")).toBe("block");});
  it("normalizes private creation payloads without deriving production types from fixtures",()=>{expect(normalizeCreation({productId:null,payload:{title:"草稿",imageUrl:"asset://private"}})).toEqual({product_id:null,title:"草稿",payload:{title:"草稿",imageUrl:"asset://private"}});});
  it("normalizes publication versions while preserving only authoritative asset fields",()=>{const result=normalizePublication({title:"公开作品",body:"设计说明",content_kind:"scene",expected_version:2,related_product_ids:["40000000-0000-4000-8000-000000000001"]},{cover_asset_ref:"asset://cover",payload:{imageUrl:"https://untrusted.example.test/client-value"}});expect(result).toMatchObject({expectedVersion:2,contentKind:"scene",coverAssetRef:"asset://cover"});});
  it("accepts GitHub report categories and validates comment input",()=>{expect(normalizeReport({resource_type:"creation",resource_id:"81000000-0000-4000-8000-000000000001",category:"privacy",details:"暴露个人信息"})).toMatchObject({resourceType:"creation",category:"privacy"});expect(normalizeComment({body:"很有启发",parent_id:null})).toEqual({body:"很有启发",parentId:null});});
  it("round-trips stable cursors and canonical fingerprints",()=>{const cursor=encodeCursor("2026-08-02T00:00:00.000Z","81000000-0000-4000-8000-000000000001");expect(parseCursor(cursor)).toEqual({at:"2026-08-02T00:00:00.000Z",id:"81000000-0000-4000-8000-000000000001"});expect(contentFingerprint({b:2,a:1})).toBe(contentFingerprint({a:1,b:2}));});
});
