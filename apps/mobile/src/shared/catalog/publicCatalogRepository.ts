import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { isMobileApiError, MobileApiError } from "../../platform/network/apiError.ts";
import { normalizePublicAssetOrigin, normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";
import { rememberProductPreview } from "./productPreviews.ts";
import {
  decodePublicMarketExperience,
  decodePublicProductDetail,
  decodePublicProductPage,
  decodePublicSearchPage,
} from "./publicCatalogDecoder.ts";
import type {
  PublicCatalogSearchType,
  PublicCatalogPresentationAuth,
  PublicCatalogPresentationRead,
  PublicCatalogPresentationScope,
  PublicMarketExperience,
  PublicProductDetail,
  PublicProductListItem,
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
  }): Promise<PublicCatalogPresentationRead<PublicProductPage, "none">>;
  getProductDetail(productId: string, options?: {
    readonly variantCursor?: string | null;
    readonly variantLimit?: number;
    readonly reviewCursor?: string | null;
    readonly reviewLimit?: number;
  }): Promise<PublicCatalogPresentationRead<PublicProductDetail, "none">>;
  search(input: PublicCatalogSearchInput): Promise<PublicCatalogPresentationRead<PublicSearchPage, "optional">>;
  getMarketExperience(options?: {
    readonly cursor?: string | null;
    readonly limit?: number;
    readonly expectedVersion?: Pick<PublicMarketExperience["version"], "id" | "cacheVersion">;
  }): Promise<PublicCatalogPresentationRead<PublicMarketExperience, "none">>;
}

function decodedWithTrace<T>(decode: (value: unknown) => T, payload: unknown, traceId: string | null): T {
  try {
    return decode(payload);
  } catch (error) {
    if (isMobileApiError(error) && error.traceId === null && traceId !== null) {
      throw new MobileApiError({
        kind: error.kind,
        code: error.code,
        message: error.message,
        status: error.status,
        traceId,
        retryable: error.retryable,
        details: error.details,
        cause: error,
      });
    }
    throw error;
  }
}

