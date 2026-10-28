import { prepareProductImage } from "./productImagePreparation";
import { ApiRequestError,apiRequest,apiRequestWithMetadata } from "../../services/httpClient";
import { requirePublicPageLimit,requirePublicRead,type PublicReadEvidence } from "../public-read/presentation";
import type {
  MarketApiProduct,
  MerchantProductPatch,
  ProductCreateInput,
  ProductImportPreflight,
  ProductImportTaskResult,
  ProductCategoryPage,
  ProductCommerceDetail,
  InventoryAlertResult,
  InventoryMovementPage,
  ProductReviewStatus,
  ProductReviewQueuePage,
  ProductVariant,
  ProductVariantPage,
  ProductVariantInput,
  ProductVariantGenerationInput,
  ProductVariantGenerationResult,
  ProductReviewBatchResult,
  MerchantProductListStatus,
  MerchantProductPage,
  MerchantPolicyOptionCollection,
  MerchantPolicyOptionPage,
} from "./types";

export type PublicProductPage={
  readonly items:MarketApiProduct[];
  readonly next_cursor:string|null;
};

export type PublicProductPagePresentationRead={
  readonly value:PublicProductPage;
  readonly evidence:PublicReadEvidence<"none","public-product-page">;
};

export async function listProducts(options:{cursor?:string|null;limit?:number}={}):Promise<PublicProductPagePresentationRead>{
  const limit=requirePublicPageLimit(options.limit??50,50,"PUBLIC_PRODUCT_PAGE_SIZE_INVALID","公开商品列表");
  const parameters=new URLSearchParams({limit:String(limit)});
  if(options.cursor)parameters.set("cursor",options.cursor);
  const response=await apiRequestWithMetadata<PublicProductPage>(`/api/products?${parameters.toString()}`);
  return requirePublicRead(response,{
    auth:"none",scope:"public-product-page",
    invalidCode:"PUBLIC_PRODUCT_PAGE_PRESENTATION_METADATA_INVALID",
    invalidMessage:"公开商品列表展示读取缺少可验证的 HTTP 200 / Request ID",
  });
}

export async function listProductCategorySchemas(options:{cursor?:string;limit?:number}={}): Promise<ProductCategoryPage> {
  const parameters=new URLSearchParams();parameters.set("limit",String(options.limit??20));if(options.cursor)parameters.set("cursor",options.cursor);
  return apiRequest<ProductCategoryPage>(`/api/product-categories?${parameters.toString()}`);
}

export type PublicProductDetailPresentationRead={
  readonly value:ProductCommerceDetail;
  readonly auth:"none";
  readonly scope:"public-product-detail";
  readonly requestId:string;
};

export async function getProductCommerceDetail(
  productId: string,
  options: { variantCursor?:string;variantLimit?:number;reviewCursor?:string;reviewLimit?:number } = {},
): Promise<PublicProductDetailPresentationRead> {
  const parameters = new URLSearchParams();
  if (options.variantCursor) parameters.set("variantCursor",options.variantCursor);
  if (options.variantLimit) parameters.set("variantLimit",String(options.variantLimit));
  if (options.reviewCursor) parameters.set("reviewCursor",options.reviewCursor);
  if (options.reviewLimit) parameters.set("reviewLimit",String(options.reviewLimit));
  const query = parameters.size ? `?${parameters.toString()}` : "";
  const result=await apiRequestWithMetadata<ProductCommerceDetail>(`/api/products/${encodeURIComponent(productId)}/detail${query}`);
  const requestId=result.requestId?.trim()||null;
  if(result.status!==200||!requestId){
    throw new ApiRequestError(
      "公开商品详情展示读取缺少可验证的 HTTP 200 / Request ID",
      result.status,
      "PUBLIC_PRODUCT_DETAIL_PRESENTATION_METADATA_INVALID",
      requestId,
    );
  }
  return{value:result.data,auth:"none",scope:"public-product-detail",requestId};
}

export async function listProductReviews(options:{status?:ProductReviewStatus;cursor?:string;limit?:number;q?:string;storeId?:string}={}):Promise<ProductReviewQueuePage>{
  const parameters=new URLSearchParams();parameters.set("status",options.status||"pending_review");parameters.set("limit",String(options.limit??20));if(options.cursor)parameters.set("cursor",options.cursor);if(options.q)parameters.set("q",options.q);if(options.storeId)parameters.set("store_id",options.storeId);
  return apiRequest<ProductReviewQueuePage>(`/api/admin/product-reviews?${parameters.toString()}`);
}

