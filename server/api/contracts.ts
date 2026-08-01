export type ApiAccess = "public" | "user" | "merchant" | "admin";
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiContract {
  readonly method: HttpMethod;
  readonly path: string;
  readonly access: ApiAccess;
  readonly successStatus: number;
  readonly successShape: string;
}

export const API_CONTRACT_VERSION = "2026-08-02-b6";

export const apiContracts: readonly ApiContract[] = [
  { method:"GET",path:"/api/health",access:"public",successStatus:200,successShape:"HealthSnapshot" },
  { method:"GET",path:"/api/health/ready",access:"public",successStatus:200,successShape:"ReadinessSnapshot" },
  { method:"GET",path:"/api/products",access:"public",successStatus:200,successShape:"{ items: Product[] }" },
  { method:"GET",path:"/api/product-categories",access:"public",successStatus:200,successShape:"{ items: ProductCategorySchema[] }" },
  { method:"GET",path:"/api/products/:productId/detail",access:"public",successStatus:200,successShape:"ProductCommerceDetail" },
  { method:"GET",path:"/api/search",access:"public",successStatus:200,successShape:"DiscoverySearchPage" },
  { method:"GET",path:"/api/market/experience",access:"public",successStatus:200,successShape:"PublicMarketExperience" },
  { method:"GET",path:"/api/account",access:"user",successStatus:200,successShape:"AccountCenter" },
  { method:"PATCH",path:"/api/account/profile",access:"user",successStatus:200,successShape:"AccountProfile" },
  { method:"GET",path:"/api/account/preferences",access:"user",successStatus:200,successShape:"AccountPreferences" },
  { method:"PATCH",path:"/api/account/preferences",access:"user",successStatus:200,successShape:"AccountPreferences" },
  { method:"POST",path:"/api/account/exports",access:"user",successStatus:202,successShape:"AccountDataExport" },
  { method:"POST",path:"/api/account/exports/:exportId/download",access:"user",successStatus:200,successShape:"AccountExportDownload" },
  { method:"POST",path:"/api/account/deletion",access:"user",successStatus:202,successShape:"AccountDeletionRequest" },
  { method:"DELETE",path:"/api/account/deletion/:requestId",access:"user",successStatus:200,successShape:"AccountDeletionRequest" },
  { method:"POST",path:"/api/products",access:"merchant",successStatus:201,successShape:"Product" },
  { method:"POST",path:"/api/products/assets",access:"merchant",successStatus:201,successShape:"StoredAsset" },
  { method:"POST",path:"/api/products/import/preflight",access:"merchant",successStatus:200,successShape:"CatalogTaskPreflight" },
  { method:"POST",path:"/api/products/import",access:"merchant",successStatus:202,successShape:"ProductImportTaskResult" },
  { method:"GET",path:"/api/merchant/store",access:"merchant",successStatus:200,successShape:"{ store: Store }" },
  { method:"PATCH",path:"/api/merchant/store",access:"merchant",successStatus:200,successShape:"{ store: Store }" },
  { method:"GET",path:"/api/merchant/manufacturing-profile",access:"merchant",successStatus:200,successShape:"{ profile: ManufacturingProfile | null }" },
  { method:"PUT",path:"/api/merchant/manufacturing-profile",access:"merchant",successStatus:200,successShape:"ManufacturingProfileResult" },
  { method:"GET",path:"/api/merchant/catalog-tasks",access:"merchant",successStatus:200,successShape:"{ items: CatalogTask[] }" },
  { method:"POST",path:"/api/merchant/catalog-tasks/preflight",access:"merchant",successStatus:200,successShape:"CatalogTaskPreflight" },
  { method:"POST",path:"/api/merchant/catalog-tasks",access:"merchant",successStatus:202,successShape:"CatalogTask" },
  { method:"POST",path:"/api/merchant/catalog-tasks/:taskId/rollback",access:"merchant",successStatus:200,successShape:"CatalogTask" },
  { method:"GET",path:"/api/merchant/inventory-alerts",access:"merchant",successStatus:200,successShape:"InventoryAlertResult" },
  { method:"GET",path:"/api/merchant/inventory-movements",access:"merchant",successStatus:200,successShape:"{ items: InventoryMovement[] }" },
  { method:"GET",path:"/api/merchant/products",access:"merchant",successStatus:200,successShape:"{ items: Product[] }" },
  { method:"PATCH",path:"/api/merchant/products/:productId",access:"merchant",successStatus:200,successShape:"Product" },
  { method:"GET",path:"/api/merchant/products/:productId/variants",access:"merchant",successStatus:200,successShape:"{ items: Variant[] }" },
  { method:"POST",path:"/api/merchant/products/:productId/variants",access:"merchant",successStatus:201,successShape:"Variant" },
  { method:"POST",path:"/api/merchant/products/:productId/variants/generate",access:"merchant",successStatus:201,successShape:"{ items: Variant[]; skipped: number }" },
  { method:"PATCH",path:"/api/merchant/products/:productId/variants/:variantId",access:"merchant",successStatus:200,successShape:"Variant" },
  { method:"DELETE",path:"/api/merchant/products/:productId/variants/:variantId",access:"merchant",successStatus:200,successShape:"MutationResult" },
  { method:"GET",path:"/api/merchant/products/:productId/template",access:"merchant",successStatus:200,successShape:"ProductTemplateContext" },
  { method:"PUT",path:"/api/merchant/products/:productId/template",access:"merchant",successStatus:200,successShape:"ProductTemplateContext" },
  { method:"GET",path:"/api/admin/product-reviews",access:"admin",successStatus:200,successShape:"{ items: Product[] }" },
  { method:"POST",path:"/api/admin/product-reviews/batch",access:"admin",successStatus:200,successShape:"ProductReviewBatch" },
  { method:"PATCH",path:"/api/admin/product-reviews/:productId",access:"admin",successStatus:200,successShape:"Product" },
  { method:"GET",path:"/api/creations",access:"user",successStatus:200,successShape:"{ items: Creation[] }" },
  { method:"POST",path:"/api/creations",access:"user",successStatus:201,successShape:"Creation" },
  { method:"GET",path:"/api/creations/:creationId",access:"user",successStatus:200,successShape:"Creation" },
  { method:"GET",path:"/api/favorites",access:"user",successStatus:200,successShape:"{ items: Favorite[] }" },
  { method:"POST",path:"/api/favorites",access:"user",successStatus:201,successShape:"Favorite" },
  { method:"DELETE",path:"/api/favorites/:productId",access:"user",successStatus:200,successShape:"MutationResult" },
  { method:"GET",path:"/api/cart",access:"user",successStatus:200,successShape:"{ items: CartItem[] }" },
  { method:"POST",path:"/api/cart",access:"user",successStatus:201,successShape:"CartItem" },
  { method:"PATCH",path:"/api/cart/:itemId",access:"user",successStatus:200,successShape:"CartItem" },
  { method:"DELETE",path:"/api/cart/:itemId",access:"user",successStatus:200,successShape:"MutationResult" },
  { method:"DELETE",path:"/api/cart/product/:productId",access:"user",successStatus:200,successShape:"MutationResult" },
  { method:"GET",path:"/api/addresses",access:"user",successStatus:200,successShape:"{ items: Address[] }" },
  { method:"POST",path:"/api/addresses",access:"user",successStatus:201,successShape:"Address" },
  { method:"GET",path:"/api/orders",access:"user",successStatus:200,successShape:"{ items: Order[] }" },
  { method:"POST",path:"/api/orders",access:"user",successStatus:201,successShape:"Order" },
  { method:"GET",path:"/api/merchant/orders",access:"merchant",successStatus:200,successShape:"{ items: Order[] }" },
  { method:"PATCH",path:"/api/merchant/orders/:fulfillmentId",access:"merchant",successStatus:200,successShape:"Fulfillment" },
  { method:"GET",path:"/api/admin/orders",access:"admin",successStatus:200,successShape:"{ items: Order[] }" },
  { method:"PATCH",path:"/api/admin/orders/:orderId",access:"admin",successStatus:200,successShape:"Order" },
  { method:"GET",path:"/api/notifications",access:"user",successStatus:200,successShape:"{ items: Notification[] }" },
  { method:"PATCH",path:"/api/notifications/read",access:"user",successStatus:200,successShape:"MutationResult" },
  { method:"GET",path:"/api/store-application",access:"user",successStatus:200,successShape:"StoreApplication" },
  { method:"POST",path:"/api/store-application",access:"user",successStatus:201,successShape:"StoreApplication" },
  { method:"GET",path:"/api/admin/store-applications",access:"admin",successStatus:200,successShape:"{ items: Store[] }" },
  { method:"GET",path:"/api/admin/store-applications/:storeId",access:"admin",successStatus:200,successShape:"Store" },
  { method:"GET",path:"/api/admin/store-applications/:storeId/history",access:"admin",successStatus:200,successShape:"{ items: StoreGovernanceEvent[] }" },
  { method:"PATCH",path:"/api/admin/store-applications/:storeId/qualification",access:"admin",successStatus:200,successShape:"Store" },
  { method:"PATCH",path:"/api/admin/store-applications/:storeId",access:"admin",successStatus:200,successShape:"Store" },
  { method:"GET",path:"/api/ai/budget",access:"user",successStatus:200,successShape:"GenerationBudget" },
  { method:"GET",path:"/api/ai/templates/recent",access:"user",successStatus:200,successShape:"{ items: CreativeTemplateUsage[] }" },
  { method:"POST",path:"/api/ai/templates/recent",access:"user",successStatus:200,successShape:"CreativeTemplateUsage" },
  { method:"POST",path:"/api/ai/design/context",access:"user",successStatus:200,successShape:"DesignContext" },
  { method:"POST",path:"/api/ai/design/sessions",access:"user",successStatus:201,successShape:"DesignSession" },
  { method:"GET",path:"/api/ai/design/sessions/:sessionId",access:"user",successStatus:200,successShape:"DesignSession" },
  { method:"POST",path:"/api/ai/design/sessions/:sessionId/intent",access:"user",successStatus:200,successShape:"DesignSession" },
  { method:"POST",path:"/api/ai/design/sessions/:sessionId/strategies",access:"user",successStatus:200,successShape:"DesignSession" },
  { method:"POST",path:"/api/ai/design/sessions/:sessionId/generate",access:"user",successStatus:202,successShape:"GenerationJob" },
  { method:"POST",path:"/api/ai/design/sessions/:sessionId/retry",access:"user",successStatus:202,successShape:"GenerationJob" },
  { method:"POST",path:"/api/ai/design/sessions/:sessionId/cancel",access:"user",successStatus:200,successShape:"DesignSession" },
  { method:"POST",path:"/api/ai/design/sessions/:sessionId/apply",access:"user",successStatus:200,successShape:"DesignSession" },
  { method:"POST",path:"/api/ai/design/sessions/:sessionId/reset",access:"user",successStatus:200,successShape:"DesignSession" },
  { method:"POST",path:"/api/ai/display/sessions",access:"user",successStatus:202,successShape:"DisplayGenerationSession" },
  { method:"GET",path:"/api/ai/display/sessions/latest",access:"user",successStatus:200,successShape:"DisplayGenerationSession | null" },
  { method:"GET",path:"/api/ai/display/sessions/:sessionId",access:"user",successStatus:200,successShape:"DisplayGenerationSession" },
  { method:"POST",path:"/api/ai/display/sessions/:sessionId/angles/:angle",access:"user",successStatus:202,successShape:"DisplayGenerationSession" },
  { method:"POST",path:"/api/ai/display/sessions/:sessionId/cancel",access:"user",successStatus:200,successShape:"DisplayGenerationSession" },
  { method:"GET",path:"/api/ai/generations/:generationId",access:"user",successStatus:200,successShape:"GenerationJob" },
  { method:"POST",path:"/api/ai/generations/:generationId/cancel",access:"user",successStatus:200,successShape:"GenerationJob" },
  { method:"POST",path:"/api/ai/orchestrate",access:"user",successStatus:200,successShape:"DesignGuide | GenerationJob" },
  { method:"POST",path:"/api/ai/generations",access:"user",successStatus:202,successShape:"GenerationJob" },
  { method:"POST",path:"/api/ai/scenes",access:"user",successStatus:202,successShape:"GenerationJob" },
  { method:"GET",path:"/api/admin/operations/ai",access:"admin",successStatus:200,successShape:"AiOperationsDashboard" },
  { method:"PATCH",path:"/api/admin/operations/ai/tasks/:taskId",access:"admin",successStatus:200,successShape:"AiManualTask" },
];

export function assertUniqueApiContracts(contracts: readonly ApiContract[]): void {
  const keys = new Set<string>();
  for (const contract of contracts) {
    const key = `${contract.method} ${contract.path}`;
    if (keys.has(key)) throw new Error(`Duplicate API contract: ${key}`);
    keys.add(key);
  }
}
