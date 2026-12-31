import { createHash } from "node:crypto";

import type { IdentityPrincipal } from "./account.ts";
import type { NotificationOutboxDispatcher } from "./notification-outbox.ts";

/** Derive a literal prefix so the mobile reader can suppress duplicate captions. */
export function publicWorkTitle(title: unknown, body: unknown): string {
  const explicit = String(title ?? "").trim();
  if (explicit && explicit !== "未命名作品") return explicit;
  const text = String(body ?? "").trimStart();
  if (!text) return "作品分享";
  const first = text.split(/[。！？!?\r\n]/u, 1)[0]?.trimEnd() || text;
  return Array.from(first).slice(0, 36).join("").trimEnd();
}

export type ContentResourceType="creation"|"comment";
export interface ContentMutationResult{readonly status:200|201;readonly item:Readonly<Record<string,unknown>>;readonly replayed:boolean;}
export interface OwnedCollectionCursor{readonly at:string;readonly id:string;}
export interface OwnedCollectionPage{readonly items:readonly Readonly<Record<string,unknown>>[];readonly nextCursor:string|null;}
export type PublicContentEntityType = "creator" | "store";
export type PublicContentEntityTab = "content" | "product";
/** Product tab order: 综合 (most saved, then newest), 上新, or price. Works are always newest first. */
export type PublicContentEntitySort = "newest" | "popular" | "price_asc" | "price_desc";
export interface PublicContentEntityQuery {
  readonly tab: PublicContentEntityTab;
  readonly limit: number;
  readonly cursor: ContentKeysetCursor | null;
  readonly sort: PublicContentEntitySort;
  /** In-store search over product name and description (product tab only). */
  readonly q: string | null;
  /** Sorted or searched pages page by position; the default newest list keeps its keyset cursor. */
  readonly offset: number;
}
export interface PublicContentEntityProfile {
  readonly type: PublicContentEntityType;
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly image_url: string | null;
  readonly badge: string;
  readonly creator_id: string | null;
  readonly store_id: string | null;
  readonly counts: { readonly works: number; readonly followers: number | null; readonly products: number };
  readonly viewer: { readonly following: boolean };
}
export interface PublicContentEntityPage {
  readonly profile: PublicContentEntityProfile;
  readonly items: readonly Readonly<Record<string, unknown>>[];
  readonly next_cursor: string | null;
}
export interface ViewerContentBlocks{readonly blocked_author_ids:readonly string[];readonly hidden_creation_ids:readonly string[];}
export interface ContentRepository extends NotificationOutboxDispatcher{
  ensurePrincipal(principal:IdentityPrincipal,purpose?:"recommendation"):Promise<void>;
  listCreations(userId:string,cursor:OwnedCollectionCursor|null,limit:number):Promise<OwnedCollectionPage>;
  saveCreation(userId:string,input:Readonly<Record<string,unknown>>,key:string,fingerprint:string):Promise<ContentMutationResult>;
  updateCreation?(userId:string,id:string,input:DraftUpdateInput,key:string,fingerprint:string):Promise<ContentMutationResult>;
  getOwnedCreation(userId:string,id:string):Promise<Readonly<Record<string,unknown>>|null>;
  listViewerBlocks?(userId:string):Promise<ViewerContentBlocks>;
  setAuthorBlocked?(userId:string,authorId:string,active:boolean,key:string,fingerprint:string):Promise<ContentMutationResult>;
  setCreationHidden?(userId:string,creationId:string,active:boolean,key:string,fingerprint:string):Promise<ContentMutationResult>;
  listFavorites(userId:string,cursor:OwnedCollectionCursor|null,limit:number):Promise<OwnedCollectionPage>;
  listSavedCreations(userId:string,cursor:OwnedCollectionCursor|null,limit:number):Promise<OwnedCollectionPage>;
  /** Products the caller bought (paid or later) or saved that are on sale right now, newest first; for linking in a post. */
  listLinkableProducts(userId:string,source:"bought"|"favorites",limit:number):Promise<readonly Readonly<Record<string,unknown>>[]>;
  getProductFavorite(userId:string,productId:string):Promise<Readonly<Record<string,unknown>>>;
  setProductFavorite(userId:string,productId:string,active:boolean,key:string,fingerprint:string):Promise<ContentMutationResult>;
  listFeed(viewerId:string|null,cursor:{readonly at:string;readonly id:string}|null,limit:number,followingOnly?:boolean):Promise<{readonly items:readonly Readonly<Record<string,unknown>>[];readonly nextCursor:string|null}>;
  getPublicEntity(viewerId:string|null,type:PublicContentEntityType,id:string,query:PublicContentEntityQuery):Promise<PublicContentEntityPage|null>;
  /** Stores whose single linked creator the caller follows (store follow = following its owner), with suggestions when there are none. */
  listFollowingStores(userId:string):Promise<{readonly items:readonly Readonly<Record<string,unknown>>[];readonly suggestions:readonly Readonly<Record<string,unknown>>[]}>;
  listFollowingProducts(userId:string,query:import("./market-following.ts").MarketFollowingQuery):Promise<OwnedCollectionPage>;
  getPublicCreation(viewerId:string|null,id:string):Promise<Readonly<Record<string,unknown>>|null>;
  listPublications(userId:string,cursor:{readonly at:string;readonly id:string}|null,limit:number):Promise<{readonly items:readonly Readonly<Record<string,unknown>>[];readonly nextCursor:string|null}>;
  publish(userId:string,id:string,input:PublicationInput,key:string,fingerprint:string,decision:"allow"|"review"):Promise<ContentMutationResult>;
  publishRequest(userId:string,id:string,request:PublicationRequest,key:string):Promise<ContentMutationResult>;
  withdraw(userId:string,id:string,expectedVersion:number,reason:string,key:string,fingerprint:string):Promise<ContentMutationResult>;
  reviewPublication(actorId:string,id:string,action:"approve"|"reject",reason:string,key:string,fingerprint:string,expectedVersion?:number):Promise<Readonly<Record<string,unknown>>>;
  submitPublicationAppeal(userId:string,id:string,expectedVersion:number,reason:string,key:string,fingerprint:string):Promise<Readonly<Record<string,unknown>>>;
  reviewPublicationAppeal(actorId:string,id:string,action:"approve"|"reject",reason:string,key:string,fingerprint:string):Promise<Readonly<Record<string,unknown>>>;
  setFollow(userId:string,creatorId:string,active:boolean,key:string,fingerprint:string):Promise<ContentMutationResult>;
  setReaction(userId:string,creationId:string,kind:"like"|"save",active:boolean,key:string,fingerprint:string):Promise<ContentMutationResult>;
  listComments(viewerId:string|null,creationId:string,cursor:{readonly at:string;readonly id:string}|null,limit:number):Promise<{readonly items:readonly Readonly<Record<string,unknown>>[];readonly nextCursor:string|null}>;
  createComment(userId:string,creationId:string,input:CommentInput,key:string,fingerprint:string,decision:"allow"|"review"):Promise<ContentMutationResult>;
  deleteComment(userId:string,commentId:string,key:string,fingerprint:string):Promise<ContentMutationResult>;
  recordShare(userId:string,creationId:string,channel:string,key:string,fingerprint:string):Promise<Readonly<Record<string,unknown>>>;
  submitReport(userId:string,input:ReportInput,key:string,fingerprint:string):Promise<Readonly<Record<string,unknown>>>;
  submitModerationAppeal(userId:string,input:ModerationAppealInput,key:string):Promise<Readonly<Record<string,unknown>>>;
  listContentCases(actorId:string,query:ContentCaseListQuery):Promise<ContentCasePage>;
  listModerationEvents(actorId:string,resourceType:ContentResourceType,resourceId:string,query:ContentEventListQuery):Promise<ContentModerationEventPage>;
  moderate(actorId:string,resourceType:ContentResourceType,resourceId:string,input:ModerationAction,key:string,fingerprint:string):Promise<ContentModerationEventItem>;
}

