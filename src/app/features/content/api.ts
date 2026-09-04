import { ApiRequestError,apiRequest,apiRequestWithMetadata } from "../../services/httpClient";
import { PublicReadProtocolError,requirePublicPageLimit,requirePublicRead,type PublicReadEvidence } from "../public-read/presentation";
import { assertPublicContentCommentPage,assertPublicContentDetail } from "./publicContentPresentation";
import type { ContentCasePage,ContentCaseQueue,ContentCaseResourceFilter,ContentComment,ContentCommentPage,ContentFeedItem,ContentFeedPage,ContentModerationAction,ContentModerationEvent,ContentModerationEventPage,ContentPublicationAppeal,ContentPublicationInput,ContentReactionKind,ContentReportCategory,ContentReportReceipt,ContentResourceType,ContentShareChannel,PrivateContentPublication } from "./types";

export type PublicContentFeedPresentationRead={readonly value:ContentFeedPage;readonly evidence:PublicReadEvidence<"optional","public-content-feed">;};
export type PublicContentDetailPresentationRead={readonly value:ContentFeedItem;readonly evidence:PublicReadEvidence<"optional","public-content-detail">;};
export type PublicContentCommentPresentationRead={readonly value:ContentCommentPage;readonly evidence:PublicReadEvidence<"optional","public-content-comments">;};
const CONTENT_UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function publicContentId(value:string,label:string):string{const id=value.trim().toLowerCase();if(!CONTENT_UUID.test(id))throw new ApiRequestError(`${label}标识无效`,0,"PUBLIC_CONTENT_TARGET_INVALID",null);return id;}
function contentInteractionKey(value:string):string{const key=value.trim().toLowerCase();if(!CONTENT_UUID.test(key))throw new ApiRequestError("内容互动幂等意图无效",0,"CONTENT_INTERACTION_INTENT_INVALID",null);return key;}

