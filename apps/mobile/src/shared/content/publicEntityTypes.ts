import type { PublicSearchResult } from "../catalog/publicCatalogTypes.ts";

export type PublicEntityType = "creator" | "store";
export type PublicEntityTab = "content" | "product";
/** Store product order: 综合 (most saved), 上新, price low→high or high→low. */
export type PublicEntitySort = "popular" | "newest" | "price_asc" | "price_desc";
export const PUBLIC_ENTITY_SEARCH_MAX = 40;
export type PublicEntityProfile = {
  readonly type: PublicEntityType;
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly imageUrl: string | null;
  readonly badge: string;
  readonly creatorId: string | null;
  readonly storeId: string | null;
  readonly counts: { readonly works: number; readonly followers: number | null; readonly products: number };
  readonly viewer: { readonly following: boolean };
};
export type PublicEntityPage = {
  readonly profile: PublicEntityProfile;
  readonly items: readonly PublicSearchResult[];
  readonly nextCursor: string | null;
};
export type PublicEntityRead = {
  readonly value: PublicEntityPage;
  readonly requestId: string;
  readonly clientRequestId: string;
  readonly traceId: string | null;
};
