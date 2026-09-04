import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { normalizePublicAssetOrigin, normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";
import {
  decodePublicMarketExperience,
  decodePublicProductDetail,
  decodePublicProductPage,
  decodePublicSearchPage,
} from "./publicCatalogDecoder.ts";
import type {
  PublicCatalogSearchType,
  PublicMarketExperience,
  PublicProduct,
  PublicProductDetail,
  PublicProductPage,
  PublicSearchPage,
} from "./publicCatalogTypes.ts";

const PRODUCT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SEARCH_TYPES = new Set<PublicCatalogSearchType>(["all", "content", "product", "store", "creator"]);

export type PublicCatalogSearchInput = {
  readonly query: string;
  readonly type?: PublicCatalogSearchType;
  readonly cursor?: string | null;
  readonly limit?: number;
};

export type CreatePublicCatalogRepositoryOptions = {
  readonly publicAssetOrigin?: string;
};

export interface PublicCatalogRepository {
  listProductPage(options?: {
    readonly cursor?: string | null;
    readonly limit?: number;
  }): Promise<PublicProductPage>;
  getProductDetail(productId: string, options?: {
    readonly reviewCursor?: string | null;
    readonly reviewLimit?: number;
  }): Promise<PublicProductDetail>;
  search(input: PublicCatalogSearchInput): Promise<PublicSearchPage>;
  getMarketExperience(options?: {
    readonly cursor?: string | null;
    readonly limit?: number;
    readonly expectedVersion?: Pick<PublicMarketExperience["version"], "id" | "cacheVersion">;
  }): Promise<PublicMarketExperience>;
}

function configurationError(code: string, message: string): MobileApiError {
  return new MobileApiError({ kind: "configuration", code, message });
}

function normalizedProductId(value: string): string {
  const productId = value.trim().toLowerCase();
  if (!PRODUCT_ID.test(productId)) throw configurationError("INVALID_RESOURCE_ID", "商品标识无效。");
  return productId;
}

function normalizedSearchQuery(value: string): string {
  const query = value.normalize("NFKC").replace(/\s+/gu, " ").trim();
  const hasControlCharacter = [...query].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 31 || code === 127;
  });
  if (!query || query.length > 80 || hasControlCharacter) {
    throw configurationError("DISCOVERY_SEARCH_QUERY_INVALID", "搜索关键词需要填写 1 到 80 个字符。");
  }
  return query;
}

function normalizedLimit(value: number | undefined, fallback: number, maximum: number, code: string): number {
  const limit = value ?? fallback;
  if (!Number.isInteger(limit) || limit < 1 || limit > maximum) {
    throw configurationError(code, `分页数量必须是 1 到 ${maximum} 之间的整数。`);
  }
  return limit;
}

function normalizedProductAssets(product: PublicProduct, origin: string | null): PublicProduct {
  return {
    ...product,
    coverUrl: normalizePublicAssetUrl(product.coverUrl, origin),
    gallery: product.gallery.map((assetUrl) => normalizePublicAssetUrl(assetUrl, origin) as string),
    variants: product.variants.map((variant) => ({
      ...variant,
      imageUrl: normalizePublicAssetUrl(variant.imageUrl, origin),
    })),
  };
}