export interface DraftUpdateInput{readonly expectedVersion:number;readonly title:string;readonly body:string;readonly relatedProductIds?:readonly string[];}
export interface PublicationInput{readonly expectedVersion:number;readonly contentKind:"product"|"scene"|"video";readonly title:string;readonly body:string;readonly coverAssetRef:string|null;readonly videoAssetRef:string|null;readonly relatedProductIds:readonly string[];}
export type ContentJson = null | boolean | number | string | readonly ContentJson[] | { readonly [key: string]: ContentJson };
export interface PublicationRequest { readonly fields: Readonly<Record<string, ContentJson>>; }
/** Capture JSON intent before any await. Defaults are resolved only under the event lock. */
export function captureContentJson(value: unknown, maximumBytes = 65536): ContentJson {
  function capture(item: unknown, depth: number): ContentJson {
    if (depth > 32) throw contentError("内容结构过深", 400, "CONTENT_INPUT_INVALID");
    if (item === null || typeof item === "string" || typeof item === "boolean") return item;
    if (typeof item === "number" && Number.isFinite(item)) return item;
    if (Array.isArray(item)) return Object.freeze(item.map(entry => capture(entry, depth + 1)));
    if (item && typeof item === "object" && (Object.getPrototypeOf(item) === Object.prototype || Object.getPrototypeOf(item) === null)) {
      return Object.freeze(Object.fromEntries(Object.entries(item).filter(([, entry]) => entry !== undefined).map(([key, entry]) => [key, capture(entry, depth + 1)])));
    }
    throw contentError("请求内容必须是 JSON", 400, "CONTENT_INPUT_INVALID");
  }
  const result = capture(value, 0);
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > maximumBytes) throw contentError("请求内容过大", 413, "CONTENT_INPUT_TOO_LARGE");
  return result;
}
export function capturePublicationRequest(value: unknown): PublicationRequest {
  const body = record(value), fields: Record<string, ContentJson> = {};
  for (const key of ["expected_version", "content_kind", "title", "body", "cover_asset_ref", "video_asset_ref", "related_product_ids"]) {
    if (Object.hasOwn(body, key) && body[key] !== undefined) fields[key] = captureContentJson(body[key]);
  }
  if (Buffer.byteLength(JSON.stringify(fields), "utf8") > 65536) throw contentError("发布请求过大", 413, "CONTENT_INPUT_TOO_LARGE");
  return Object.freeze({ fields: Object.freeze(fields) });
}
export interface CommentInput{readonly body:string;readonly parentId:string|null;}
export interface ReportInput{readonly resourceType:ContentResourceType;readonly resourceId:string;readonly category:string;readonly details:string;}
export interface ModerationAppealInput{readonly resourceType:ContentResourceType;readonly resourceId:string;readonly reason:string;}
export interface ModerationAction{readonly action:"start_review"|"hide"|"dismiss"|"restore"|"appeal_reject";readonly reason:string;readonly reportId:string|null;readonly appealId:string|null;}
export type ContentCaseQueue="reported"|"reviewing"|"hidden"|"appealed"|"resolved"|"all";
export type ContentCaseResourceType=ContentResourceType|"all";
export interface ContentKeysetCursor{readonly at:string;readonly id:string;}
export type PublicContentFeedMode="recommend"|"following";
export interface PublicContentFeedQuery{readonly feed:PublicContentFeedMode;readonly cursor:ContentKeysetCursor|null;readonly limit:number;}
export interface PublicContentCommentQuery{readonly cursor:ContentKeysetCursor|null;readonly limit:number;}
export interface ContentCaseListQuery{readonly queue:ContentCaseQueue;readonly resourceType:ContentCaseResourceType;readonly cursor:ContentKeysetCursor|null;readonly limit:number;}
export interface ContentEventListQuery{readonly cursor:ContentKeysetCursor|null;readonly limit:number;}
export interface ContentCaseItem{
  readonly id:string;readonly resource_type:ContentResourceType;readonly resource_id:string;readonly category:string;readonly details:string;
  readonly status:"pending"|"under_review"|"resolved"|"dismissed";readonly moderation_status:"active"|"reviewing"|"hidden";readonly owner_id:string;
  readonly content_title:string|null;readonly content_body:string;readonly cover_asset_ref?:string|null;readonly video_asset_ref?:string|null;readonly resolution:string|null;readonly pending_appeal_id:string|null;
  readonly pending_appeal_reason:string|null;readonly pending_appeal_created_at:string|null;readonly created_at:string;readonly updated_at:string;readonly resolved_at:string|null;
}
export interface ContentModerationEventItem{
  readonly id:string;readonly resource_type:ContentResourceType;readonly resource_id:string;readonly actor_role:string;readonly action:string;
  readonly from_status:string|null;readonly to_status:string;readonly reason:string|null;readonly report_id:string|null;readonly appeal_id:string|null;readonly created_at:string;
}
export interface ContentCasePage{readonly items:readonly ContentCaseItem[];readonly nextCursor:string|null;}
export interface ContentModerationEventPage{readonly items:readonly ContentModerationEventItem[];readonly nextCursor:string|null;}

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const BLOCKED=["儿童色情","恐怖主义宣传","交易毒品"];
const REVIEW=["仇恨","暴力","裸露","自残","诈骗"];
function record(value:unknown):Readonly<Record<string,unknown>>{if(!value||typeof value!=="object"||Array.isArray(value))throw contentError("请求内容格式无效");return value as Readonly<Record<string,unknown>>;}
function text(value:unknown,label:string,min:number,max:number):string{const result=String(value??"").normalize("NFKC").trim();if(result.length<min||result.length>max)throw contentError(`${label}需为 ${min} 至 ${max} 个字符`,400,"CONTENT_INPUT_INVALID");return result;}
function assetReference(value:unknown,label:string):string|null{const result=String(value??"").trim();if(!result)return null;if(result.length>2048)throw contentError(`${label}引用过长`,400,"CONTENT_ASSET_REFERENCE_INVALID");return result;}
export function contentError(message:string,statusCode=400,code="CONTENT_INPUT_INVALID"):Error{return Object.assign(new Error(message),{statusCode,code,expose:true});}
export function requireContentUuid(value:unknown,label="内容"):string{const id=String(value||"").trim().toLowerCase();if(!UUID.test(id))throw contentError(`${label}标识无效`,400,"CONTENT_RESOURCE_INVALID");return id;}
export function requireContentKey(value:unknown):string{return requireContentUuid(value,"幂等键");}
function canonical(value:unknown):unknown{if(Array.isArray(value))return value.map(canonical);if(!value||typeof value!=="object")return value;return Object.fromEntries(Object.entries(value).filter(([,item])=>item!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)]));}
export function contentFingerprint(value:unknown):string{return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");}
export function assessContent(value:string):"allow"|"review"|"block"{const normalized=value.normalize("NFKC").toLowerCase();if(BLOCKED.some(term=>normalized.includes(term)))return"block";if(REVIEW.some(term=>normalized.includes(term)))return"review";return"allow";}
export function normalizeCreation(value:unknown):Readonly<Record<string,unknown>>{const body=record(value),payload=body.payload&&typeof body.payload==="object"&&!Array.isArray(body.payload)?body.payload as Readonly<Record<string,unknown>>:body,serialized=JSON.stringify(payload);if(Buffer.byteLength(serialized,"utf8")>65536)throw contentError("作品草稿内容不能超过 64 KiB",413,"CONTENT_DRAFT_PAYLOAD_TOO_LARGE");const productValue=body.productId??body.product_id??null;return{product_id:productValue==null||productValue===""?null:requireContentUuid(productValue,"商品"),title:String(body.title??payload.title??"").normalize("NFKC").trim().slice(0,120)||null,payload};}
export function normalizeDraftUpdate(value:unknown):DraftUpdateInput{const body=record(value);const expectedVersion=Number(body.expected_version);if(!Number.isInteger(expectedVersion)||expectedVersion<0)throw contentError("草稿版本无效",400,"CONTENT_DRAFT_VERSION_INVALID");const related=body.related_product_ids===undefined?undefined:[...new Set(Array.isArray(body.related_product_ids)?body.related_product_ids.map(entry=>requireContentUuid(entry,"关联商品")):(() => { throw contentError("关联商品列表无效",400,"CONTENT_RELATED_PRODUCTS_INVALID"); })())];return{expectedVersion,title:text(body.title,"作品标题",0,120),body:text(body.body,"作品说明",1,2000),...(related!==undefined?{relatedProductIds:related}:{})};}
export function normalizePublication(value:unknown,current:Readonly<Record<string,unknown>>):PublicationInput{const body=record(value),payload=current.payload&&typeof current.payload==="object"&&!Array.isArray(current.payload)?current.payload as Readonly<Record<string,unknown>>:{},item=payload.item&&typeof payload.item==="object"&&!Array.isArray(payload.item)?payload.item as Readonly<Record<string,unknown>>:{};const contentKind=String(body.content_kind||current.content_kind||"product") as PublicationInput["contentKind"];if(!["product","scene","video"].includes(contentKind))throw contentError("发布类型无效");const expectedVersion=Number(body.expected_version??current.publication_version??0);if(!Number.isInteger(expectedVersion)||expectedVersion<0)throw contentError("发布版本无效");const related=[...new Set(Array.isArray(body.related_product_ids)?body.related_product_ids.map(value=>requireContentUuid(value,"关联商品")):current.product_id?[requireContentUuid(current.product_id,"关联商品")]:[])];return{expectedVersion,contentKind,title:text(body.title??current.public_title??current.title??item.title,"作品标题",0,120),body:text(body.body??current.public_body??item.story??item.desc,"作品说明",1,2000),coverAssetRef:assetReference(body.cover_asset_ref??current.cover_asset_ref,"作品封面"),videoAssetRef:assetReference(body.video_asset_ref??current.video_asset_ref,"作品视频"),relatedProductIds:related};}
export function normalizeComment(value:unknown):CommentInput{const body=record(value);return{body:text(body.body,"评论",1,1000),parentId:body.parent_id?requireContentUuid(body.parent_id,"父评论"):null};}
export function normalizeReport(value:unknown):ReportInput{const body=record(value),resourceType=String(body.resource_type) as ContentResourceType,category=String(body.category||"");if(!["creation","comment"].includes(resourceType)||!["illegal","abuse","infringement","spam","privacy","misleading","harassment","hate","violence","nudity","fraud","other"].includes(category))throw contentError("举报类型无效",400,"CONTENT_REPORT_INVALID");const details=String(body.details||"").normalize("NFKC").trim().slice(0,1000);if(category==="other"&&details.length<4)throw contentError("请说明举报原因",400,"CONTENT_REPORT_INVALID");return{resourceType,resourceId:requireContentUuid(body.resource_id,"内容"),category,details};}
export function normalizeModerationAppeal(value:unknown):ModerationAppealInput{const body=record(value),resourceType=String(body.resource_type) as ContentResourceType;if(!["creation","comment"].includes(resourceType))throw contentError("申诉资源类型无效");return{resourceType,resourceId:requireContentUuid(body.resource_id,"内容"),reason:text(body.reason,"申诉理由",4,1000)};}
export function normalizeModerationAction(value:unknown):ModerationAction{const body=record(value),action=String(body.action) as ModerationAction["action"];if(!["start_review","hide","dismiss","restore","appeal_reject"].includes(action))throw contentError("内容治理动作无效");return{action,reason:text(body.reason,"治理结论",4,1000),reportId:body.report_id?requireContentUuid(body.report_id,"举报"):null,appealId:body.appeal_id?requireContentUuid(body.appeal_id,"申诉"):null};}
export function parseCursor(value:unknown):{readonly at:string;readonly id:string}|null{if(!value)return null;try{const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error();const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>,at=String(parsed.at);if(at.length>80||!Number.isFinite(new Date(at).getTime()))throw new Error();return{at,id:requireContentUuid(parsed.id)}}catch{throw contentError("分页游标无效",400,"CONTENT_CURSOR_INVALID");}}
export function encodeCursor(at:unknown,id:unknown):string{const timestamp=at instanceof Date?at.toISOString():String(at);if(timestamp.length>80||!Number.isFinite(new Date(timestamp).getTime()))throw contentError("分页时间无效",500,"CONTENT_CURSOR_TIMESTAMP_INVALID");return Buffer.from(JSON.stringify({at:timestamp,id:String(id)}),"utf8").toString("base64url");}

type PublicContentCursorKind="feed"|"comments";
function publicContentCursorTimestamp(value:unknown):string{const timestamp=String(value??"").trim();if(timestamp.length>80||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.]\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/u.test(timestamp)||!Number.isFinite(new Date(timestamp).getTime()))throw new Error("invalid public content cursor timestamp");return timestamp;}
function publicContentViewerScope(viewerId:string|null):string{return viewerId?requireContentUuid(viewerId,"账号"):"anonymous";}
function publicContentCursorScope(kind:PublicContentCursorKind,viewerId:string|null,target:string):string{return createHash("sha256").update([`public-content-${kind}`,publicContentViewerScope(viewerId),target].join(":" )).digest("hex");}
function publicContentLimit(value:unknown,maximum:number,code:string,label:string):number{const raw=value==null||value===""?"20":String(value).trim();if(!/^[0-9]+$/u.test(raw))throw contentError(`${label}页大小必须是 1–${maximum} 的整数`,400,code);const parsed=Number(raw);if(!Number.isInteger(parsed)||parsed<1||parsed>maximum)throw contentError(`${label}页大小必须是 1–${maximum} 的整数`,400,code);return parsed;}
function encodePublicContentCursor(kind:PublicContentCursorKind,at:unknown,id:unknown,viewerId:string|null,target:string):string{return Buffer.from(JSON.stringify({v:1,at:publicContentCursorTimestamp(at instanceof Date?at.toISOString():at),id:requireContentUuid(id,kind==="feed"?"作品":"评论"),scope:publicContentCursorScope(kind,viewerId,target)}),"utf8").toString("base64url");}
function decodePublicContentCursor(kind:PublicContentCursorKind,value:unknown,viewerId:string|null,target:string,code:string,message:string):ContentKeysetCursor|null{if(value==null||value==="")return null;try{const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error("invalid public content cursor");const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>;if(parsed.v!==1||parsed.scope!==publicContentCursorScope(kind,viewerId,target))throw new Error("invalid public content cursor scope");return{at:publicContentCursorTimestamp(parsed.at),id:requireContentUuid(parsed.id,kind==="feed"?"作品":"评论")};}catch{throw contentError(message,400,code);}}
export function encodePublicContentFeedCursor(at:unknown,id:unknown,viewerId:string|null,feed:PublicContentFeedMode):string{return encodePublicContentCursor("feed",at,id,viewerId,feed);}
export function encodePublicContentCommentCursor(at:unknown,id:unknown,viewerId:string|null,creationId:string):string{return encodePublicContentCursor("comments",at,id,viewerId,requireContentUuid(creationId,"作品"));}
export function normalizePublicContentFeedQuery(input:{readonly cursor:unknown;readonly limit:unknown;readonly feed?:unknown},viewerId:string|null):PublicContentFeedQuery{const feed=String(input.feed||"recommend") as PublicContentFeedMode;if(!["recommend","following"].includes(feed))throw contentError("公开内容流筛选无效",400,"CONTENT_FEED_FILTER_INVALID");return{feed,cursor:decodePublicContentCursor("feed",input.cursor,viewerId,feed,"CONTENT_FEED_CURSOR_INVALID","公开内容流游标无效或与当前登录会话、内容流不匹配"),limit:publicContentLimit(input.limit,50,"CONTENT_FEED_PAGE_LIMIT_INVALID","公开内容流")};}
export function normalizePublicContentCommentQuery(input:{readonly cursor:unknown;readonly limit:unknown},viewerId:string|null,creationId:string):PublicContentCommentQuery{const target=requireContentUuid(creationId,"作品");return{cursor:decodePublicContentCursor("comments",input.cursor,viewerId,target,"CONTENT_COMMENT_CURSOR_INVALID","公开评论游标无效或与当前登录会话、作品不匹配"),limit:publicContentLimit(input.limit,30,"CONTENT_COMMENT_PAGE_LIMIT_INVALID","公开评论")};}
export function parseOwnedPublicationCursor(value:unknown,userId:string):{readonly at:string;readonly id:string}|null{if(!value)return null;try{const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error();const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>,at=String(parsed.at),owner=requireContentUuid(parsed.user_id,"游标账号"),accountId=requireContentUuid(userId,"账号");if(parsed.v!==1||at.length>80||!Number.isFinite(new Date(at).getTime()))throw new Error();if(owner!==accountId)throw contentError("个人作品分页游标不属于当前账号",400,"CONTENT_PUBLICATION_CURSOR_ACCOUNT_MISMATCH");return{at,id:requireContentUuid(parsed.id)}}catch(error){if(error&&typeof error==="object"&&"code" in error&&(error as {code?:unknown}).code==="CONTENT_PUBLICATION_CURSOR_ACCOUNT_MISMATCH")throw error;throw contentError("个人作品分页游标无效",400,"CONTENT_PUBLICATION_CURSOR_INVALID");}}
export function encodeOwnedPublicationCursor(at:unknown,id:unknown,userId:string):string{const timestamp=at instanceof Date?at.toISOString():String(at);if(timestamp.length>80||!Number.isFinite(new Date(timestamp).getTime()))throw contentError("个人作品分页时间无效",500,"CONTENT_PUBLICATION_CURSOR_TIMESTAMP_INVALID");return Buffer.from(JSON.stringify({v:1,at:timestamp,id:requireContentUuid(id,"作品"),user_id:requireContentUuid(userId,"账号")}),"utf8").toString("base64url");}

