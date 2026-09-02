import { apiRequest, apiRequestWithMetadata } from "../../services/httpClient";
import type { AddCartItemCommand, ApiCartItem, UpdateCartItemCommand } from "./types";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CART_LIMIT=50;
export type CartSnapshot={readonly items:readonly ApiCartItem[];readonly version:string};

function record(value:unknown,label="购物车"):Readonly<Record<string,unknown>>{if(!value||typeof value!=="object"||Array.isArray(value))throw new Error(`${label}服务返回了无效数据`);return value as Readonly<Record<string,unknown>>;}
function date(value:unknown,label:string):string{const result=String(value??"");if(!Number.isFinite(new Date(result).getTime()))throw new Error(`${label}回执无效`);return result;}
function product(value:unknown):ApiCartItem["products"]{if(value==null)return undefined;const source=record(value,"购物车商品"),id=String(source.id??"").toLowerCase(),name=String(source.name??""),currency=String(source.currency??""),priceVersion=String(source.price_version??"").toLowerCase(),basePrice=Number(source.base_price);if(!UUID.test(id)||!name||!currency||!UUID.test(priceVersion)||!Number.isFinite(basePrice)||basePrice<0)throw new Error("购物车商品投影回执无效");return{id,name,cover_url:source.cover_url==null?null:String(source.cover_url),base_price:basePrice,currency,price_version:priceVersion};}
function cartItem(value:unknown):ApiCartItem{const source=record(value),id=String(source.id??"").toLowerCase(),productId=String(source.product_id??"").toLowerCase(),variantId=source.variant_id==null?null:String(source.variant_id).toLowerCase(),quantity=Number(source.quantity),customization=record(source.customization,"购物车定制信息");if(!UUID.test(id)||!UUID.test(productId)||(variantId!==null&&!UUID.test(variantId))||!Number.isInteger(quantity)||quantity<1||quantity>99)throw new Error("购物车条目回执无效");return{id,product_id:productId,variant_id:variantId,quantity,customization:{...customization},products:product(source.products),created_at:date(source.created_at,"购物车创建时间"),updated_at:date(source.updated_at,"购物车更新时间")};}

export async function listCartSnapshot():Promise<CartSnapshot>{const source=record(await apiRequest<unknown>("/api/cart")),version=String(source.cart_version??"").toLowerCase();if(!Array.isArray(source.items)||source.item_limit!==CART_LIMIT||source.items.length>CART_LIMIT||!UUID.test(version))throw new Error("购物车集合回执无效");return{items:source.items.map(cartItem),version};}

export async function listCart():Promise<ApiCartItem[]>{return[...(await listCartSnapshot()).items];}

export async function getCartItem(itemId:string):Promise<ApiCartItem>{return cartItem(await apiRequest<unknown>(`/api/cart/${encodeURIComponent(itemId)}`));}

async function verifiedCartMutation(path:string,init:RequestInit,key:string):Promise<ApiCartItem>{const response=await apiRequestWithMetadata<unknown>(path,init);if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw new Error("购物车写入缺少可验证的幂等回执，请使用同一操作重试");const receipt=cartItem(response.data),authority=await getCartItem(receipt.id);if(authority.id!==receipt.id||authority.updated_at!==receipt.updated_at||authority.quantity!==receipt.quantity)throw new Error("购物车写入回执与服务端权威状态不一致，请使用同一操作重试");return authority;}

export async function addCartItem(input:AddCartItemCommand,idempotencyKey:string):Promise<ApiCartItem>{return verifiedCartMutation("/api/cart",{method:"POST",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify(input)},idempotencyKey);}

export async function updateCartItem(itemId:string,input:UpdateCartItemCommand,expectedUpdatedAt:string,idempotencyKey:string):Promise<ApiCartItem>{return verifiedCartMutation(`/api/cart/${encodeURIComponent(itemId)}`,{method:"PATCH",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({...input,expectedUpdatedAt})},idempotencyKey);}

export async function removeCartItem(itemId:string,expectedUpdatedAt:string,idempotencyKey:string):Promise<void>{const response=await apiRequestWithMetadata<unknown>(`/api/cart/${encodeURIComponent(itemId)}`,{method:"DELETE",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({expectedUpdatedAt})});if(response.idempotencyKey!==idempotencyKey||response.idempotencyReplayed===null||record(response.data).ok!==true)throw new Error("购物车删除缺少可验证的幂等回执，请使用同一操作重试");if((await listCartSnapshot()).items.some(item=>item.id===itemId))throw new Error("购物车删除后的权威状态尚未确认，请使用同一操作重试");}

export async function removeCartProduct(productId:string,idempotencyKey:string):Promise<void>{const response=await apiRequestWithMetadata<unknown>(`/api/cart/product/${encodeURIComponent(productId)}`,{method:"DELETE",headers:{"Idempotency-Key":idempotencyKey}});if(response.idempotencyKey!==idempotencyKey||response.idempotencyReplayed===null||record(response.data).ok!==true)throw new Error("购物车商品删除缺少可验证的幂等回执，请使用同一操作重试");if((await listCartSnapshot()).items.some(item=>item.product_id===productId))throw new Error("购物车商品删除后的权威状态尚未确认，请使用同一操作重试");}
