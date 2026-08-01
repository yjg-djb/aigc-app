import type {
  MarketApiProduct,
  MerchantManufacturingProfile,
  MerchantManufacturingProfileInput,
  MerchantInventoryAlertResult,
  MerchantInventoryMovement,
  MerchantCatalogTask,
  MerchantCatalogTaskInput,
  MerchantCatalogTaskPreflight,
  MerchantProductTemplate,
  MerchantProductTemplateContext,
  MerchantProductTemplateInput,
  MerchantStore,
  MerchantStoreProfileInput,
  ProductReviewStatus,
  PlatformQueuePage,
  ProductCategorySchema,
  ProductCategorySchemaInput,
  ProductImportPreflight,
  ProductImportSourceRow,
  ProductCommerceDetail,
  ProductVariant,
  ProductVariantGenerationInput,
  ProductVariantGenerationResult,
  ProductVariantInput,
  StoreApplication,
  StoreApplicationInput,
  StoreApplicationStatus,
  StoreGovernanceEvent,
  StoreQualificationQueue,
} from "./types";
import { apiRequest } from "./client";

export async function listProducts(): Promise<MarketApiProduct[]> {
  const response = await apiRequest<{ items: MarketApiProduct[] }>("/api/products");
  return response.items;
}

export async function getProductCommerceDetail(
  productId: string,
  options: { reviewCursor?: string; reviewLimit?: number } = {},
): Promise<ProductCommerceDetail> {
  const params = new URLSearchParams();
  if (options.reviewCursor) params.set("reviewCursor", options.reviewCursor);
  if (options.reviewLimit) params.set("reviewLimit", String(options.reviewLimit));
  const query = params.size ? `?${params.toString()}` : "";
  return apiRequest<ProductCommerceDetail>(
    `/api/products/${encodeURIComponent(productId)}/detail${query}`,
  );
}

export async function listProductCategorySchemas(): Promise<ProductCategorySchema[]> {
  return (await apiRequest<{ items: ProductCategorySchema[] }>("/api/product-categories")).items;
}

export async function listAdminProductCategorySchemas(): Promise<ProductCategorySchema[]> {
  return (await apiRequest<{ items: ProductCategorySchema[] }>("/api/admin/product-categories")).items;
}

export async function createProductCategorySchema(
  input: ProductCategorySchemaInput,
): Promise<ProductCategorySchema> {
  return apiRequest<ProductCategorySchema>("/api/admin/product-categories", { method:"POST", body:JSON.stringify(input) });
}

export async function updateProductCategorySchema(
  categoryId: string,
  input: Partial<ProductCategorySchemaInput>,
): Promise<ProductCategorySchema> {
  return apiRequest<ProductCategorySchema>(`/api/admin/product-categories/${encodeURIComponent(categoryId)}`, { method:"PATCH", body:JSON.stringify(input) });
}

export async function getMerchantStore(): Promise<MerchantStore | null> {
  return (await apiRequest<{ store: MerchantStore | null }>("/api/merchant/store")).store;
}

export async function updateMerchantStoreProfile(
  input: MerchantStoreProfileInput,
): Promise<MerchantStore> {
  return (
    await apiRequest<{ store: MerchantStore }>("/api/merchant/store", {
      method: "PATCH",
      body: JSON.stringify(input),
    })
  ).store;
}

export async function getMerchantManufacturingProfile(): Promise<MerchantManufacturingProfile | null> {
  return (
    await apiRequest<{ profile: MerchantManufacturingProfile | null }>(
      "/api/merchant/manufacturing-profile",
    )
  ).profile;
}

export async function saveMerchantManufacturingProfile(
  input: MerchantManufacturingProfileInput,
): Promise<{
  profile: MerchantManufacturingProfile;
  templatesDeactivated: number;
}> {
  const response = await apiRequest<{
    profile: MerchantManufacturingProfile;
    templatesDeactivated?: number;
  }>(
    "/api/merchant/manufacturing-profile",
    { method: "PUT", body: JSON.stringify(input) },
  );
  return {
    profile: response.profile,
    templatesDeactivated: Number(response.templatesDeactivated || 0),
  };
}

export async function getMerchantProductTemplate(
  productId: string,
): Promise<MerchantProductTemplateContext> {
  return apiRequest<MerchantProductTemplateContext>(
    `/api/merchant/products/${encodeURIComponent(productId)}/template`,
  );
}

