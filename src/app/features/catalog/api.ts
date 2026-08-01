import { apiRequest } from "../../services/httpClient";
import type {
  MarketApiProduct,
  MerchantProductPatch,
  ProductCreateInput,
  ProductCategorySchema,
  ProductCommerceDetail,
  ProductReviewStatus,
  ProductVariant,
  ProductVariantInput,
} from "./types";

export async function listProducts(): Promise<MarketApiProduct[]> {
  return (await apiRequest<{ items: MarketApiProduct[] }>("/api/products")).items;
}

export async function listProductCategorySchemas(): Promise<ProductCategorySchema[]> {
  return (await apiRequest<{ items:ProductCategorySchema[] }>("/api/product-categories")).items;
}

export async function getProductCommerceDetail(
  productId: string,
  options: { reviewCursor?:string;reviewLimit?:number } = {},
): Promise<ProductCommerceDetail> {
  const parameters = new URLSearchParams();
  if (options.reviewCursor) parameters.set("reviewCursor",options.reviewCursor);
  if (options.reviewLimit) parameters.set("reviewLimit",String(options.reviewLimit));
  const query = parameters.size ? `?${parameters.toString()}` : "";
  return apiRequest<ProductCommerceDetail>(`/api/products/${encodeURIComponent(productId)}/detail${query}`);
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

export async function updateMerchantProduct(productId: string, patch: MerchantProductPatch): Promise<MarketApiProduct> {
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

export async function createProduct(product: ProductCreateInput): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>("/api/products", {
    method: "POST",
    body: JSON.stringify(product),
  });
}

export async function importProducts(products: ProductCreateInput[]): Promise<MarketApiProduct[]> {
  const response = await apiRequest<{ items: MarketApiProduct[]; count: number }>("/api/products/import", {
    method: "POST",
    body: JSON.stringify({ items: products, idempotency_key:crypto.randomUUID() }),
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