async function verifiedPresentationRead<T, TAuth extends PublicCatalogPresentationAuth>(
  client: MobileApiClient,
  path: string,
  auth: TAuth,
  scope: PublicCatalogPresentationScope,
  decode: (value: unknown) => T,
): Promise<PublicCatalogPresentationRead<T, TAuth>> {
  const response = await client.requestWithMetadata<unknown>(path, { auth });
  if (response.status !== 200 || response.requestId === null) {
    throw new MobileApiError({
      kind: "protocol",
      code: "PUBLIC_CATALOG_PRESENTATION_METADATA_INVALID",
      message: "公开目录读取缺少可验证的服务端元数据。",
      status: response.status,
      traceId: response.traceId,
      details: { expectedStatus: 200, requestId: response.requestId, auth, scope },
    });
  }
  return {
    value: decodedWithTrace(decode, response.data, response.traceId),
    auth,
    scope,
    clientRequestId: response.clientRequestId,
    requestId: response.requestId,
    traceId: response.traceId,
  };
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

/** Largest variant page the detail read accepts; callers that page through variants must not exceed it. */
export const PUBLIC_PRODUCT_VARIANT_PAGE_MAX = 20;

function normalizedLimit(value: number | undefined, fallback: number, maximum: number, code: string): number {
  const limit = value ?? fallback;
  if (!Number.isInteger(limit) || limit < 1 || limit > maximum) {
    throw configurationError(code, `分页数量必须是 1 到 ${maximum} 之间的整数。`);
  }
  return limit;
}

function normalizedProductDetailAssets(detail: PublicProductDetail, origin: string | null): PublicProductDetail {
  rememberProductPreview({ id: detail.product.id, name: detail.product.name, coverUrl: normalizePublicAssetUrl(detail.product.coverUrl, origin) });
  return {
    ...detail,
    product:{
      ...detail.product,
      coverUrl:normalizePublicAssetUrl(detail.product.coverUrl,origin),
      gallery:detail.product.gallery.map((assetUrl) => normalizePublicAssetUrl(assetUrl,origin) as string),
    },
    variants:{
      ...detail.variants,
      items:detail.variants.items.map((variant) => ({
        ...variant,imageUrl:normalizePublicAssetUrl(variant.imageUrl,origin),
      })),
    },
  };
}

function normalizedProductListAssets(product: PublicProductListItem, origin: string | null): PublicProductListItem {
  rememberProductPreview({ id: product.id, name: product.name, coverUrl: normalizePublicAssetUrl(product.coverUrl, origin) });
  return {
    ...product,
    coverUrl: normalizePublicAssetUrl(product.coverUrl, origin),
    gallery: product.gallery.map((assetUrl) => normalizePublicAssetUrl(assetUrl, origin) as string),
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
      const read = await verifiedPresentationRead(client, `/api/products?${parameters.toString()}`, "none", "public-product-page", (payload) => {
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
        return page;
      });
      return { ...read, value:{
        ...read.value,
        items:read.value.items.map((product) => normalizedProductListAssets(product, publicAssetOrigin)),
      } };
    },

    async getProductDetail(productIdInput, options = {}) {
      const productId = normalizedProductId(productIdInput);
      const variantLimit = normalizedLimit(options.variantLimit, PUBLIC_PRODUCT_VARIANT_PAGE_MAX, PUBLIC_PRODUCT_VARIANT_PAGE_MAX, "PUBLIC_PRODUCT_VARIANT_PAGE_LIMIT_INVALID");
      const reviewLimit = normalizedLimit(options.reviewLimit, 6, 20, "INVALID_REVIEW_LIMIT");
      const parameters = new URLSearchParams({ variantLimit:String(variantLimit),reviewLimit:String(reviewLimit) });
      if (options.variantCursor) parameters.set("variantCursor", options.variantCursor);
      if (options.reviewCursor) parameters.set("reviewCursor", options.reviewCursor);
      const read = await verifiedPresentationRead(
        client,
        `/api/products/${encodeURIComponent(productId)}/detail?${parameters.toString()}`,
        "none",
        "public-product-detail",
        (payload) => {
          const detail = decodePublicProductDetail(payload);
          const duplicateVariantIds = detail.variants.items.map((variant) => variant.id)
            .filter((id,index,ids) => ids.indexOf(id) !== index);
          const duplicateReviewIds = detail.reviews.items.map((review) => review.id)
            .filter((id, index, ids) => ids.indexOf(id) !== index);
          if (detail.product.id !== productId) {
            throw new MobileApiError({
              kind:"protocol",
              code:"PUBLIC_PRODUCT_DETAIL_TARGET_MISMATCH",
              message:"商品详情与请求目标不一致。",
              details:{ expectedProductId:productId,receivedProductId:detail.product.id },
            });
          }
          const mismatchedVariantIds = detail.variants.items
            .filter((variant) => variant.productId !== productId).map((variant) => variant.id);
          if (detail.variants.items.length > variantLimit || duplicateVariantIds.length > 0
            || mismatchedVariantIds.length > 0 || detail.variants.items.length > detail.variants.total) {
            throw new MobileApiError({
              kind:"protocol",
              code:"PUBLIC_PRODUCT_VARIANT_PAGE_INVALID",
              message:"商品规格分页超出请求边界或包含不一致记录。",
              details:{ requestedLimit:variantLimit,receivedCount:detail.variants.items.length,
                total:detail.variants.total,duplicateVariantIds,mismatchedVariantIds },
            });
          }
          if (detail.variants.nextCursor && (detail.variants.items.length === 0
            || detail.variants.nextCursor === options.variantCursor)) {
            throw new MobileApiError({
              kind:"protocol",
              code:"PUBLIC_PRODUCT_VARIANT_CURSOR_STALLED",
              message:"商品规格分页游标没有推进。",
              details:{ cursor:options.variantCursor ?? null },
            });
          }
          if (detail.reviews.items.length > reviewLimit || duplicateReviewIds.length > 0) {
            throw new MobileApiError({
              kind:"protocol",
              code:"PUBLIC_PRODUCT_REVIEW_PAGE_INVALID",
              message:"商品评价分页超出请求边界或包含重复评价。",
              details:{ requestedLimit:reviewLimit,receivedCount:detail.reviews.items.length,duplicateReviewIds },
            });
          }
          if (detail.reviews.nextCursor && (detail.reviews.items.length === 0 || detail.reviews.nextCursor === options.reviewCursor)) {
            throw new MobileApiError({
              kind:"protocol",
              code:"PUBLIC_PRODUCT_REVIEW_CURSOR_STALLED",
              message:"商品评价分页游标没有推进。",
              details:{ cursor:options.reviewCursor ?? null },
            });
          }
          return detail;
        },
      );
      return { ...read,value:normalizedProductDetailAssets(read.value,publicAssetOrigin) };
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
      const read = await verifiedPresentationRead(client, `/api/search?${parameters.toString()}`, "optional", "public-search", (payload) => {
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
        return page;
      });
      return { ...read, value:{
        ...read.value,
        items: read.value.items.map((item) => ({
          ...item,
          imageUrl: normalizePublicAssetUrl(item.imageUrl, publicAssetOrigin),
        })),
      } };
    },

    async getMarketExperience(options = {}) {
      const limit = normalizedLimit(options.limit, 20, 50, "MARKET_EXPERIENCE_INVALID");
      if (options.cursor && !options.expectedVersion) {
        throw configurationError("MARKET_EXPERIENCE_VERSION_REQUIRED", "读取更多市场栏目时必须保留首屏发布版本。");
      }
      const parameters = new URLSearchParams({ limit: String(limit) });
      if (options.cursor) parameters.set("cursor", options.cursor);
      const read = await verifiedPresentationRead(client, `/api/market/experience?${parameters.toString()}`, "none", "public-market-experience", (payload) => {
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
        return experience;
      });
      return { ...read, value:{
        ...read.value,
        items: read.value.items.map((item) => ({
          ...item,
          assetUrl: normalizePublicAssetUrl(item.assetUrl, publicAssetOrigin),
        })),
      } };
    },
  };
}
