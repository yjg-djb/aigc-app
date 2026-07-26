import type {
  MarketApiProduct,
  MerchantManufacturingProfile,
  MerchantManufacturingProfileInput,
  MerchantProductTemplate,
  MerchantProductTemplateContext,
  MerchantProductTemplateInput,
  MerchantStore,
  ProductReviewStatus,
  ProductVariant,
  ProductVariantInput,
  StoreApplication,
  StoreApplicationInput,
  StoreApplicationStatus,
} from "./types";
import { apiRequest } from "./client";

export async function listProducts(): Promise<MarketApiProduct[]> {
  const response = await apiRequest<{ items: MarketApiProduct[] }>("/api/products");
  return response.items;
}

export async function getMerchantStore(): Promise<MerchantStore> {
  return (await apiRequest<{ store: MerchantStore }>("/api/merchant/store")).store;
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
}> {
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

export async function listStoreApplications(status?: StoreApplicationStatus): Promise<StoreApplication[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  return (await apiRequest<{ items: StoreApplication[] }>(`/api/admin/store-applications${query}`)).items;
}

export async function reviewStoreApplication(storeId: string, decision: "approve" | "reject", reason?: string): Promise<StoreApplication> {
  return apiRequest<StoreApplication>(`/api/admin/store-applications/${encodeURIComponent(storeId)}`, {
    method: "PATCH",
    body: JSON.stringify({ decision, reason }),
  });
}

export async function listProductReviews(status: ProductReviewStatus = "pending_review"): Promise<MarketApiProduct[]> {
  return (await apiRequest<{ items: MarketApiProduct[] }>(`/api/admin/product-reviews?status=${encodeURIComponent(status)}`)).items;
}

export async function reviewProduct(productId: string, decision: "approve" | "reject", reason?: string): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>(`/api/admin/product-reviews/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    body: JSON.stringify({ decision, reason }),
  });
}

export async function listMerchantProducts(): Promise<MarketApiProduct[]> {
  return (await apiRequest<{ items: MarketApiProduct[] }>("/api/merchant/products")).items;
}

export async function updateMerchantProduct(productId: string, patch: Partial<Omit<MarketApiProduct, "id" | "store_id" | "created_at" | "updated_at">>): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>(`/api/merchant/products/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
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

export async function createProduct(product: Omit<MarketApiProduct, "id" | "created_at">): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>("/api/products", {
    method: "POST",
    body: JSON.stringify(product),
  });
}

export async function importProducts(products: Array<Omit<MarketApiProduct, "id" | "created_at">>): Promise<MarketApiProduct[]> {
  const response = await apiRequest<{ items: MarketApiProduct[]; count: number }>("/api/products/import", {
    method: "POST",
    body: JSON.stringify({ items: products }),
  });
  return response.items;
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
