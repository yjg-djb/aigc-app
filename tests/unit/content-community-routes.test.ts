import { describe,expect,it,vi } from "vitest";

import { createContentCommunityRoutes } from "../../server/api/routes/content-community-routes.ts";
import { encodeCursor,encodeOwnedPublicationCursor,parseCursor,parseOwnedPublicationCursor } from "../../server/context/content-community.ts";
import { createContentCommunityService } from "../../server/orchestration/content-community-service.ts";

const principal={
  accountId:"90000000-0000-4000-8000-000000000001",subject:"consumer",issuer:"https://identity.example.test",
  email:null,displayName:"Consumer",avatarUrl:null,role:"consumer" as const,assuranceLevel:"aal1" as const,
  authenticationMethods:[],
};

describe("content community idempotency receipts",()=>{
  it("preserves PostgreSQL sub-millisecond precision in content cursors",()=>{
    const at="2026-08-28 08:50:20.123456+00",id="90000000-0000-4000-8000-000000000012";
    expect(parseCursor(encodeCursor(at,id))).toEqual({at,id});
    const owned=encodeOwnedPublicationCursor(at,id,principal.accountId);
    expect(parseOwnedPublicationCursor(owned,principal.accountId)).toEqual({at,id});
    expect(()=>parseOwnedPublicationCursor(owned,"90000000-0000-4000-8000-000000000099")).toThrowError(expect.objectContaining({code:"CONTENT_PUBLICATION_CURSOR_ACCOUNT_MISMATCH"}));
  });

  it("forwards owned-publication cursor pages and rejects invalid page sizes",async()=>{
    const listPublications=vi.fn().mockResolvedValue({items:[],next_cursor:"next-page"}),send=vi.fn();
    const route=createContentCommunityRoutes({service:{listPublications} as never,authenticate:vi.fn().mockResolvedValue(principal),optionalAuthenticate:vi.fn(),readJsonBody:vi.fn(),send});
    const handled=await route({req:{method:"GET",headers:{}} as never,res:{} as never,url:new URL("https://api.example.test/api/content/publications/mine?cursor=current-page&limit=12")});
    expect(handled).toBe(true);
    expect(listPublications).toHaveBeenCalledWith(principal,{cursor:"current-page",limit:"12"});
    expect(send).toHaveBeenCalledWith(expect.anything(),200,{items:[],next_cursor:"next-page"});

    const repositoryList=vi.fn(),service=createContentCommunityService({ensurePrincipal:vi.fn(),listPublications:repositoryList} as never);
    await expect(service.listPublications(principal,{cursor:null,limit:"0"})).rejects.toMatchObject({code:"CONTENT_PAGE_LIMIT_INVALID",statusCode:400});
    await expect(service.listPublications(principal,{cursor:null,limit:"51"})).rejects.toMatchObject({code:"CONTENT_PAGE_LIMIT_INVALID",statusCode:400});
    expect(repositoryList).not.toHaveBeenCalled();
  });

  it("returns the validated idempotency key and replay state as response headers",async()=>{
    const key="90000000-0000-4000-8000-000000000002";
    const setReaction=vi.fn().mockResolvedValue({status:200,item:{kind:"like",active:true},replayed:true});
    const send=vi.fn();
    const setHeader=vi.fn();
    const route=createContentCommunityRoutes({
      service:{setReaction} as never,
      authenticate:vi.fn().mockResolvedValue(principal),
      optionalAuthenticate:vi.fn(),
      readJsonBody:vi.fn().mockResolvedValue({active:true,idempotency_key:key}),
      send,
    });
    const handled=await route({
      req:{method:"PUT",headers:{"idempotency-key":key}} as never,
      res:{setHeader} as never,
      url:new URL("https://api.example.test/api/content/creations/90000000-0000-4000-8000-000000000003/reactions/like"),
    });
    expect(handled).toBe(true);
    expect(setReaction).toHaveBeenCalledWith(principal,"90000000-0000-4000-8000-000000000003","like",{active:true,idempotency_key:key},key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","true");
    expect(send).toHaveBeenCalledWith(expect.anything(),200,{kind:"like",active:true});
  });

  it("returns idempotency receipts for draft creation and publication writes",async()=>{
    const key="90000000-0000-4000-8000-000000000006";
    const item={id:"90000000-0000-4000-8000-000000000007",publication_status:"draft"};
    const saveCreation=vi.fn().mockResolvedValue({status:201,item,replayed:false});
    const send=vi.fn(),setHeader=vi.fn(),body={title:"真实草稿",payload:{story:"服务端草稿"},idempotency_key:key};
    const route=createContentCommunityRoutes({service:{saveCreation} as never,authenticate:vi.fn().mockResolvedValue(principal),optionalAuthenticate:vi.fn(),readJsonBody:vi.fn().mockResolvedValue(body),send});
    const handled=await route({req:{method:"POST",headers:{"idempotency-key":key}} as never,res:{setHeader} as never,url:new URL("https://api.example.test/api/creations")});
    expect(handled).toBe(true);
    expect(saveCreation).toHaveBeenCalledWith(principal,body,key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");
    expect(send).toHaveBeenCalledWith(expect.anything(),201,item);
  });

  it("fails before writing when the request header and body keys differ",async()=>{
    const repositorySetReaction=vi.fn();
    const service=createContentCommunityService({
      ensurePrincipal:vi.fn(),dispatchOutbox:vi.fn(),setReaction:repositorySetReaction,
    } as never);
    await expect(service.setReaction(
      principal,"90000000-0000-4000-8000-000000000003","like",
      {active:true,idempotency_key:"90000000-0000-4000-8000-000000000004"},
      "90000000-0000-4000-8000-000000000005",
    )).rejects.toMatchObject({code:"CONTENT_IDEMPOTENCY_KEY_MISMATCH",statusCode:400});
    expect(repositorySetReaction).not.toHaveBeenCalled();
  });

  it("fails draft creation before writing when request keys differ",async()=>{
    const saveCreation=vi.fn();
    const service=createContentCommunityService({ensurePrincipal:vi.fn(),saveCreation} as never);
    await expect(service.saveCreation(principal,{title:"草稿",payload:{story:"内容"},idempotency_key:"90000000-0000-4000-8000-000000000008"},"90000000-0000-4000-8000-000000000009")).rejects.toMatchObject({code:"CONTENT_IDEMPOTENCY_KEY_MISMATCH",statusCode:400});
    expect(saveCreation).not.toHaveBeenCalled();
  });

  it("keeps publication creation callable without an object this binding",async()=>{
    const publish=vi.fn().mockResolvedValue({status:201,item:{id:"90000000-0000-4000-8000-000000000010"},replayed:false});
    const service=createContentCommunityService({ensurePrincipal:vi.fn(),getOwnedCreation:vi.fn().mockResolvedValue({}),publish} as never);
    const {createPublication}=service;
    const key="90000000-0000-4000-8000-000000000011";
    await createPublication(principal,{creation_id:"90000000-0000-4000-8000-000000000010",expected_version:0,content_kind:"product",title:"真实作品",body:"真实作品说明",idempotency_key:key},key);
    expect(publish).toHaveBeenCalledOnce();
  });
});