export async function reviewProduct(productId:string,decision:"approve"|"reject",reason:string,reviewVersionId:string,idempotencyKey:string):Promise<MarketApiProduct>{
  const result=await apiRequestWithMetadata<MarketApiProduct>(`/api/admin/product-reviews/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    headers:{"Idempotency-Key":idempotencyKey},
    body: JSON.stringify({decision,reason,review_version_id:reviewVersionId,idempotency_key:idempotencyKey}),
  });
  if(result.idempotencyKey!==idempotencyKey||result.idempotencyReplayed===null)throw new Error("商品审核幂等回执无效，请使用同一意图重试");return result.data;
}

export async function reviewProductsBatch(items:Array<{product_id:string;review_version_id:string}>,decision:"approve"|"reject",reason:string,idempotencyKey:string):Promise<ProductReviewBatchResult>{
  const result=await apiRequestWithMetadata<ProductReviewBatchResult>("/api/admin/product-reviews/batch",{method:"POST",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({items,decision,reason,idempotency_key:idempotencyKey})});if(result.idempotencyKey!==idempotencyKey||result.idempotencyReplayed===null)throw new Error("批量商品审核幂等回执无效，请使用同一意图重试");return result.data;
}

export async function listMerchantProducts(options:{status?:MerchantProductListStatus;query?:string;cursor?:string;limit?:number}={}): Promise<MerchantProductPage> {
  const parameters=new URLSearchParams();parameters.set("status",options.status||"all");parameters.set("limit",String(options.limit??20));if(options.query)parameters.set("q",options.query);if(options.cursor)parameters.set("cursor",options.cursor);
  return apiRequest<MerchantProductPage>(`/api/merchant/products?${parameters.toString()}`);
}

export async function listMerchantPolicyOptions(options:{
  storeId:string;collection?:MerchantPolicyOptionCollection;brandCursor?:string;licenseCursor?:string;checkedAt?:string;limit?:number;
}):Promise<MerchantPolicyOptionPage>{
  const parameters=new URLSearchParams();parameters.set("store_id",options.storeId);parameters.set("collection",options.collection||"all");parameters.set("limit",String(options.limit??20));
  if(options.brandCursor)parameters.set("brand_cursor",options.brandCursor);if(options.licenseCursor)parameters.set("license_cursor",options.licenseCursor);if(options.checkedAt)parameters.set("checked_at",options.checkedAt);
  return apiRequest<MerchantPolicyOptionPage>(`/api/merchant/policy-options?${parameters.toString()}`);
}

export async function updateMerchantProduct(productId: string, patch: MerchantProductPatch,expectedUpdatedAt: string|undefined,idempotencyKey:string): Promise<MarketApiProduct> {
  const result=await apiRequestWithMetadata<MarketApiProduct>(`/api/merchant/products/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    headers:{"Idempotency-Key":idempotencyKey},
    body: JSON.stringify({ ...patch,expected_updated_at:expectedUpdatedAt,idempotency_key:idempotencyKey }),
  });
  if(result.idempotencyKey!==idempotencyKey||result.idempotencyReplayed===null)throw new Error("商品更新幂等回执无效，请使用同一意图重试");return result.data;
}

export async function listMerchantProductVariants(productId:string,options:{cursor?:string;limit?:number}={}):Promise<ProductVariantPage>{
  const parameters=new URLSearchParams();parameters.set("limit",String(options.limit??20));if(options.cursor)parameters.set("cursor",options.cursor);
  return apiRequest<ProductVariantPage>(`/api/merchant/products/${encodeURIComponent(productId)}/variants?${parameters.toString()}`);
}

function verifiedVariantMutation<T>(result:{readonly data:T;readonly idempotencyKey:string|null;readonly idempotencyReplayed:boolean|null},idempotencyKey:string):T{
  if(result.idempotencyKey!==idempotencyKey||result.idempotencyReplayed===null)throw new Error("商品规格幂等回执无效，请使用同一意图重试");return result.data;
}

export async function createMerchantProductVariant(productId:string,input:ProductVariantInput,idempotencyKey:string):Promise<ProductVariant>{
  const result=await apiRequestWithMetadata<ProductVariant>(`/api/merchant/products/${encodeURIComponent(productId)}/variants`, {
    method: "POST",
    headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({...input,idempotency_key:idempotencyKey}),
  });
  return verifiedVariantMutation(result,idempotencyKey);
}

