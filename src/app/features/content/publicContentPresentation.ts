import { PublicReadProtocolError } from "../public-read/presentation";
import type { ContentComment,ContentCommentPage,ContentFeedItem,ContentFeedPage } from "./types";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function record(value:unknown):Readonly<Record<string,unknown>>|null{
  return value&&typeof value==="object"&&!Array.isArray(value)?value as Readonly<Record<string,unknown>>:null;
}

function validText(value:unknown,maximum:number,allowEmpty=false):value is string{
  return typeof value==="string"&&value.length<=maximum&&(allowEmpty||Boolean(value.trim()));
}

function validNullableText(value:unknown,maximum:number):boolean{
  return value===null||value===undefined||validText(value,maximum);
}

function validCount(value:unknown):value is number{
  return Number.isSafeInteger(value)&&Number(value)>=0;
}

function validFeedItem(value:unknown):value is ContentFeedItem{
  const item=record(value),author=record(item?.author),related=item?.related_product_ids;
  return Boolean(item&&UUID.test(String(item.id||""))
    &&["product","scene","video"].includes(String(item.kind||""))
    &&validText(item.title,120)&&validText(item.body,2_000)
    &&validNullableText(item.cover_url,2_048)&&validNullableText(item.video_url,2_048)
    &&author&&UUID.test(String(author.id||""))&&validText(author.name,200)&&validNullableText(author.avatar_url,2_048)
    &&Array.isArray(related)&&related.length<=100&&related.every(id=>typeof id==="string"&&UUID.test(id))&&new Set(related).size===related.length
    &&Number.isSafeInteger(item.publication_version)&&Number(item.publication_version)>=1
    &&typeof item.published_at==="string"&&Number.isFinite(Date.parse(item.published_at))
    &&validCount(item.like_count)&&validCount(item.comment_count)&&validCount(item.share_count)
    &&typeof item.viewer_liked==="boolean"&&typeof item.viewer_saved==="boolean"&&typeof item.viewer_following==="boolean");
}

function validComment(value:unknown,creationId:string):value is ContentComment{
  const item=record(value),author=record(item?.author);
  return Boolean(item&&UUID.test(String(item.id||""))&&item.creation_id===creationId
    &&(item.parent_id===null||item.parent_id===undefined||typeof item.parent_id==="string"&&UUID.test(item.parent_id))
    &&author&&UUID.test(String(author.id||""))&&validText(author.name,200)&&validNullableText(author.avatar_url,2_048)
    &&validText(item.body,1_000,true)
    &&["active","reviewing","hidden"].includes(String(item.moderation_status||""))
    &&["active","reviewing","hidden","deleted"].includes(String(item.presentation_state||""))
    &&typeof item.viewer_can_delete==="boolean"
    &&typeof item.created_at==="string"&&Number.isFinite(Date.parse(item.created_at)));
}

function validCursor(value:unknown):value is string|null{
  return value===null||typeof value==="string"&&Boolean(value.trim())&&value.length<=1_000;
}

export function assertPublicContentFeedPage(value:unknown,limit:number,requestId:string):asserts value is ContentFeedPage{
  const page=record(value),items=page?.items,nextCursor=page?.next_cursor??null;
  const ids=Array.isArray(items)?items.map(item=>record(item)?.id):[];
  if(!Array.isArray(items)||items.length>limit||items.some(item=>!validFeedItem(item))
    ||new Set(ids).size!==ids.length||!validCursor(nextCursor)
    ||nextCursor!==null&&items.length!==limit){
    throw new PublicReadProtocolError("PUBLIC_CONTENT_FEED_PAGE_PROTOCOL_INVALID","公开内容流分页协议无效，请重新加载",requestId);
  }
}

export function assertPublicContentDetail(value:unknown,targetId:string,requestId:string):asserts value is ContentFeedItem{
  if(!validFeedItem(value)||value.id!==targetId){
    throw new PublicReadProtocolError("PUBLIC_CONTENT_DETAIL_TARGET_MISMATCH","公开作品详情与当前目标不一致，请重新读取",requestId);
  }
}

export function assertPublicContentCommentPage(value:unknown,creationId:string,limit:number,requestId:string):asserts value is ContentCommentPage{
  const page=record(value),items=page?.items,nextCursor=page?.next_cursor??null;
  const ids=Array.isArray(items)?items.map(item=>record(item)?.id):[];
  if(!Array.isArray(items)||items.length>limit||items.some(item=>!validComment(item,creationId))
    ||new Set(ids).size!==ids.length||!validCursor(nextCursor)
    ||nextCursor!==null&&items.length!==limit){
    throw new PublicReadProtocolError("PUBLIC_CONTENT_COMMENT_PAGE_PROTOCOL_INVALID","公开评论分页协议无效，请重新读取",requestId);
  }
}

export function mergePublicContentFeedPage(
  current:readonly ContentFeedItem[],requestedCursor:string,page:ContentFeedPage,limit:number,requestId:string,retainLimit:number,
):{readonly items:readonly ContentFeedItem[];readonly nextCursor:string|null;readonly capped:boolean}{
  assertPublicContentFeedPage(page,limit,requestId);
  const existing=new Set(current.map(item=>item.id));
  if((page.next_cursor??null)===requestedCursor||page.items.some(item=>existing.has(item.id))){
    throw new PublicReadProtocolError("PUBLIC_CONTENT_FEED_CONTINUATION_INVALID","公开内容流续页未连续推进，请重新加载",requestId);
  }
  const items=[...current,...page.items].slice(0,retainLimit),capped=items.length>=retainLimit&&Boolean(page.next_cursor);
  return{items,nextCursor:capped?null:page.next_cursor??null,capped};
}

export function mergePublicContentCommentPage(
  current:readonly ContentComment[],creationId:string,requestedCursor:string,page:ContentCommentPage,limit:number,requestId:string,retainLimit:number,
):{readonly items:readonly ContentComment[];readonly nextCursor:string|null;readonly capped:boolean}{
  assertPublicContentCommentPage(page,creationId,limit,requestId);
  const existing=new Set(current.map(item=>item.id));
  if((page.next_cursor??null)===requestedCursor||page.items.some(item=>existing.has(item.id))){
    throw new PublicReadProtocolError("PUBLIC_CONTENT_COMMENT_CONTINUATION_INVALID","公开评论续页未连续推进，请重新读取",requestId);
  }
  const items=[...current,...page.items].slice(0,retainLimit),capped=items.length>=retainLimit&&Boolean(page.next_cursor);
  return{items,nextCursor:capped?null:page.next_cursor??null,capped};
}
