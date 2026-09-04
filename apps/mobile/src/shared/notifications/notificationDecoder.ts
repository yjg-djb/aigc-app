import { MobileApiError } from "../../platform/network/apiError.ts";
import type { MobileNotification, MobileNotificationPage, MobileNotificationPreferences, MobileNotificationReadResult } from "./notificationTypes.ts";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function invalid(message:string,details?:unknown):MobileApiError{return new MobileApiError({kind:"protocol",code:"NOTIFICATION_RESPONSE_INVALID",message,details});}
function record(value:unknown,path:string):Readonly<Record<string,unknown>>{if(!value||typeof value!=="object"||Array.isArray(value))throw invalid(`${path} 格式无效。`);return value as Readonly<Record<string,unknown>>;}
function text(value:unknown,path:string):string{if(typeof value!=="string"||!value.trim())throw invalid(`${path} 文本无效。`);return value;}
function uuid(value:unknown,path:string):string{const result=text(value,path).trim().toLowerCase();if(!UUID.test(result))throw invalid(`${path} 标识无效。`);return result;}
function boolean(value:unknown,path:string):boolean{if(typeof value!=="boolean")throw invalid(`${path} 布尔值无效。`);return value;}
function integer(value:unknown,path:string,minimum=0):number{if(!Number.isSafeInteger(value)||Number(value)<minimum)throw invalid(`${path} 整数无效。`);return Number(value);}
function timestamp(value:unknown,path:string):string{const raw=text(value,path),parsed=new Date(raw);if(!Number.isFinite(parsed.getTime()))throw invalid(`${path} 时间无效。`);return parsed.toISOString();}
function optionalTimestamp(value:unknown,path:string):string|null{return value===null?null:timestamp(value,path);}
function cursor(value:unknown):string|null{if(value===null)return null;const result=text(value,"notificationPage.next_cursor").trim();if(result.length>4096||!/^[A-Za-z0-9_-]+$/u.test(result))throw invalid("notificationPage.next_cursor 格式无效。");return result;}

export function decodeMobileNotification(value:unknown,path="notification"):MobileNotification{
  const source=record(value,path);
  return{id:uuid(source.id,`${path}.id`),type:text(source.type,`${path}.type`),title:text(source.title,`${path}.title`),body:text(source.body,`${path}.body`),isRead:boolean(source.is_read,`${path}.is_read`),createdAt:timestamp(source.created_at,`${path}.created_at`)};
}

export function decodeMobileNotificationPage(value:unknown):MobileNotificationPage{
  const source=record(value,"notificationPage");
  if(!Array.isArray(source.items))throw invalid("notificationPage.items 格式无效。");
  const items=source.items.map((item,index)=>decodeMobileNotification(item,`notificationPage.items[${index}]`));
  if(new Set(items.map(item=>item.id)).size!==items.length)throw invalid("通知分页不能包含重复项目。");
  const nextCursor=cursor(source.next_cursor);
  const hasMore=boolean(source.has_more,"notificationPage.has_more");
  if(hasMore!==(nextCursor!==null))throw invalid("通知分页状态与游标不一致。");
  return{items,nextCursor,hasMore,unreadCount:integer(source.unread_count,"notificationPage.unread_count")};
}

export function decodeMobileNotificationPreferences(value:unknown):MobileNotificationPreferences{
  const source=record(value,"notificationPreferences");
  return{followEnabled:boolean(source.follow_enabled,"notificationPreferences.follow_enabled"),interactionEnabled:boolean(source.interaction_enabled,"notificationPreferences.interaction_enabled"),includeMessagePreview:boolean(source.include_message_preview,"notificationPreferences.include_message_preview"),version:integer(source.version,"notificationPreferences.version",1),updatedAt:optionalTimestamp(source.updated_at,"notificationPreferences.updated_at")};
}

export function decodeMobileNotificationReadResult(value:unknown):MobileNotificationReadResult{
  const source=record(value,"notificationReadResult");
  if(source.ok!==true||!Array.isArray(source.notification_ids))throw invalid("通知已读回执格式无效。");
  const notificationIds=source.notification_ids.map((item,index)=>uuid(item,`notificationReadResult.notification_ids[${index}]`));
  const updatedCount=integer(source.updated_count,"notificationReadResult.updated_count");
  if(updatedCount!==notificationIds.length)throw invalid("通知已读数量与回执标识不一致。");
  return{ok:true,updatedCount,notificationIds};
}
