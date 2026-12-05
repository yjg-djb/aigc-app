import { describe,expect,it,vi } from "vitest";

import { createContentCommunityRoutes } from "../../server/api/routes/content-community-routes.ts";
import { decodeOwnedCollectionCursor,encodeCursor,encodeOwnedCollectionCursor,encodeOwnedPublicationCursor,encodePublicContentCommentCursor,encodePublicContentFeedCursor,normalizeOwnedCollectionQuery,normalizePublicContentCommentQuery,normalizePublicContentFeedQuery,parseCursor,parseOwnedPublicationCursor } from "../../server/context/content-community.ts";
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
    const privateCursor=encodeOwnedCollectionCursor("creation",at,id,principal.accountId);
    expect(decodeOwnedCollectionCursor("creation",privateCursor,principal.accountId)).toEqual({at,id});
    expect(()=>decodeOwnedCollectionCursor("creation",privateCursor,"90000000-0000-4000-8000-000000000099")).toThrowError(expect.objectContaining({code:"CONTENT_CREATION_CURSOR_INVALID"}));
    expect(()=>decodeOwnedCollectionCursor("favorite",privateCursor,principal.accountId)).toThrowError(expect.objectContaining({code:"CONTENT_FAVORITE_CURSOR_INVALID"}));
    const savedCursor=encodeOwnedCollectionCursor("saved_creation",at,id,principal.accountId);
    expect(decodeOwnedCollectionCursor("saved_creation",savedCursor,principal.accountId)).toEqual({at,id});
    expect(()=>decodeOwnedCollectionCursor("saved_creation",savedCursor,"90000000-0000-4000-8000-000000000099")).toThrowError(expect.objectContaining({code:"CONTENT_SAVED_CREATION_CURSOR_INVALID"}));
    expect(()=>decodeOwnedCollectionCursor("saved_creation",privateCursor,principal.accountId)).toThrowError(expect.objectContaining({code:"CONTENT_SAVED_CREATION_CURSOR_INVALID"}));
  });

  it("forwards private collection pages and rejects loose page limits",async()=>{
    const listCreations=vi.fn().mockResolvedValue({items:[],next_cursor:null,has_more:false}),listFavorites=vi.fn().mockResolvedValue({items:[],next_cursor:null,has_more:false}),listSavedCreations=vi.fn().mockResolvedValue({items:[],next_cursor:null,has_more:false}),send=vi.fn(),authenticate=vi.fn().mockResolvedValue(principal);
    const route=createContentCommunityRoutes({service:{listCreations,listFavorites,listSavedCreations} as never,authenticate,optionalAuthenticate:vi.fn(),readJsonBody:vi.fn(),send});
    expect(await route({req:{method:"GET",headers:{}} as never,res:{} as never,url:new URL("https://api.example.test/api/creations?cursor=draft-page&limit=11")})).toBe(true);
    expect(listCreations).toHaveBeenCalledWith(principal,{cursor:"draft-page",limit:"11"});
    expect(await route({req:{method:"GET",headers:{}} as never,res:{} as never,url:new URL("https://api.example.test/api/favorites?cursor=favorite-page&limit=13")})).toBe(true);
    expect(listFavorites).toHaveBeenCalledWith(principal,{cursor:"favorite-page",limit:"13"});
    expect(await route({req:{method:"GET",headers:{}} as never,res:{} as never,url:new URL("https://api.example.test/api/content/saves?cursor=saved-page&limit=15")})).toBe(true);
    expect(listSavedCreations).toHaveBeenCalledWith(principal,{cursor:"saved-page",limit:"15"});
    expect(()=>normalizeOwnedCollectionQuery("creation",{cursor:null,limit:"0"},principal.accountId)).toThrow(expect.objectContaining({code:"CONTENT_CREATION_PAGE_LIMIT_INVALID"}));
    expect(()=>normalizeOwnedCollectionQuery("favorite",{cursor:null,limit:"51"},principal.accountId)).toThrow(expect.objectContaining({code:"CONTENT_FAVORITE_PAGE_LIMIT_INVALID"}));
    expect(()=>normalizeOwnedCollectionQuery("saved_creation",{cursor:null,limit:"51"},principal.accountId)).toThrow(expect.objectContaining({code:"CONTENT_SAVED_CREATION_PAGE_LIMIT_INVALID"}));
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

  it("binds public feed and comment cursors to the optional-auth query scope and rejects loose limits",async()=>{
    const other={...principal,accountId:"90000000-0000-4000-8000-000000000099"};
    const creationId="90000000-0000-4000-8000-000000000021",commentId="90000000-0000-4000-8000-000000000022";
    const at="2026-09-05 08:50:20.123456+00";
    const feedCursor=encodePublicContentFeedCursor(at,creationId,principal.accountId,"recommend");
    expect(normalizePublicContentFeedQuery({cursor:feedCursor,limit:"20",feed:"recommend"},principal.accountId)).toEqual({cursor:{at,id:creationId},limit:20,feed:"recommend"});
    expect(()=>normalizePublicContentFeedQuery({cursor:feedCursor,limit:"20",feed:"following"},principal.accountId)).toThrow(expect.objectContaining({code:"CONTENT_FEED_CURSOR_INVALID"}));
    expect(()=>normalizePublicContentFeedQuery({cursor:feedCursor,limit:"20",feed:"recommend"},other.accountId)).toThrow(expect.objectContaining({code:"CONTENT_FEED_CURSOR_INVALID"}));
    expect(()=>normalizePublicContentFeedQuery({cursor:null,limit:"0",feed:"recommend"},null)).toThrow(expect.objectContaining({code:"CONTENT_FEED_PAGE_LIMIT_INVALID"}));
    expect(()=>normalizePublicContentFeedQuery({cursor:null,limit:"2.5",feed:"recommend"},null)).toThrow(expect.objectContaining({code:"CONTENT_FEED_PAGE_LIMIT_INVALID"}));
    expect(()=>normalizePublicContentFeedQuery({cursor:null,limit:"20",feed:"latest"},null)).toThrow(expect.objectContaining({code:"CONTENT_FEED_FILTER_INVALID"}));

    const commentCursor=encodePublicContentCommentCursor(at,commentId,principal.accountId,creationId);
    expect(normalizePublicContentCommentQuery({cursor:commentCursor,limit:"30"},principal.accountId,creationId)).toEqual({cursor:{at,id:commentId},limit:30});
    expect(()=>normalizePublicContentCommentQuery({cursor:commentCursor,limit:"30"},null,creationId)).toThrow(expect.objectContaining({code:"CONTENT_COMMENT_CURSOR_INVALID"}));
    expect(()=>normalizePublicContentCommentQuery({cursor:commentCursor,limit:"30"},principal.accountId,"90000000-0000-4000-8000-000000000023")).toThrow(expect.objectContaining({code:"CONTENT_COMMENT_CURSOR_INVALID"}));
    expect(()=>normalizePublicContentCommentQuery({cursor:null,limit:"31"},principal.accountId,creationId)).toThrow(expect.objectContaining({code:"CONTENT_COMMENT_PAGE_LIMIT_INVALID"}));
  });

  it("reissues repository keysets as scoped public cursors before returning a page",async()=>{
    const creationId="90000000-0000-4000-8000-000000000031",commentId="90000000-0000-4000-8000-000000000032",at="2026-09-05 08:50:20.654321+00";
    const listFeed=vi.fn().mockResolvedValue({items:[{id:creationId}],nextCursor:encodeCursor(at,creationId)});
    const listComments=vi.fn().mockResolvedValue({items:[{id:commentId}],nextCursor:encodeCursor(at,commentId)});
    const service=createContentCommunityService({ensurePrincipal:vi.fn(),listFeed,listComments} as never);
    const feedPage=await service.listFeed(principal,{cursor:null,limit:"20",feed:"recommend"});
    expect(normalizePublicContentFeedQuery({cursor:feedPage.next_cursor,limit:"20",feed:"recommend"},principal.accountId).cursor).toEqual({at,id:creationId});
    await expect(service.listFeed(null,{cursor:feedPage.next_cursor,limit:"20",feed:"recommend"})).rejects.toMatchObject({code:"CONTENT_FEED_CURSOR_INVALID"});
    const commentPage=await service.listComments(principal,creationId,{cursor:null,limit:"20"});
    expect(normalizePublicContentCommentQuery({cursor:commentPage.next_cursor,limit:"20"},principal.accountId,creationId).cursor).toEqual({at,id:commentId});
    await expect(service.listComments(principal,"90000000-0000-4000-8000-000000000033",{cursor:commentPage.next_cursor,limit:"20"})).rejects.toMatchObject({code:"CONTENT_COMMENT_CURSOR_INVALID"});
  });

  it("returns idempotency receipts for favorite set-state and serves exact authority",async()=>{
    const key="90000000-0000-4000-8000-000000000012",productId="90000000-0000-4000-8000-000000000013",item={product_id:productId,active:true,created_at:"2026-09-02T00:00:00.000Z"},addFavorite=vi.fn().mockResolvedValue({status:201,item,replayed:false}),getFavorite=vi.fn().mockResolvedValue(item),send=vi.fn(),setHeader=vi.fn(),body={product_id:productId,idempotency_key:key};
    const route=createContentCommunityRoutes({service:{addFavorite,getFavorite} as never,authenticate:vi.fn().mockResolvedValue(principal),optionalAuthenticate:vi.fn(),readJsonBody:vi.fn().mockResolvedValue(body),send});
    expect(await route({req:{method:"POST",headers:{"idempotency-key":key}} as never,res:{setHeader} as never,url:new URL("https://api.example.test/api/favorites")})).toBe(true);
    expect(addFavorite).toHaveBeenCalledWith(principal,body,key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);
    expect(await route({req:{method:"GET",headers:{}} as never,res:{} as never,url:new URL(`https://api.example.test/api/favorites/${productId}`)})).toBe(true);
    expect(getFavorite).toHaveBeenCalledWith(principal,productId);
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
    const publishRequest=vi.fn().mockResolvedValue({status:200,item:{id:"90000000-0000-4000-8000-000000000010"},replayed:false});
    const service=createContentCommunityService({ensurePrincipal:vi.fn(),publishRequest} as never);
    const {createPublication}=service;
    const key="90000000-0000-4000-8000-000000000011";
    await createPublication(principal,{creation_id:"90000000-0000-4000-8000-000000000010",expected_version:0,content_kind:"product",title:"真实作品",body:"真实作品说明",idempotency_key:key},key);
    expect(publishRequest).toHaveBeenCalledExactlyOnceWith(principal.accountId,
      "90000000-0000-4000-8000-000000000010",
      {fields:{expected_version:0,content_kind:"product",title:"真实作品",body:"真实作品说明"}},key);
  });
});