export async function listPublicContentFeed(cursor?:string|null,limit=20,feed:"recommend"|"following"="recommend"):Promise<PublicContentFeedPresentationRead>{const pageLimit=requirePublicPageLimit(limit,50,"PUBLIC_CONTENT_FEED_PAGE_SIZE_INVALID","公开内容流");const parameters=new URLSearchParams({limit:String(pageLimit),feed});if(cursor)parameters.set("cursor",cursor);const response=await apiRequestWithMetadata<ContentFeedPage>(`/api/content/feed?${parameters.toString()}`);return requirePublicRead(response,{auth:"optional",scope:"public-content-feed",invalidCode:"PUBLIC_CONTENT_FEED_PRESENTATION_METADATA_INVALID",invalidMessage:"公开内容流展示读取缺少可验证的 HTTP 200 / Request ID"});}
export async function getPublicContent(id:string):Promise<PublicContentDetailPresentationRead>{const target=publicContentId(id,"公开作品");const response=await apiRequestWithMetadata<ContentFeedItem>(`/api/content/creations/${encodeURIComponent(target)}`);return requirePublicRead(response,{auth:"optional",scope:"public-content-detail",invalidCode:"PUBLIC_CONTENT_DETAIL_PRESENTATION_METADATA_INVALID",invalidMessage:"公开作品详情展示读取缺少可验证的 HTTP 200 / Request ID"});}
export async function listMyContentPublications(){return(await apiRequest<{items:PrivateContentPublication[]}>("/api/content/publications/mine")).items;}
export function createContentPublication(creationId:string,input:ContentPublicationInput,key=crypto.randomUUID()){return apiRequest<PrivateContentPublication>("/api/content/publications",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({...input,creation_id:creationId,idempotency_key:key})});}
export function updateContentPublication(creationId:string,input:ContentPublicationInput,key=crypto.randomUUID()){return apiRequest<PrivateContentPublication>(`/api/content/publications/${encodeURIComponent(creationId)}`,{method:"PATCH",headers:{"Idempotency-Key":key},body:JSON.stringify({...input,idempotency_key:key})});}
export function deleteContentPublication(creationId:string,expectedVersion:number,reason:string,key=crypto.randomUUID()){return apiRequest<PrivateContentPublication>(`/api/content/publications/${encodeURIComponent(creationId)}`,{method:"DELETE",headers:{"Idempotency-Key":key},body:JSON.stringify({expected_version:expectedVersion,reason,idempotency_key:key})});}
export function submitContentPublicationAppeal(creationId:string,expectedVersion:number,reason:string,key=crypto.randomUUID()){return apiRequest<ContentPublicationAppeal>(`/api/content/publications/${encodeURIComponent(creationId)}/appeals`,{method:"POST",body:JSON.stringify({expected_version:expectedVersion,reason,idempotency_key:key})});}
export type ContentInteractionMutationAuthority={
  readonly content:ContentFeedItem;
  readonly receipt:{readonly idempotencyKey:string;readonly replayed:boolean;readonly requestId:string};
  readonly authorityEvidence:readonly PublicReadEvidence<"optional","public-content-detail">[];
};
function interactionReceipt(response:Awaited<ReturnType<typeof apiRequestWithMetadata<unknown>>>,key:string,validBody:(value:unknown)=>boolean):ContentInteractionMutationAuthority["receipt"]{
  const requestId=response.requestId?.trim()||null;
  if(response.status!==200||response.idempotencyKey!==key||response.idempotencyReplayed===null||!requestId||!validBody(response.data))throw new ApiRequestError("内容互动缺少可验证的 HTTP 200 / 幂等回执",response.status,"CONTENT_INTERACTION_MUTATION_RECEIPT_INVALID",requestId);
  return{idempotencyKey:key,replayed:response.idempotencyReplayed,requestId};
}
export async function setContentFollow(creatorId:string,authorityCreationId:string,active:boolean,key:string):Promise<ContentInteractionMutationAuthority>{
  const creator=publicContentId(creatorId,"创作者"),creation=publicContentId(authorityCreationId,"权威作品"),intent=contentInteractionKey(key);
  const response=await apiRequestWithMetadata<{active:boolean}>(`/api/content/creators/${encodeURIComponent(creator)}/follow`,{method:"PUT",headers:{"Idempotency-Key":intent},body:JSON.stringify({active,idempotency_key:intent})});
  const receipt=interactionReceipt(response,intent,value=>Boolean(value)&&typeof value==="object"&&"active" in value&&(value as {active?:unknown}).active===active);
  const authority=await getPublicContent(creation);assertPublicContentDetail(authority.value,creation,authority.evidence.requestId);
  if(authority.value.author.id!==creator||authority.value.viewer_following!==active)throw new PublicReadProtocolError("CONTENT_INTERACTION_MUTATION_AUTHORITY_MISMATCH","关注回执与服务端权威重读不一致，请保留当前意图并重试",authority.evidence.requestId);
  return{content:authority.value,receipt,authorityEvidence:[authority.evidence]};
}
export async function setContentReaction(creationId:string,kind:ContentReactionKind,active:boolean,key:string):Promise<ContentInteractionMutationAuthority>{
  const creation=publicContentId(creationId,"公开作品"),intent=contentInteractionKey(key);
  const response=await apiRequestWithMetadata<{kind:ContentReactionKind;active:boolean}>(`/api/content/creations/${encodeURIComponent(creation)}/reactions/${kind}`,{method:"PUT",headers:{"Idempotency-Key":intent},body:JSON.stringify({active,idempotency_key:intent})});
  const receipt=interactionReceipt(response,intent,value=>Boolean(value)&&typeof value==="object"&&"kind" in value&&"active" in value&&(value as {kind?:unknown}).kind===kind&&(value as {active?:unknown}).active===active);
  const authority=await getPublicContent(creation);assertPublicContentDetail(authority.value,creation,authority.evidence.requestId);
  const accepted=kind==="like"?authority.value.viewer_liked:authority.value.viewer_saved;
  if(accepted!==active)throw new PublicReadProtocolError("CONTENT_INTERACTION_MUTATION_AUTHORITY_MISMATCH","互动回执与服务端权威重读不一致，请保留当前意图并重试",authority.evidence.requestId);
  return{content:authority.value,receipt,authorityEvidence:[authority.evidence]};
}
export async function listPublicContentComments(creationId:string,cursor?:string|null,limit=20):Promise<PublicContentCommentPresentationRead>{const target=publicContentId(creationId,"公开作品"),pageLimit=requirePublicPageLimit(limit,30,"PUBLIC_CONTENT_COMMENT_PAGE_SIZE_INVALID","公开评论");const parameters=new URLSearchParams({limit:String(pageLimit)});if(cursor)parameters.set("cursor",cursor);const response=await apiRequestWithMetadata<ContentCommentPage>(`/api/content/creations/${encodeURIComponent(target)}/comments?${parameters.toString()}`);return requirePublicRead(response,{auth:"optional",scope:"public-content-comments",invalidCode:"PUBLIC_CONTENT_COMMENT_PRESENTATION_METADATA_INVALID",invalidMessage:"公开评论展示读取缺少可验证的 HTTP 200 / Request ID"});}
export type ContentCommentMutationAuthority={
  readonly comment:ContentComment;
  readonly content:ContentFeedItem;
  readonly receipt:{readonly idempotencyKey:string;readonly replayed:boolean;readonly requestId:string};
  readonly authorityEvidence:readonly PublicReadEvidence<"optional","public-content-comments"|"public-content-detail">[];
};
export async function createContentComment(creationId:string,body:string,parentId:string|null,key:string):Promise<ContentCommentMutationAuthority>{
  const target=publicContentId(creationId,"公开作品"),response=await apiRequestWithMetadata<ContentComment>(`/api/content/creations/${encodeURIComponent(target)}/comments`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({body,parent_id:parentId||null,idempotency_key:key})});
  const requestId=response.requestId?.trim()||null;
  if(response.status!==201||response.idempotencyKey!==key||response.idempotencyReplayed===null||!requestId)throw new ApiRequestError("评论发布缺少可验证的 HTTP 201 / 幂等回执",response.status,"CONTENT_COMMENT_MUTATION_RECEIPT_INVALID",requestId);
  assertPublicContentCommentPage({items:[response.data],next_cursor:null},target,30,requestId);
  const [comments,content]=await Promise.all([listPublicContentComments(target,null,30),getPublicContent(target)]);
  assertPublicContentCommentPage(comments.value,target,30,comments.evidence.requestId);assertPublicContentDetail(content.value,target,content.evidence.requestId);
  const authority=comments.value.items.find(item=>item.id===response.data.id);
  if(!authority)throw new PublicReadProtocolError("CONTENT_COMMENT_MUTATION_AUTHORITY_MISMATCH","评论回执与服务端权威重读不一致，请保留当前意图并重试",comments.evidence.requestId);
  return{comment:authority,content:content.value,receipt:{idempotencyKey:key,replayed:response.idempotencyReplayed,requestId},authorityEvidence:[comments.evidence,content.evidence]};
}
export function deleteContentComment(commentId:string,key=crypto.randomUUID()){return apiRequest<{id:string;creation_id:string;status:"deleted"}>(`/api/content/comments/${encodeURIComponent(commentId)}`,{method:"DELETE",headers:{"Idempotency-Key":key},body:JSON.stringify({idempotency_key:key})});}
export function recordContentShare(creationId:string,channel:ContentShareChannel,key=crypto.randomUUID()){return apiRequest<{recorded:true;channel:ContentShareChannel}>(`/api/content/creations/${encodeURIComponent(creationId)}/shares`,{method:"POST",body:JSON.stringify({channel,idempotency_key:key})});}
export function submitContentReport(input:{resource_type:ContentResourceType;resource_id:string;category:ContentReportCategory;details:string},key=crypto.randomUUID()){return apiRequest<ContentReportReceipt>("/api/content/reports",{method:"POST",body:JSON.stringify({...input,idempotency_key:key})});}
export function submitContentAppeal(input:{resource_type:ContentResourceType;resource_id:string;reason:string},key=crypto.randomUUID()){return apiRequest("/api/content/appeals",{method:"POST",body:JSON.stringify({...input,idempotency_key:key})});}
export function listContentSafetyCases(options:{queue?:ContentCaseQueue;type?:ContentCaseResourceFilter;cursor?:string;limit?:number}={}):Promise<ContentCasePage>{const parameters=new URLSearchParams({queue:options.queue||"reported",type:options.type||"all",limit:String(options.limit??20)});if(options.cursor)parameters.set("cursor",options.cursor);return apiRequest<ContentCasePage>(`/api/admin/content-cases?${parameters.toString()}`);}
export function listContentSafetyEvents(resourceType:ContentResourceType,resourceId:string,options:{cursor?:string;limit?:number}={}):Promise<ContentModerationEventPage>{const parameters=new URLSearchParams({limit:String(options.limit??20)});if(options.cursor)parameters.set("cursor",options.cursor);return apiRequest<ContentModerationEventPage>(`/api/admin/content-cases/${resourceType}/${encodeURIComponent(resourceId)}/events?${parameters.toString()}`);}
export function moderateContentSafetyCase(resourceType:ContentResourceType,resourceId:string,input:{action:ContentModerationAction;reason:string;report_id:string|null;appeal_id:string|null},idempotencyKey:string):Promise<ContentModerationEvent>{return apiRequest<ContentModerationEvent>(`/api/admin/content-cases/${resourceType}/${encodeURIComponent(resourceId)}`,{method:"PATCH",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({...input,idempotency_key:idempotencyKey})});}
