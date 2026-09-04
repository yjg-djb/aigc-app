import { beforeEach,describe,expect,it,vi } from "vitest";

const {ApiRequestError,apiRequest,apiRequestWithMetadata}=vi.hoisted(()=>({
  ApiRequestError:class extends Error{readonly status:number;readonly code:string|null;readonly traceId:string|null;constructor(message:string,status:number,code:string|null,traceId:string|null){super(message);this.status=status;this.code=code;this.traceId=traceId;}},
  apiRequest:vi.fn(),apiRequestWithMetadata:vi.fn(),
}));
vi.mock("../../src/app/services/httpClient",()=>({ApiRequestError,apiRequest,apiRequestWithMetadata}));

import { createContentComment,getPublicContent,listPublicContentComments,listPublicContentFeed,recordContentShare,setContentFollow,setContentReaction,submitContentReport } from "../../src/app/features/content/api";
import { assertPublicContentDetail,mergePublicContentCommentPage,mergePublicContentFeedPage } from "../../src/app/features/content/publicContentPresentation";
import type { ContentComment,ContentFeedItem } from "../../src/app/features/content/types";

const creationId="91000000-0000-4000-8000-000000000001",secondCreationId="91000000-0000-4000-8000-000000000002";
const authorId="91000000-0000-4000-8000-000000000010",commentId="91000000-0000-4000-8000-000000000020";
function feedItem(id=creationId):ContentFeedItem{return{id,kind:"scene",title:"真实场景",body:"公开作品说明",cover_url:"https://cdn.example.test/cover.webp",author:{id:authorId,name:"IDO 用户"},related_product_ids:[],publication_version:1,published_at:"2026-09-05T00:00:00.123456Z",like_count:1,comment_count:1,share_count:0,viewer_liked:false,viewer_saved:false,viewer_following:false};}
function comment(id=commentId):ContentComment{return{id,creation_id:creationId,parent_id:null,author:{id:authorId,name:"评论用户"},body:"真实评论",moderation_status:"active",presentation_state:"active",viewer_can_delete:false,created_at:"2026-09-05T00:00:00.654321Z"};}
function metadata(data:unknown,requestId="content-request",status=200){return{data,status,requestId,idempotencyKey:null,idempotencyReplayed:null};}