export async function saveMerchantProductTemplate(
  productId: string,
  input: MerchantProductTemplateInput,
): Promise<{
  product: MarketApiProduct;
  template: MerchantProductTemplate;
} & Omit<MerchantProductTemplateContext, "product" | "template">> {
  return apiRequest(
    `/api/merchant/products/${encodeURIComponent(productId)}/template`,
    { method: "PUT", body: JSON.stringify(input) },
  );
}

export async function getStoreApplication(): Promise<StoreApplication | null> {
  return (await apiRequest<{ store: StoreApplication | null }>("/api/store-application")).store;
}

export async function submitStoreApplication(input: StoreApplicationInput): Promise<StoreApplication> {
  return apiRequest<StoreApplication>("/api/store-application", { method: "POST", body: JSON.stringify(input) });
}

export async function listStoreGovernanceQueue(
  status: StoreApplicationStatus = "pending",
  qualification?: StoreQualificationQueue,
  options: { cursor?:string | null;limit?:number } = {},
): Promise<PlatformQueuePage<StoreApplication>> {
  const params = new URLSearchParams({ status,limit:String(options.limit ?? 20) });
  if (qualification) params.set("qualification", qualification);
  if (options.cursor) params.set("cursor",options.cursor);
  return apiRequest<PlatformQueuePage<StoreApplication>>(`/api/admin/store-applications?${params.toString()}`);
}

export async function listStoreApplications(status: StoreApplicationStatus = "pending", qualification?: StoreQualificationQueue): Promise<StoreApplication[]> {
  const items: StoreApplication[]=[];
  let cursor: string | null=null;
  for (let pageNumber=0;pageNumber < 4;pageNumber += 1) {
    const page=await listStoreGovernanceQueue(status,qualification,{ cursor,limit:50 });
    items.push(...page.items);
    if (!page.has_more || !page.next_cursor) break;
    cursor=page.next_cursor;
  }
  return items;
}

export async function getStoreGovernanceDetail(storeId: string): Promise<StoreApplication> {
  return apiRequest<StoreApplication>(`/api/admin/store-applications/${encodeURIComponent(storeId)}`);
}

export async function listStoreGovernanceHistory(
  storeId: string,
  options: { cursor?:string | null;limit?:number } = {},
): Promise<PlatformQueuePage<StoreGovernanceEvent>> {
  const params=new URLSearchParams({ limit:String(options.limit ?? 20) });
  if (options.cursor) params.set("cursor",options.cursor);
  return apiRequest<PlatformQueuePage<StoreGovernanceEvent>>(
    `/api/admin/store-applications/${encodeURIComponent(storeId)}/history?${params.toString()}`,
  );
}

export async function reviewStoreApplication(
  storeId: string,
  decision: "approve" | "reject" | "disable" | "restore",
  reason?: string,
  idempotencyKey: string = crypto.randomUUID(),
): Promise<StoreApplication> {
  return apiRequest<StoreApplication>(`/api/admin/store-applications/${encodeURIComponent(storeId)}`, {
    method: "PATCH",
    body: JSON.stringify({ decision, reason, idempotency_key:idempotencyKey }),
  });
}

export async function listProductReviews(
  status: ProductReviewStatus = "pending_review",
  options: { cursor?:string | null;limit?:number } = {},
): Promise<PlatformQueuePage<MarketApiProduct>> {
  const params=new URLSearchParams({ status,limit:String(options.limit ?? 20) });
  if (options.cursor) params.set("cursor",options.cursor);
  return apiRequest<PlatformQueuePage<MarketApiProduct>>(`/api/admin/product-reviews?${params.toString()}`);
}

export async function reviewProduct(productId: string, reviewVersionId: string, decision: "approve" | "reject", reason?: string): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>(`/api/admin/product-reviews/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    body: JSON.stringify({ review_version_id:reviewVersionId, decision, reason }),
  });
}

export async function listMerchantProducts(): Promise<MarketApiProduct[]> {
  return (await apiRequest<{ items: MarketApiProduct[] }>("/api/merchant/products")).items;
}

export async function updateMerchantProduct(
  productId: string,
  patch: Partial<Omit<MarketApiProduct, "id" | "store_id" | "created_at" | "updated_at">>,
  idempotencyKey: string,
  expectedUpdatedAt: string,
): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>(`/api/merchant/products/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    body: JSON.stringify({
      ...patch,
      expected_updated_at:expectedUpdatedAt,
      idempotency_key:idempotencyKey,
    }),
  });
}

