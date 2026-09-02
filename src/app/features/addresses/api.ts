import { apiRequest, apiRequestWithMetadata } from "../../services/httpClient";
import type { ApiAddress } from "./types";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const ADDRESS_LIMIT=20;

function record(value:unknown):Readonly<Record<string,unknown>>{if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("地址服务返回了无效数据");return value as Readonly<Record<string,unknown>>;}
function date(value:unknown,label:string):string{const result=String(value??"");if(!Number.isFinite(new Date(result).getTime()))throw new Error(`${label}回执无效`);return result;}
function address(value:unknown):ApiAddress{const source=record(value),id=String(source.id??"").toLowerCase(),recipient=String(source.recipient??""),phone=String(source.phone??""),detail=String(source.detail??"");if(!UUID.test(id)||!recipient||!phone||!detail||typeof source.is_default!=="boolean")throw new Error("地址回执无效");return{id,recipient,phone,province:String(source.province??""),city:String(source.city??""),district:String(source.district??""),detail,is_default:source.is_default,created_at:date(source.created_at,"地址创建时间"),updated_at:date(source.updated_at,"地址更新时间")};}

export async function listAddresses():Promise<ApiAddress[]>{const source=record(await apiRequest<unknown>("/api/addresses"));if(!Array.isArray(source.items)||source.item_limit!==ADDRESS_LIMIT||source.items.length>ADDRESS_LIMIT)throw new Error("地址集合回执无效");return source.items.map(address);}

export async function getAddress(addressId:string):Promise<ApiAddress>{return address(await apiRequest<unknown>(`/api/addresses/${encodeURIComponent(addressId)}`));}

async function verifiedAddressMutation(path:string,init:RequestInit,key:string):Promise<ApiAddress>{const response=await apiRequestWithMetadata<unknown>(path,init);if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw new Error("地址写入缺少可验证的幂等回执，请使用同一操作重试");const receipt=address(response.data),authority=await getAddress(receipt.id);if(authority.id!==receipt.id||authority.updated_at!==receipt.updated_at)throw new Error("地址写入回执与服务端权威状态不一致，请使用同一操作重试");return authority;}

export async function createAddress(input:Omit<ApiAddress,"id">,idempotencyKey:string):Promise<ApiAddress>{return verifiedAddressMutation("/api/addresses",{method:"POST",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({...input,isDefault:input.is_default})},idempotencyKey);}

export async function updateAddress(addressId:string,input:Omit<ApiAddress,"id">,expectedUpdatedAt:string,idempotencyKey:string):Promise<ApiAddress>{return verifiedAddressMutation(`/api/addresses/${encodeURIComponent(addressId)}`,{method:"PATCH",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({...input,isDefault:input.is_default,expectedUpdatedAt})},idempotencyKey);}

export async function deleteAddress(addressId:string,expectedUpdatedAt:string,idempotencyKey:string):Promise<void>{const response=await apiRequestWithMetadata<unknown>(`/api/addresses/${encodeURIComponent(addressId)}`,{method:"DELETE",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({expectedUpdatedAt})});if(response.idempotencyKey!==idempotencyKey||response.idempotencyReplayed===null||record(response.data).ok!==true)throw new Error("地址删除缺少可验证的幂等回执，请使用同一操作重试");if((await listAddresses()).some(item=>item.id===addressId))throw new Error("地址删除后的权威状态尚未确认，请使用同一操作重试");}