describe("web public content presentation reads",()=>{
  beforeEach(()=>{apiRequest.mockReset();apiRequestWithMetadata.mockReset();});

  it("encodes bounded optional-auth feed, detail, and comment reads with distinct evidence",async()=>{
    apiRequestWithMetadata.mockResolvedValueOnce(metadata({items:[],next_cursor:null},"feed-request"))
      .mockResolvedValueOnce(metadata(feedItem(),"detail-request"))
      .mockResolvedValueOnce(metadata({items:[],next_cursor:null},"comment-request"));
    await expect(listPublicContentFeed("feed+/cursor=",50,"following")).resolves.toMatchObject({evidence:{auth:"optional",scope:"public-content-feed",requestId:"feed-request"}});
    await expect(getPublicContent(creationId)).resolves.toMatchObject({evidence:{auth:"optional",scope:"public-content-detail",requestId:"detail-request"}});
    await expect(listPublicContentComments(creationId,"comment+/cursor=",30)).resolves.toMatchObject({evidence:{auth:"optional",scope:"public-content-comments",requestId:"comment-request"}});
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,"/api/content/feed?limit=50&feed=following&cursor=feed%2B%2Fcursor%3D");
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,`/api/content/creations/${creationId}`);
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(3,`/api/content/creations/${creationId}/comments?limit=30&cursor=comment%2B%2Fcursor%3D`);
  });

  it("rejects non-200 or missing Request ID presentation metadata",async()=>{
    apiRequestWithMetadata.mockResolvedValueOnce(metadata({items:[],next_cursor:null},"feed-partial",206))
      .mockResolvedValueOnce(metadata(feedItem()," ",200))
      .mockResolvedValueOnce(metadata({items:[],next_cursor:null},"comments-empty",204));
    await expect(listPublicContentFeed()).rejects.toMatchObject({code:"PUBLIC_CONTENT_FEED_PRESENTATION_METADATA_INVALID",status:206,traceId:"feed-partial"});
    await expect(getPublicContent(creationId)).rejects.toMatchObject({code:"PUBLIC_CONTENT_DETAIL_PRESENTATION_METADATA_INVALID",status:200,traceId:null});
    await expect(listPublicContentComments(creationId)).rejects.toMatchObject({code:"PUBLIC_CONTENT_COMMENT_PRESENTATION_METADATA_INVALID",status:204,traceId:"comments-empty"});
  });

  it("rejects invalid targets and loose page sizes before transport",async()=>{
    await expect(listPublicContentFeed(null,0)).rejects.toMatchObject({code:"PUBLIC_CONTENT_FEED_PAGE_SIZE_INVALID",status:0});
    await expect(listPublicContentComments(creationId,null,31)).rejects.toMatchObject({code:"PUBLIC_CONTENT_COMMENT_PAGE_SIZE_INVALID",status:0});
    await expect(getPublicContent("not-a-content-id")).rejects.toMatchObject({code:"PUBLIC_CONTENT_TARGET_INVALID",status:0});
    expect(apiRequestWithMetadata).not.toHaveBeenCalled();
  });

  it("rejects overlapping or non-advancing feed and comment continuations",()=>{
    expect(()=>mergePublicContentFeedPage([feedItem()],"feed-cursor",{items:[feedItem()],next_cursor:null},20,"feed-request-2",100)).toThrow(expect.objectContaining({code:"PUBLIC_CONTENT_FEED_CONTINUATION_INVALID",traceId:"feed-request-2"}));
    expect(()=>mergePublicContentFeedPage([feedItem()],"feed-cursor",{items:[feedItem(secondCreationId)],next_cursor:"feed-cursor"},1,"feed-request-3",100)).toThrow(expect.objectContaining({code:"PUBLIC_CONTENT_FEED_CONTINUATION_INVALID",traceId:"feed-request-3"}));
    expect(()=>mergePublicContentCommentPage([comment()],creationId,"comment-cursor",{items:[comment()],next_cursor:null},20,"comment-request-2",100)).toThrow(expect.objectContaining({code:"PUBLIC_CONTENT_COMMENT_CONTINUATION_INVALID",traceId:"comment-request-2"}));
  });

  it("binds detail and every comment item to the requested creation",()=>{
    expect(()=>assertPublicContentDetail(feedItem(secondCreationId),creationId,"detail-request-2")).toThrow(expect.objectContaining({code:"PUBLIC_CONTENT_DETAIL_TARGET_MISMATCH",traceId:"detail-request-2"}));
    expect(()=>mergePublicContentCommentPage([],secondCreationId,"comment-cursor",{items:[comment()],next_cursor:null},20,"comment-request-3",100)).toThrow(expect.objectContaining({code:"PUBLIC_CONTENT_COMMENT_PAGE_PROTOCOL_INVALID",traceId:"comment-request-3"}));
  });

  it("accepts a comment only after an exact 201 receipt and matching authority rereads",async()=>{
    const key="93000000-0000-4000-8000-000000000001",value=comment();
    apiRequestWithMetadata.mockResolvedValueOnce({...metadata(value,"write-request",201),idempotencyKey:key,idempotencyReplayed:false})
      .mockResolvedValueOnce(metadata({items:[value],next_cursor:null},"comments-authority"))
      .mockResolvedValueOnce(metadata(feedItem(),"content-authority"));
    await expect(createContentComment(creationId,value.body,null,key)).resolves.toMatchObject({
      comment:value,content:{id:creationId},receipt:{idempotencyKey:key,replayed:false,requestId:"write-request"},
      authorityEvidence:[{scope:"public-content-comments",requestId:"comments-authority"},{scope:"public-content-detail",requestId:"content-authority"}],
    });
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,`/api/content/creations/${creationId}/comments`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({body:value.body,parent_id:null,idempotency_key:key})});
  });

  it("keeps an unverified or authority-mismatched comment result explicitly unconfirmed",async()=>{
    const key="93000000-0000-4000-8000-000000000001",value=comment();
    apiRequestWithMetadata.mockResolvedValueOnce({...metadata(value,"write-request",200),idempotencyKey:key,idempotencyReplayed:false});
    await expect(createContentComment(creationId,value.body,null,key)).rejects.toMatchObject({code:"CONTENT_COMMENT_MUTATION_RECEIPT_INVALID",status:200,traceId:"write-request"});
    apiRequestWithMetadata.mockResolvedValueOnce({...metadata(value,"write-request-2",201),idempotencyKey:key,idempotencyReplayed:true})
      .mockResolvedValueOnce(metadata({items:[],next_cursor:null},"comments-authority-2"))
      .mockResolvedValueOnce(metadata(feedItem(),"content-authority-2"));
    await expect(createContentComment(creationId,value.body,null,key)).rejects.toMatchObject({code:"CONTENT_COMMENT_MUTATION_AUTHORITY_MISMATCH",traceId:"comments-authority-2"});
  });

  it("accepts follow and reaction writes only after exact receipts and detail authority",async()=>{
    const followKey="94000000-0000-4000-8000-000000000001",reactionKey="94000000-0000-4000-8000-000000000002";
    apiRequestWithMetadata.mockResolvedValueOnce({...metadata({active:true},"follow-write"),idempotencyKey:followKey,idempotencyReplayed:false})
      .mockResolvedValueOnce(metadata({...feedItem(),viewer_following:true},"follow-authority"))
      .mockResolvedValueOnce({...metadata({kind:"save",active:true},"save-write"),idempotencyKey:reactionKey,idempotencyReplayed:true})
      .mockResolvedValueOnce(metadata({...feedItem(),viewer_saved:true},"save-authority"));
    await expect(setContentFollow(authorId,creationId,true,followKey)).resolves.toMatchObject({content:{viewer_following:true},receipt:{idempotencyKey:followKey,replayed:false,requestId:"follow-write"},authorityEvidence:[{requestId:"follow-authority"}]});
    await expect(setContentReaction(creationId,"save",true,reactionKey)).resolves.toMatchObject({content:{viewer_saved:true},receipt:{idempotencyKey:reactionKey,replayed:true,requestId:"save-write"},authorityEvidence:[{requestId:"save-authority"}]});
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,`/api/content/creators/${authorId}/follow`,{method:"PUT",headers:{"Idempotency-Key":followKey},body:JSON.stringify({active:true,idempotency_key:followKey})});
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(3,`/api/content/creations/${creationId}/reactions/save`,{method:"PUT",headers:{"Idempotency-Key":reactionKey},body:JSON.stringify({active:true,idempotency_key:reactionKey})});
  });

  it("keeps malformed receipts and mismatched interaction authority unconfirmed",async()=>{
    const key="94000000-0000-4000-8000-000000000003";
    apiRequestWithMetadata.mockResolvedValueOnce({...metadata({kind:"like",active:true},"bad-receipt"),idempotencyKey:key,idempotencyReplayed:null});
    await expect(setContentReaction(creationId,"like",true,key)).rejects.toMatchObject({code:"CONTENT_INTERACTION_MUTATION_RECEIPT_INVALID",traceId:"bad-receipt"});
    apiRequestWithMetadata.mockResolvedValueOnce({...metadata({active:true},"follow-write-mismatch"),idempotencyKey:key,idempotencyReplayed:false})
      .mockResolvedValueOnce(metadata({...feedItem(),viewer_following:false},"follow-authority-mismatch"));
    await expect(setContentFollow(authorId,creationId,true,key)).rejects.toMatchObject({code:"CONTENT_INTERACTION_MUTATION_AUTHORITY_MISMATCH",traceId:"follow-authority-mismatch"});
    await expect(setContentReaction(creationId,"like",true,"not-a-key")).rejects.toMatchObject({code:"CONTENT_INTERACTION_INTENT_INVALID",status:0});
  });

  it("fails closed before transport for deferred consumer sharing and reporting",async()=>{
    await expect(recordContentShare(creationId,"link")).rejects.toMatchObject({code:"CONTENT_SHARE_DISABLED",status:0,traceId:null});
    await expect(submitContentReport({resource_type:"creation",resource_id:creationId,category:"spam",details:"不得发送"})).rejects.toMatchObject({code:"CONTENT_REPORT_DISABLED",status:0,traceId:null});
    expect(apiRequest).not.toHaveBeenCalled();expect(apiRequestWithMetadata).not.toHaveBeenCalled();
  });
});