export async function listMerchantProductVariants(productId: string): Promise<ProductVariant[]> {
  return (await apiRequest<{ items: ProductVariant[] }>(`/api/merchant/products/${encodeURIComponent(productId)}/variants`)).items;
}

export async function createMerchantProductVariant(productId: string, input: ProductVariantInput): Promise<ProductVariant> {
  return apiRequest<ProductVariant>(`/api/merchant/products/${encodeURIComponent(productId)}/variants`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function updateMerchantProductVariant(productId: string, variantId: string, input: ProductVariantInput): Promise<ProductVariant> {
  return apiRequest<ProductVariant>(`/api/merchant/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function deleteMerchantProductVariant(productId: string, variantId: string): Promise<void> {
  await apiRequest(`/api/merchant/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`, { method: "DELETE" });
}

export async function generateMerchantProductVariants(
  productId: string,
  input: ProductVariantGenerationInput,
): Promise<ProductVariantGenerationResult> {
  return apiRequest<ProductVariantGenerationResult>(
    `/api/merchant/products/${encodeURIComponent(productId)}/variants/generate`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export async function listMerchantCatalogTasks(): Promise<MerchantCatalogTask[]> {
  return (await apiRequest<{ items: MerchantCatalogTask[] }>("/api/merchant/catalog-tasks")).items;
}

export async function preflightMerchantCatalogTask(
  input: MerchantCatalogTaskInput,
): Promise<MerchantCatalogTaskPreflight> {
  return apiRequest<MerchantCatalogTaskPreflight>("/api/merchant/catalog-tasks/preflight", {
    method:"POST",
    body:JSON.stringify(input),
  });
}

export async function createMerchantCatalogTask(
  input: MerchantCatalogTaskInput,
  idempotencyKey: string,
): Promise<MerchantCatalogTask> {
  return apiRequest<MerchantCatalogTask>("/api/merchant/catalog-tasks", {
    method:"POST",
    body:JSON.stringify({ ...input, idempotency_key:idempotencyKey }),
  });
}

export async function rollbackMerchantCatalogTask(taskId: string): Promise<MerchantCatalogTask> {
  return apiRequest<MerchantCatalogTask>(`/api/merchant/catalog-tasks/${encodeURIComponent(taskId)}/rollback`, {
    method:"POST",
  });
}

export async function getMerchantInventoryAlerts(): Promise<MerchantInventoryAlertResult> {
  return apiRequest<MerchantInventoryAlertResult>("/api/merchant/inventory-alerts");
}

export async function listMerchantInventoryMovements(limit = 100): Promise<MerchantInventoryMovement[]> {
  return (await apiRequest<{ items: MerchantInventoryMovement[] }>(`/api/merchant/inventory-movements?limit=${limit}`)).items;
}

export async function createProduct(
  product: Omit<MarketApiProduct, "id" | "created_at">,
  idempotencyKey: string,
): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>("/api/products", {
    method: "POST",
    body: JSON.stringify({ ...product, idempotency_key:idempotencyKey }),
  });
}

export async function preflightProductImport(
  rows: ProductImportSourceRow[],
  sourceFormat: "json" | "csv" | "manual",
): Promise<ProductImportPreflight> {
  return apiRequest<ProductImportPreflight>("/api/products/import/preflight", {
    method:"POST",
    body:JSON.stringify({ items:rows, source_format:sourceFormat }),
  });
}

export async function importProducts(
  rows: ProductImportSourceRow[],
  sourceFormat: "json" | "csv" | "manual",
  idempotencyKey: string,
): Promise<MerchantCatalogTask> {
  return apiRequest<MerchantCatalogTask>("/api/products/import", {
    method: "POST",
    body: JSON.stringify({ items:rows, source_format:sourceFormat, idempotency_key:idempotencyKey }),
  });
}

export async function uploadProductImage(file: File): Promise<{ path: string; url: string }> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("仅支持 JPG、PNG 或 WebP 图片");
  }
  if (!file.size || file.size > 6 * 1024 * 1024) {
    throw new Error("商品图片不能超过 6 MB");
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