export async function generateMerchantProductVariants(productId:string,input:ProductVariantGenerationInput,idempotencyKey:string):Promise<ProductVariantGenerationResult>{
  const result=await apiRequestWithMetadata<ProductVariantGenerationResult>(`/api/merchant/products/${encodeURIComponent(productId)}/variants/generate`,{method:"POST",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({...input,idempotency_key:idempotencyKey})});return verifiedVariantMutation(result,idempotencyKey);
}

export async function updateMerchantProductVariant(productId:string,variantId:string,input:ProductVariantInput,expectedUpdatedAt:string,idempotencyKey:string):Promise<ProductVariant>{
  const result=await apiRequestWithMetadata<ProductVariant>(`/api/merchant/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`, {
    method: "PATCH",
    headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({...input,expected_updated_at:expectedUpdatedAt,idempotency_key:idempotencyKey}),
  });
  return verifiedVariantMutation(result,idempotencyKey);
}

export async function deleteMerchantProductVariant(productId:string,variantId:string,expectedUpdatedAt:string,idempotencyKey:string):Promise<{id:string}>{
  const result=await apiRequestWithMetadata<{id:string}>(`/api/merchant/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`,{method:"DELETE",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({expected_updated_at:expectedUpdatedAt,idempotency_key:idempotencyKey})});return verifiedVariantMutation(result,idempotencyKey);
}

export async function createProduct(product: ProductCreateInput,idempotencyKey:string): Promise<MarketApiProduct> {
  const result=await apiRequestWithMetadata<MarketApiProduct>("/api/products", {
    method: "POST",
    headers:{"Idempotency-Key":idempotencyKey},
    body: JSON.stringify({ ...product,idempotency_key:idempotencyKey }),
  });
  if(result.idempotencyKey!==idempotencyKey||result.idempotencyReplayed===null)throw new Error("商品创建幂等回执无效，请使用同一意图重试");return result.data;
}

export async function preflightProductImport(products:ProductCreateInput[],idempotencyKey:string):Promise<ProductImportPreflight>{
  return apiRequest<ProductImportPreflight>("/api/products/import/preflight",{
    method: "POST",
    headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({items:products,idempotency_key:idempotencyKey}),
  });
}

export async function importProducts(products: ProductCreateInput[],idempotencyKey:string): Promise<ProductImportTaskResult> {
  const response=await apiRequestWithMetadata<ProductImportTaskResult>("/api/products/import", {
    method: "POST",headers:{"Idempotency-Key":idempotencyKey},body: JSON.stringify({ items: products,idempotency_key:idempotencyKey }),
  });
  if(response.idempotencyKey!==idempotencyKey||response.idempotencyReplayed===null)throw new Error("商品导入幂等回执无效，请使用同一导入意图重试");return response.data;
}

export async function getMerchantInventoryAlerts(options:{cursor?:string;limit?:number}={}): Promise<InventoryAlertResult> {
  const parameters=new URLSearchParams({limit:String(options.limit??20)});if(options.cursor)parameters.set("cursor",options.cursor);
  return apiRequest(`/api/merchant/inventory-alerts?${parameters.toString()}`);
}

export async function listMerchantInventoryMovements(options:{cursor?:string;limit?:number}={}): Promise<InventoryMovementPage> {
  const parameters=new URLSearchParams({limit:String(options.limit??20)});if(options.cursor)parameters.set("cursor",options.cursor);
  return apiRequest<InventoryMovementPage>(`/api/merchant/inventory-movements?${parameters.toString()}`);
}

export async function uploadProductImage(original: File): Promise<{ path: string; url: string }> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(original.type)) {
    throw new Error("仅支持 JPG、PNG 或 WebP 图片");
  }
  if (!original.size || original.size > 20 * 1024 * 1024) {
    throw new Error("商品图片不能超过 20 MB");
  }
  const file = await prepareProductImage(original);
  if (file.size > 6 * 1024 * 1024) {
    throw new Error("商品图片压缩后仍超过 6 MB，请换一张图片");
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("无法读取图片文件"));
    reader.readAsDataURL(file);
  });
  const dataBase64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return apiRequest<{ path: string; url: string }>("/api/products/assets", {
    method: "POST",
    body: JSON.stringify({ fileName:file.name, contentType:file.type, dataBase64 }),
  });
}