export function createPublicCatalogRepository(
  client: MobileApiClient,
  options: CreatePublicCatalogRepositoryOptions = {},
): PublicCatalogRepository {
  const publicAssetOrigin = normalizePublicAssetOrigin(options.publicAssetOrigin);
  return {
    async listProductPage(options = {}) {
      const limit = normalizedLimit(options.limit, 20, 50, "PUBLIC_PRODUCT_PAGE_LIMIT_INVALID");
      const parameters = new URLSearchParams({ limit:String(limit) });
      if (options.cursor) parameters.set("cursor",options.cursor);
      const payload = await client.request<unknown>(`/api/products?${parameters.toString()}`, { auth: "none" });
      const page = decodePublicProductPage(payload);
      const duplicateIds = page.items.map((product) => product.id)
        .filter((id, index, ids) => ids.indexOf(id) !== index);
      if (page.items.length > limit || duplicateIds.length > 0) {
        throw new MobileApiError({
          kind:"protocol",
          code:"PUBLIC_PRODUCT_PAGE_INVALID",
          message:"商品目录分页结果超出请求边界或包含重复商品。",
          details:{ requestedLimit:limit,receivedCount:page.items.length,duplicateIds },
        });
      }
      if (page.nextCursor && (page.items.length === 0 || page.nextCursor === options.cursor)) {
        throw new MobileApiError({
          kind:"protocol",
          code:"PUBLIC_PRODUCT_PAGE_CURSOR_STALLED",
          message:"商品目录分页游标没有推进，已停止继续读取。",
          details:{ cursor:options.cursor ?? null },
        });
      }
      return {
        ...page,
        items:page.items.map((product) => normalizedProductAssets(product, publicAssetOrigin)),
      };
    },

    async getProductDetail(productIdInput, options = {}) {
      const productId = normalizedProductId(productIdInput);
      const reviewLimit = normalizedLimit(options.reviewLimit, 6, 20, "INVALID_REVIEW_LIMIT");
      const parameters = new URLSearchParams({ reviewLimit: String(reviewLimit) });
      if (options.reviewCursor) parameters.set("reviewCursor", options.reviewCursor);
      const payload = await client.request<unknown>(
        `/api/products/${encodeURIComponent(productId)}/detail?${parameters.toString()}`,
        { auth: "none" },
      );
      const detail = decodePublicProductDetail(payload);
      return { ...detail, product: normalizedProductAssets(detail.product, publicAssetOrigin) };
    },

    async search(input) {
      const query = normalizedSearchQuery(input.query);
      const type = input.type ?? "all";
      if (!SEARCH_TYPES.has(type)) {
        throw configurationError("DISCOVERY_SEARCH_TYPE_INVALID", "搜索类型不正确。");
      }
      const limit = normalizedLimit(input.limit, 12, 20, "DISCOVERY_SEARCH_METRICS_INVALID");
      const parameters = new URLSearchParams({ q: query, type, limit: String(limit) });
      if (input.cursor) parameters.set("cursor", input.cursor);
      const payload = await client.request<unknown>(`/api/search?${parameters.toString()}`, { auth: "optional" });
      const page = decodePublicSearchPage(payload);
      if (page.meta.query !== query || page.meta.type !== type) {
        throw new MobileApiError({
          kind: "protocol",
          code: "DISCOVERY_SEARCH_SCOPE_MISMATCH",
          message: "搜索结果不属于当前关键词或筛选范围。",
          details: { expectedQuery:query,expectedType:type,receivedQuery:page.meta.query,receivedType:page.meta.type },
        });
      }
      if (page.nextCursor && (page.items.length === 0 || page.nextCursor === input.cursor)) {
        throw new MobileApiError({
          kind: "protocol",
          code: "DISCOVERY_SEARCH_CURSOR_STALLED",
          message: "搜索分页游标没有推进，已停止继续读取。",
          details: { cursor:input.cursor ?? null },
        });
      }
      const keys = page.items.map((item) => `${item.type}:${item.id}`);
      const duplicateKeys = keys.filter((key, index) => keys.indexOf(key) !== index);
      const duplicateSuggestions = page.suggestions.filter((suggestion, index) => page.suggestions.indexOf(suggestion) !== index);
      if (
        page.items.length > limit
        || page.meta.resultCount !== page.items.length
        || duplicateKeys.length > 0
        || page.suggestions.length > 5
        || duplicateSuggestions.length > 0
      ) {
        throw new MobileApiError({
          kind: "protocol",
          code: "DISCOVERY_SEARCH_PAGE_INVALID",
          message: "搜索分页结果超出请求边界或包含不一致记录。",
          details: {
            requestedLimit: limit,
            receivedCount: page.items.length,
            reportedCount: page.meta.resultCount,
            duplicateKeys,
            suggestionCount: page.suggestions.length,
            duplicateSuggestions,
          },
        });
      }
      return {
        ...page,
        items: page.items.map((item) => ({
          ...item,
          imageUrl: normalizePublicAssetUrl(item.imageUrl, publicAssetOrigin),
        })),
      };
    },

    async getMarketExperience(options = {}) {
      const limit = normalizedLimit(options.limit, 20, 50, "MARKET_EXPERIENCE_INVALID");
      if (options.cursor && !options.expectedVersion) {
        throw configurationError("MARKET_EXPERIENCE_VERSION_REQUIRED", "读取更多市场栏目时必须保留首屏发布版本。");
      }
      const parameters = new URLSearchParams({ limit: String(limit) });
      if (options.cursor) parameters.set("cursor", options.cursor);
      const payload = await client.request<unknown>(`/api/market/experience?${parameters.toString()}`, { auth: "none" });
      const experience = decodePublicMarketExperience(payload);
      if (options.expectedVersion && (experience.version.id !== options.expectedVersion.id
        || experience.version.cacheVersion !== options.expectedVersion.cacheVersion)) {
        throw new MobileApiError({
          kind:"protocol",
          code:"MARKET_EXPERIENCE_VERSION_MISMATCH",
          message:"市场发布版本已变化，请重新读取。",
          details:{ expected:options.expectedVersion,received:{
            id:experience.version.id,cacheVersion:experience.version.cacheVersion,
          } },
        });
      }
      if (experience.nextCursor && (experience.items.length === 0 || experience.nextCursor === options.cursor)) {
        throw new MobileApiError({
          kind:"protocol",
          code:"MARKET_EXPERIENCE_CURSOR_STALLED",
          message:"市场栏目分页游标没有推进，已停止继续读取。",
          details:{ cursor:options.cursor ?? null },
        });
      }
      const duplicateIds = experience.items.map((item) => item.id)
        .filter((id, index, ids) => ids.indexOf(id) !== index);
      const duplicateKeys = experience.items.map((item) => item.key)
        .filter((key, index, keys) => keys.indexOf(key) !== index);
      if (experience.items.length > limit || duplicateIds.length > 0 || duplicateKeys.length > 0) {
        throw new MobileApiError({
          kind:"protocol",
          code:"MARKET_EXPERIENCE_PAGE_INVALID",
          message:"市场栏目分页结果超出请求边界或包含重复栏目。",
          details:{ requestedLimit:limit,receivedCount:experience.items.length,duplicateIds,duplicateKeys },
        });
      }
      return {
        ...experience,
        items: experience.items.map((item) => ({
          ...item,
          assetUrl: normalizePublicAssetUrl(item.assetUrl, publicAssetOrigin),
        })),
      };
    },
  };
}
