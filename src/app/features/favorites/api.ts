import { apiRequest, apiRequestWithMetadata } from "../../services/httpClient";
import type { ApiFavorite } from "./types";

type FavoritePage = { readonly items: readonly ApiFavorite[]; readonly nextCursor: string | null };
function record(value:unknown):Readonly<Record<string,unknown>>{if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("收藏服务返回了无效数据");return value as Readonly<Record<string,unknown>>;}
function favorite(value:unknown):ApiFavorite{const source=record(value),productId=String(source.product_id??""),active=source.active;if(!productId||typeof active!=="boolean")throw new Error("收藏状态回执无效");const createdAt=source.created_at==null?null:String(source.created_at);if(createdAt!==null&&!Number.isFinite(new Date(createdAt).getTime()))throw new Error("收藏时间回执无效");return{product_id:productId,active,created_at:createdAt};}
function cursor(value:unknown):string|null{if(value==null)return null;const result=String(value);if(!result||result.length>1000||!/^[A-Za-z0-9_-]+$/u.test(result))throw new Error("收藏分页回执无效");return result;}

export async function listFavoritePage(nextCursor:string|null=null,limit=20):Promise<FavoritePage>{
  const query=new URLSearchParams({limit:String(limit)});if(nextCursor)query.set("cursor",nextCursor);const source=record(await apiRequest<unknown>(`/api/favorites?${query.toString()}`));if(!Array.isArray(source.items))throw new Error("收藏列表回执无效");return{items:source.items.map(favorite),nextCursor:cursor(source.next_cursor)};
}

export async function getFavorite(productId:string):Promise<ApiFavorite>{return favorite(await apiRequest<unknown>(`/api/favorites/${encodeURIComponent(productId)}`));}

export async function setFavorite(productId:string,active:boolean,key:string):Promise<ApiFavorite>{
  const path=active?"/api/favorites":`/api/favorites/${encodeURIComponent(productId)}`,response=await apiRequestWithMetadata<unknown>(path,{method:active?"POST":"DELETE",headers:{"Idempotency-Key":key},body:JSON.stringify({product_id:productId,idempotency_key:key})});if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw new Error("收藏写入缺少可验证的幂等回执，请使用同一操作重试");const receipt=favorite(response.data);if(receipt.product_id!==productId||receipt.active!==active)throw new Error("收藏写入回执与当前意图不一致，请使用同一操作重试");const authority=await getFavorite(productId);if(authority.active!==active)throw new Error("收藏权威状态尚未确认，请使用同一操作重试");return authority;
}
