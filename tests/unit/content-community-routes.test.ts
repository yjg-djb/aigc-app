// @vitest-environment node
import { describe,expect,it,vi } from "vitest";

import { createContentCommunityRoutes } from "../../server/api/routes/content-community-routes.ts";
import { decodeOwnedCollectionCursor,encodeCursor,encodeOwnedCollectionCursor,encodeOwnedPublicationCursor,encodePublicContentCommentCursor,encodePublicContentFeedCursor,normalizeOwnedCollectionQuery,normalizePublicContentCommentQuery,normalizePublicContentFeedQuery,parseCursor,parseOwnedPublicationCursor } from "../../server/context/content-community.ts";
import { createContentCommunityService } from "../../server/orchestration/content-community-service.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import type { Database, QueryExecutor } from "../../server/core/database.ts";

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

  it("updates a private draft via PATCH /api/creations/:id while keeping visibility private and status draft (#01)", async () => {
    const creationId = "90000000-0000-4000-8000-000000000041";
    const key = "90000000-0000-4000-8000-000000000042";
    let stored = {
      id: creationId,
      user_id: principal.accountId,
      product_id: null,
      title: "旧草稿",
      public_title: "旧草稿",
      public_body: "旧说明",
      payload: { title: "旧草稿", story: "旧说明" },
      status: "draft",
      content_kind: "design",
      publication_status: "draft",
      publication_version: 0,
      visibility: "private",
      published_at: null,
      related_product_ids: [],
      created_at: "2026-12-05T00:00:00Z",
      updated_at: "2026-12-05T00:00:00Z",
    };
    const events = new Map<string, Record<string, unknown>>();
    const tx: QueryExecutor = {
      query: vi.fn(async (sql: string, params: readonly unknown[] = []) => {
        if (sql.includes("from public.profiles")) return { rows: [{ account_status: "active" }], rowCount: 1 };
        if (sql.includes("from public.content_publication_events where source_event_key")) {
          const found = events.get(String(params[0]));
          return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
        }
        if (sql.includes("from public.creation_projects where id=$1::uuid and user_id=$2::uuid for update")) {
          return { rows: [{ ...stored }], rowCount: 1 };
        }
        if (sql.includes("update creation_projects")) {
          expect(sql).toContain("publication_status='draft'");
          expect(sql).toContain("visibility='private'");
          expect(sql).toContain("published_at=null");
          stored = {
            ...stored,
            title: String(params[2]),
            public_title: String(params[2]),
            public_body: String(params[3]),
            publication_version: Number(params[5]),
            publication_status: "draft",
            visibility: "private",
            published_at: null,
            updated_at: String(params[6]),
          };
          return { rows: [{ ...stored }], rowCount: 1 };
        }
        if (sql.includes("insert into content_publication_events")) {
          events.set(String(params[4]), {
            actor_id: params[1],
            creation_id: params[0],
            action: "draft_update",
            request_fingerprint: params[5],
            metadata: JSON.parse(String(params[6])),
          });
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }) as QueryExecutor["query"],
    };
    const database: Database = { query: tx.query, run: async work => work(tx), close: async () => undefined };
    const repo = createPostgresContentRepository(database);
    const service = createContentCommunityService({ ...repo, ensurePrincipal: vi.fn() });
    const send = vi.fn(), setHeader = vi.fn();
    const route = createContentCommunityRoutes({
      service: service as never,
      authenticate: vi.fn().mockResolvedValue(principal),
      optionalAuthenticate: vi.fn(),
      readJsonBody: vi.fn().mockResolvedValue({ expected_version: 0, title: "新私密标题", body: "仍保持私密", idempotency_key: key }),
      send,
    });

    expect(await route({
      req: { method: "PATCH", headers: { "idempotency-key": key } } as never,
      res: { setHeader } as never,
      url: new URL(`https://api.example.test/api/creations/${creationId}`),
    })).toBe(true);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key", key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed", "false");
    expect(send).toHaveBeenCalledWith(expect.anything(), 200, expect.objectContaining({
      id: creationId,
      publication_status: "draft",
      visibility: "private",
      publication_version: 1,
      published_at: null,
    }));

    // Same key replays idempotently without re-updating
    const replay = await service.updateCreation(principal, creationId, { expected_version: 0, title: "新私密标题", body: "仍保持私密", idempotency_key: key }, key);
    expect(replay.replayed).toBe(true);
    expect(replay.item).toMatchObject({ publication_status: "draft", visibility: "private", publication_version: 1 });

    // Published work cannot be silently edited through PATCH /api/creations/:id
    stored = { ...stored, publication_status: "published", visibility: "public" };
    await expect(service.updateCreation(
      principal,
      creationId,
      { expected_version: 1, title: "误改公开", body: "不应允许", idempotency_key: "90000000-0000-4000-8000-000000000043" },
      "90000000-0000-4000-8000-000000000043",
    )).rejects.toMatchObject({ code: "CONTENT_DRAFT_UPDATE_STATE_CONFLICT", statusCode: 409 });
  });

  it("reads other authors' saved works via SECURITY DEFINER function and fails closed when restricted role lacks it (#03)", async () => {
    const otherAuthorId = "90000000-0000-4000-8000-000000000088";
    const creationId = "90000000-0000-4000-8000-000000000089";
    let fnInstalled = true;
    const queries: string[] = [];
    const tx: QueryExecutor = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes("to_regprocedure('public.read_viewer_saved_public_creations")) {
          return { rows: [{ present: fnInstalled }], rowCount: 1 };
        }
        if (sql.includes("from public.read_viewer_saved_public_creations")) {
          return {
            rows: [{
              id: creationId,
              user_id: otherAuthorId,
              content_kind: "scene",
              title: "他人公开作品",
              public_title: "他人公开作品",
              public_body: "收藏可见",
              cover_asset_ref: null,
              video_asset_ref: null,
              related_product_ids: [],
              publication_version: 2,
              published_at: "2026-12-05T08:00:00.000Z",
              like_count: 10,
              comment_count: 2,
              share_count: 1,
              save_count: "7",
              saved_at: "2026-12-05T09:00:00.123456Z",
              cursor_at: "2026-12-05T09:00:00.123456Z",
              author_name: "创作者B",
              author_avatar_url: null,
              author_store_id: null,
              viewer_liked: false,
              viewer_saved: true,
              viewer_following: false,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes("from pg_roles")) {
          return { rows: [{ restricted: true }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }) as QueryExecutor["query"],
    };
    const database: Database = { query: tx.query, run: async work => work(tx), close: async () => undefined };
    const repo = createPostgresContentRepository(database);

    const page = await repo.listSavedCreations(principal.accountId, null, 10);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ id: creationId, save_count: 7, viewer_saved: true, author: { id: otherAuthorId, name: "创作者B" } });
    expect(queries.some(q => q.includes("public.read_viewer_saved_public_creations"))).toBe(true);

    // Without installed reader under non-owner NOBYPASSRLS role, fail closed with 503
    fnInstalled = false;
    await expect(repo.listSavedCreations(principal.accountId, null, 10)).rejects.toMatchObject({
      code: "CONTENT_SAVED_READER_SCHEMA_REQUIRED",
      statusCode: 503,
    });
  });

  it("supports persistent author block / content hide routes, self-block rejection, fail-closed schema check, and feed SQL filtering (#23, #29)", async () => {
    const authorId = "90000000-0000-4000-8000-000000000077";
    const creationId = "90000000-0000-4000-8000-000000000078";
    const key1 = "90000000-0000-4000-8000-000000000079";
    let schemaPresent = false;
    const queries: string[] = [];
    const tx: QueryExecutor = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes("to_regclass('public.content_blocked_authors')")) {
          return { rows: [{ blocked: schemaPresent ? "content_blocked_authors" : null, hidden: schemaPresent ? "content_hidden_creations" : null }], rowCount: 1 };
        }
        if (sql.includes("from public.content_blocked_authors where user_id")) {
          return { rows: [{ author_id: authorId }], rowCount: 1 };
        }
        if (sql.includes("from public.content_hidden_creations where user_id")) {
          return { rows: [{ creation_id: creationId }], rowCount: 1 };
        }
        if (sql.includes("select id from profiles")) {
          return { rows: [{ id: authorId }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }) as QueryExecutor["query"],
    };
    const database: Database = { query: tx.query, run: async work => work(tx), close: async () => undefined };
    const repo = createPostgresContentRepository(database);
    const recordShare = vi.fn().mockResolvedValue({ recorded: true, channel: "recommend" });
    const service = createContentCommunityService({ ...repo, ensurePrincipal: vi.fn(), recordShare });

    // #23: recommend channel accepted on recordShare
    await expect(service.recordShare(principal, creationId, { channel: "recommend", idempotency_key: key1 }))
      .resolves.toEqual({ recorded: true, channel: "recommend" });

    // #29: missing side-schema fails closed with 503
    await expect(service.listViewerBlocks(principal)).rejects.toMatchObject({ code: "CONTENT_VIEWER_BLOCKS_SCHEMA_REQUIRED", statusCode: 503 });
    await expect(service.setAuthorBlocked(principal, authorId, { active: true, idempotency_key: key1 }, key1)).rejects.toMatchObject({ code: "CONTENT_VIEWER_BLOCKS_SCHEMA_REQUIRED", statusCode: 503 });

    // Once installed: self-block rejected, valid block + unfollow persists, listViewerBlocks returns both arrays, and listFeed filters SQL
    schemaPresent = true;
    await expect(service.setAuthorBlocked(principal, principal.accountId, { active: true, idempotency_key: key1 }, key1))
      .rejects.toMatchObject({ code: "CONTENT_BLOCK_SELF_INVALID", statusCode: 400 });

    const blockResult = await service.setAuthorBlocked(principal, authorId, { active: true, idempotency_key: key1 }, key1);
    expect(blockResult).toMatchObject({ status: 200, replayed: false, item: { author_id: authorId, active: true } });
    expect(queries.some(q => q.includes("insert into public.content_blocked_authors"))).toBe(true);
    expect(queries.some(q => q.includes("delete from content_follows"))).toBe(true);

    const blocks = await service.listViewerBlocks(principal);
    expect(blocks).toEqual({ blocked_author_ids: [authorId], hidden_creation_ids: [creationId] });

    await repo.listFeed(principal.accountId, null, 10, false);
    const feedSql = queries.find(q => q.includes("with feed_page as"));
    expect(feedSql).toContain("public.content_blocked_authors");
    expect(feedSql).toContain("public.content_hidden_creations");
  });
});