type OwnedCollectionKind="creation"|"favorite"|"saved_creation";
function ownedCollectionLabel(kind:OwnedCollectionKind):string{return kind==="creation"?"私有草稿":kind==="favorite"?"收藏":"收藏作品";}
function ownedCollectionCode(kind:OwnedCollectionKind,suffix:string):string{return`CONTENT_${kind==="creation"?"CREATION":kind==="favorite"?"FAVORITE":"SAVED_CREATION"}_${suffix}`;}
function ownedCollectionCursorTimestamp(value:unknown):string{const timestamp=String(value??"").trim();if(timestamp.length>80||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.]\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/u.test(timestamp)||!Number.isFinite(new Date(timestamp).getTime()))throw new Error("invalid cursor timestamp");return timestamp;}
function ownedCollectionScope(kind:OwnedCollectionKind,userId:string):string{return createHash("sha256").update(`content-owned-${kind}:${requireContentUuid(userId,"账号")}`).digest("hex");}
export function encodeOwnedCollectionCursor(kind:OwnedCollectionKind,at:unknown,id:unknown,userId:string):string{let timestamp:string;try{timestamp=ownedCollectionCursorTimestamp(at instanceof Date?at.toISOString():at);}catch{throw contentError(`${ownedCollectionLabel(kind)}分页时间无效`,500,ownedCollectionCode(kind,"CURSOR_TIMESTAMP_INVALID"));}return Buffer.from(JSON.stringify({v:1,at:timestamp,id:requireContentUuid(id,kind==="favorite"?"商品":"作品"),scope:ownedCollectionScope(kind,userId)}),"utf8").toString("base64url");}
export function decodeOwnedCollectionCursor(kind:OwnedCollectionKind,value:unknown,userId:string):OwnedCollectionCursor|null{if(value==null||value==="")return null;try{const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error("invalid cursor");const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>;if(parsed.v!==1||parsed.scope!==ownedCollectionScope(kind,userId))throw new Error("invalid scope");return{at:ownedCollectionCursorTimestamp(parsed.at),id:requireContentUuid(parsed.id,kind==="favorite"?"商品":"作品")};}catch{throw contentError(`${ownedCollectionLabel(kind)}分页游标无效或不属于当前账号`,400,ownedCollectionCode(kind,"CURSOR_INVALID"));}}
export function normalizeOwnedCollectionQuery(kind:OwnedCollectionKind,input:{readonly cursor:unknown;readonly limit:unknown},userId:string):{readonly cursor:OwnedCollectionCursor|null;readonly limit:number}{const raw=input.limit==null||input.limit===""?"20":String(input.limit).trim();if(!/^[0-9]+$/u.test(raw))throw contentError(`${ownedCollectionLabel(kind)}分页数量需为 1 至 50 的整数`,400,ownedCollectionCode(kind,"PAGE_LIMIT_INVALID"));const pageSize=Number(raw);if(!Number.isInteger(pageSize)||pageSize<1||pageSize>50)throw contentError(`${ownedCollectionLabel(kind)}分页数量需为 1 至 50 的整数`,400,ownedCollectionCode(kind,"PAGE_LIMIT_INVALID"));return{cursor:decodeOwnedCollectionCursor(kind,input.cursor,userId),limit:pageSize};}

