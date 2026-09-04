import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { decodeMobileNotificationPage, decodeMobileNotificationPreferences, decodeMobileNotificationReadResult } from "./notificationDecoder.ts";
import type { MobileNotificationAuthorityRead, MobileNotificationMutationReceipt, MobileNotificationPage, MobileNotificationPreferences, MobileNotificationReadResult } from "./notificationTypes.ts";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export interface MobileNotificationRepository{
  listPage(input?:Readonly<{cursor?:string|null;limit?:number}>):Promise<MobileNotificationAuthorityRead<MobileNotificationPage>>;
  markRead(ids:readonly string[],idempotencyKey:string):Promise<MobileNotificationMutationReceipt<MobileNotificationReadResult>>;
  getPreferences():Promise<MobileNotificationAuthorityRead<MobileNotificationPreferences>>;
  updatePreferences(input:Omit<MobileNotificationPreferences,"version"|"updatedAt">,expectedVersion:number,idempotencyKey:string):Promise<MobileNotificationMutationReceipt<MobileNotificationPreferences>>;
}

function configuration(code:string,message:string):MobileApiError{return new MobileApiError({kind:"configuration",code,message});}
function uuid(value:string,label:string):string{const result=value.trim().toLowerCase();if(!UUID.test(result))throw configuration("INVALID_NOTIFICATION_IDENTIFIER",`${label}无效。`);return result;}
function pageLimit(value:number|undefined):number{if(value===undefined)return 20;if(!Number.isInteger(value)||value<1||value>50)throw configuration("INVALID_NOTIFICATION_PAGE_LIMIT","通知分页数量必须为 1 到 50。");return value;}
function pageCursor(value:string|null|undefined):string|null{if(value===null||value===undefined)return null;const result=value.trim();if(!result||result.length>4096||!/^[A-Za-z0-9_-]+$/u.test(result))throw configuration("INVALID_NOTIFICATION_CURSOR","通知分页游标无效。");return result;}
function version(value:number):number{if(!Number.isSafeInteger(value)||value<1)throw configuration("INVALID_NOTIFICATION_PREFERENCE_VERSION","通知偏好版本无效。");return value;}

async function verifiedMutation<T>(client:MobileApiClient,path:string,options:MobileApiRequestOptions,keyInput:string,decode:(value:unknown)=>T):Promise<MobileNotificationMutationReceipt<T>>{
  const key=uuid(keyInput,"通知写入幂等键");
  const response=await client.requestWithMetadata<unknown>(path,{...options,idempotencyKey:key});
  if(response.status!==200||response.idempotencyKey!==key||response.idempotencyReplayed===null||response.requestId===null)throw new MobileApiError({kind:"protocol",code:"NOTIFICATION_IDEMPOTENCY_RECEIPT_INVALID",message:"通知写入的状态与幂等回执不一致，当前结果尚未确认。",status:response.status,traceId:response.traceId,details:{expectedKey:key,receivedKey:response.idempotencyKey,replayed:response.idempotencyReplayed,expectedStatus:200,requestId:response.requestId}});
  return{value:decode(response.data),idempotencyKey:key,replayed:response.idempotencyReplayed,requestId:response.requestId,traceId:response.traceId};
}

async function verifiedRead<T>(client:MobileApiClient,path:string,decode:(value:unknown)=>T):Promise<MobileNotificationAuthorityRead<T>>{
  const response=await client.requestWithMetadata<unknown>(path,{auth:"required"});
  if(response.status!==200||response.requestId===null)throw new MobileApiError({kind:"protocol",code:"NOTIFICATION_AUTHORITY_METADATA_INVALID",message:"通知权威读取缺少可验证的服务端元数据。",status:response.status,traceId:response.traceId,details:{expectedStatus:200,requestId:response.requestId}});
  return{value:decode(response.data),clientRequestId:response.clientRequestId,requestId:response.requestId,traceId:response.traceId};
}

export function createMobileNotificationRepository(client:MobileApiClient):MobileNotificationRepository{
  return{
    async listPage(input={}){
      const limit=pageLimit(input.limit),cursor=pageCursor(input.cursor),query=new URLSearchParams({limit:String(limit)});
      if(cursor)query.set("cursor",cursor);
      const read=await verifiedRead(client,`/api/notifications?${query}`,decodeMobileNotificationPage),page=read.value;
      if(page.items.length>limit)throw new MobileApiError({kind:"protocol",code:"NOTIFICATION_PAGE_LIMIT_EXCEEDED",message:"通知服务返回数量超过请求上限。",details:{limit,received:page.items.length}});
      return read;
    },
    async markRead(idsInput,keyInput){if(idsInput.length<1||idsInput.length>50)throw configuration("INVALID_NOTIFICATION_READ_COUNT","每次必须选择 1 到 50 条通知。");const ids=idsInput.map(item=>uuid(item,"通知标识"));if(new Set(ids).size!==ids.length)throw configuration("DUPLICATE_NOTIFICATION_READ_ID","通知标识不能重复。");const key=uuid(keyInput,"通知写入幂等键");return verifiedMutation(client,"/api/notifications/read",{method:"PATCH",auth:"required",body:{ids,idempotency_key:key}},key,decodeMobileNotificationReadResult);},
    async getPreferences(){return verifiedRead(client,"/api/notifications/preferences",decodeMobileNotificationPreferences);},
    async updatePreferences(input,expectedVersion,keyInput){const key=uuid(keyInput,"通知写入幂等键");return verifiedMutation(client,"/api/notifications/preferences",{method:"PATCH",auth:"required",body:{follow_enabled:input.followEnabled,interaction_enabled:input.interactionEnabled,include_message_preview:input.includeMessagePreview,expected_version:version(expectedVersion),idempotency_key:key}},key,decodeMobileNotificationPreferences);},
  };
}
