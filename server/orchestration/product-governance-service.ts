import { requirePlatformAdmin,type IdentityPrincipal } from "../context/account.ts";
import {
  normalizeProductMutation,
  normalizeMerchantProductListQuery,
  normalizeProductReviewQueueQuery,
  normalizeVariant,
  normalizeVariantGeneration,
  productGovernanceError,
  requireProductUuid,
  type ProductGovernanceRepository,
} from "../context/product-governance.ts";

function record(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))throw productGovernanceError("请求内容格式无效");return value as Record<string,unknown>;}
function limit(value:unknown,fallback=50):number{const parsed=Math.trunc(Number(value||fallback));return Number.isFinite(parsed)?Math.max(1,Math.min(200,parsed)):fallback;}

export function createProductGovernanceService(repository:ProductGovernanceRepository){
  async function prepare(principal:IdentityPrincipal){await repository.ensurePrincipal(principal);}
  async function merchantStore(principal:IdentityPrincipal){await prepare(principal);if(principal.role!=="merchant"&&principal.role!=="admin")throw productGovernanceError("当前账号没有商家权限",403,"MERCHANT_ROLE_REQUIRED");const store=await repository.findActiveStore(principal.accountId);if(!store)throw productGovernanceError("当前账号没有可管理的营业店铺",403,"ACTIVE_STORE_REQUIRED");return store;}
  async function admin(principal:IdentityPrincipal){requirePlatformAdmin(principal);await prepare(principal);}
  return{
    async listMerchantProducts(principal:IdentityPrincipal,statusValue:unknown,cursorValue:unknown,limitValue:unknown){const store=await merchantStore(principal);const page=await repository.listMerchantProducts(principal.accountId,store.id,normalizeMerchantProductListQuery({status:statusValue,cursor:cursorValue,limit:limitValue},principal.accountId,store.id));return{items:page.items,next_cursor:page.nextCursor,has_more:page.nextCursor!==null};},
    async createProduct(principal:IdentityPrincipal,body:unknown){const store=await merchantStore(principal);const input=normalizeProductMutation(record(body));const status=String(input.payload.status);if(!["draft","pending_review"].includes(status))throw productGovernanceError("新商品只能保存草稿或提交审核",400,"PRODUCT_STATUS_INVALID");return(await repository.createProduct(store.id,principal.accountId,input)).product;},
    async updateProduct(principal:IdentityPrincipal,productId:string,body:unknown){const store=await merchantStore(principal);const normalizedProductId=requireProductUuid(productId,"商品"),existing=await repository.findMerchantProduct(store.id,normalizedProductId);if(!existing)throw productGovernanceError("商品不存在或不属于当前店铺",404,"MERCHANT_PRODUCT_NOT_FOUND");const source=record(body);const input=normalizeProductMutation(source,existing);if(!["draft","pending_review","archived"].includes(String(input.payload.status)))throw productGovernanceError("商家不能直接设置该商品状态",403,"PRODUCT_STATUS_FORBIDDEN");return(await repository.updateProduct(store.id,principal.accountId,existing.id,input)).product;},
    async listVariants(principal:IdentityPrincipal,productId:string){const store=await merchantStore(principal);return{items:await repository.listVariants(store.id,requireProductUuid(productId,"商品"))};},
    async createVariant(principal:IdentityPrincipal,productId:string,body:unknown){const store=await merchantStore(principal);const input=record(body);return repository.createVariant(store.id,principal.accountId,requireProductUuid(productId,"商品"),normalizeVariant(input),requireProductUuid(input.idempotency_key,"幂等键"));},
    async generateVariants(principal:IdentityPrincipal,productId:string,body:unknown){const store=await merchantStore(principal);return repository.generateVariants(store.id,principal.accountId,requireProductUuid(productId,"商品"),normalizeVariantGeneration(record(body)));},
    async updateVariant(principal:IdentityPrincipal,productId:string,variantId:string,body:unknown){const store=await merchantStore(principal);const input=record(body);return repository.updateVariant(store.id,principal.accountId,requireProductUuid(productId,"商品"),requireProductUuid(variantId,"规格"),normalizeVariant(input),requireProductUuid(input.idempotency_key,"幂等键"));},
    async deleteVariant(principal:IdentityPrincipal,productId:string,variantId:string,body:unknown){const store=await merchantStore(principal);const input=record(body);return repository.deleteVariant(store.id,principal.accountId,requireProductUuid(productId,"商品"),requireProductUuid(variantId,"规格"),requireProductUuid(input.idempotency_key,"幂等键"));},
    async listInventoryAlerts(principal:IdentityPrincipal){const store=await merchantStore(principal);return repository.listInventoryAlerts(store.id);},
    async listInventoryMovements(principal:IdentityPrincipal,rawLimit:unknown){const store=await merchantStore(principal);return{items:await repository.listInventoryMovements(store.id,limit(rawLimit,100))};},
    async listReviewQueue(principal:IdentityPrincipal,statusValue:unknown,cursorValue:unknown,limitValue:unknown){await admin(principal);const page=await repository.listReviewQueue(principal.accountId,normalizeProductReviewQueueQuery({status:statusValue,cursor:cursorValue,limit:limitValue},principal.accountId));return{items:page.items,next_cursor:page.nextCursor,has_more:page.nextCursor!==null};},
    async reviewProduct(principal:IdentityPrincipal,productId:string,body:unknown){await admin(principal);const input=record(body);const decision=String(input.decision);if(decision!=="approve"&&decision!=="reject")throw productGovernanceError("审核决定不正确");const reason=String(input.reason||"").trim();if(decision==="reject"&&reason.length<4)throw productGovernanceError("驳回时请填写明确原因");return repository.reviewProduct(principal.accountId,requireProductUuid(productId,"商品"),requireProductUuid(input.review_version_id,"审核版本"),decision,reason,requireProductUuid(input.idempotency_key,"幂等键"));},
    async reviewProductsBatch(principal:IdentityPrincipal,body:unknown){await admin(principal);const input=record(body);const decision=String(input.decision);if(decision!=="approve"&&decision!=="reject")throw productGovernanceError("审核决定不正确");const reason=String(input.reason||"").trim();if(decision==="reject"&&reason.length<4)throw productGovernanceError("批量驳回时请填写明确原因");const items=Array.isArray(input.items)?input.items.slice(0,51).map(item=>{const row=record(item);return{product_id:requireProductUuid(row.product_id,"商品"),review_version_id:requireProductUuid(row.review_version_id,"审核版本")};}):[];if(!items.length||items.length>50)throw productGovernanceError("批量审核每次须包含 1-50 件商品");return repository.reviewProductsBatch(principal.accountId,{decision,reason,idempotencyKey:requireProductUuid(input.idempotency_key,"幂等键"),items});},
  };
}
export type ProductGovernanceService=ReturnType<typeof createProductGovernanceService>;