function contentSafetyCursorTimestamp(value:unknown):string{
  const timestamp=String(value??"").trim();
  if(timestamp.length>80||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,6})?(?:Z|[+-][0-9]{2}(?::?[0-9]{2})?)$/u.test(timestamp)||!Number.isFinite(new Date(timestamp).getTime()))throw new Error("invalid content safety cursor timestamp");
  return timestamp;
}
function contentSafetyScope(kind:"cases"|"events",actorId:string,parts:readonly string[]):string{return createHash("sha256").update([`content-safety-${kind}`,requireContentUuid(actorId,"账号"),...parts].join(":" )).digest("hex");}
function encodeContentSafetyCursor(kind:"cases"|"events",at:unknown,id:unknown,actorId:string,parts:readonly string[]):string{return Buffer.from(JSON.stringify({v:1,at:contentSafetyCursorTimestamp(at instanceof Date?at.toISOString():at),id:requireContentUuid(id,kind==="cases"?"案件":"事件"),scope:contentSafetyScope(kind,actorId,parts)}),"utf8").toString("base64url");}
function decodeContentSafetyCursor(value:unknown,kind:"cases"|"events",actorId:string,parts:readonly string[],code:string,message:string):ContentKeysetCursor|null{
  if(value==null||value==="")return null;
  try{const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error("invalid");const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>;if(parsed.v!==1||parsed.scope!==contentSafetyScope(kind,actorId,parts))throw new Error("invalid");return{at:contentSafetyCursorTimestamp(parsed.at),id:requireContentUuid(parsed.id,kind==="cases"?"案件":"事件")};}catch{throw contentError(message,400,code);}
}
function contentSafetyLimit(value:unknown,code:string,label:string):number{const raw=value==null||value===""?"20":String(value).trim();if(!/^[0-9]+$/u.test(raw))throw contentError(`${label}分页大小必须是 1–50 的整数`,400,code);const parsed=Number(raw);if(!Number.isInteger(parsed)||parsed<1||parsed>50)throw contentError(`${label}分页大小必须是 1–50 的整数`,400,code);return parsed;}
export function encodeContentCaseCursor(at:unknown,id:unknown,actorId:string,queue:ContentCaseQueue,resourceType:ContentCaseResourceType):string{return encodeContentSafetyCursor("cases",at,id,actorId,[queue,resourceType]);}
export function decodeContentCaseCursor(value:unknown,actorId:string,queue:ContentCaseQueue,resourceType:ContentCaseResourceType):ContentKeysetCursor|null{return decodeContentSafetyCursor(value,"cases",actorId,[queue,resourceType],"CONTENT_CASE_CURSOR_INVALID","内容安全案件游标无效或与当前管理员、队列、类型筛选不匹配");}
export function normalizeContentCaseListQuery(input:{readonly queue:unknown;readonly type:unknown;readonly cursor:unknown;readonly limit:unknown},actorId:string):ContentCaseListQuery{
  const queue=String(input.queue||"reported") as ContentCaseQueue,resourceType=String(input.type||"all") as ContentCaseResourceType;
  if(!["reported","reviewing","hidden","appealed","resolved","all"].includes(queue))throw contentError("内容安全队列筛选无效",400,"CONTENT_CASE_QUEUE_INVALID");
  if(!["all","creation","comment"].includes(resourceType))throw contentError("内容安全资源类型筛选无效",400,"CONTENT_CASE_RESOURCE_TYPE_INVALID");
  return{queue,resourceType,cursor:decodeContentCaseCursor(input.cursor,actorId,queue,resourceType),limit:contentSafetyLimit(input.limit,"CONTENT_CASE_PAGE_LIMIT_INVALID","内容安全案件")};
}
export function encodeContentEventCursor(at:unknown,id:unknown,actorId:string,resourceType:ContentResourceType,resourceId:string):string{return encodeContentSafetyCursor("events",at,id,actorId,[resourceType,requireContentUuid(resourceId,"内容")]);}
export function decodeContentEventCursor(value:unknown,actorId:string,resourceType:ContentResourceType,resourceId:string):ContentKeysetCursor|null{return decodeContentSafetyCursor(value,"events",actorId,[resourceType,requireContentUuid(resourceId,"内容")],"CONTENT_EVENT_CURSOR_INVALID","内容治理事件游标无效或与当前管理员、内容不匹配");}
export function normalizeContentEventListQuery(input:{readonly cursor:unknown;readonly limit:unknown},actorId:string,resourceType:ContentResourceType,resourceId:string):ContentEventListQuery{return{cursor:decodeContentEventCursor(input.cursor,actorId,resourceType,resourceId),limit:contentSafetyLimit(input.limit,"CONTENT_EVENT_PAGE_LIMIT_INVALID","内容治理事件")};}
