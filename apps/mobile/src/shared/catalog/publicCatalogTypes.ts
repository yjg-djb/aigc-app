export type PublicCatalogResourceType = "content" | "product" | "store" | "creator";
export type PublicCatalogSearchType = "all" | PublicCatalogResourceType;

export type PublicCatalogPresentationAuth = "none" | "optional";
export type PublicCatalogPresentationScope =
  | "public-product-page"
  | "public-product-detail"
  | "public-search"
  | "public-market-experience";

export type PublicCatalogPresentationRead<T, TAuth extends PublicCatalogPresentationAuth = PublicCatalogPresentationAuth> = {
  readonly value: T;
  readonly auth: TAuth;
  readonly scope: PublicCatalogPresentationScope;
  readonly clientRequestId: string;
  readonly requestId: string;
  readonly traceId: string | null;
};

export type PublicCatalogPresentationEvidence<TAuth extends PublicCatalogPresentationAuth = PublicCatalogPresentationAuth> =
  Omit<PublicCatalogPresentationRead<unknown, TAuth>, "value">;

export type PublicStore = {
  readonly id: string;
  readonly name: string;
  readonly type: "brand" | "creator" | "merchant";
  readonly status: string;
};

export type PublicProductVariant = {
  readonly id: string;
  readonly productId: string;
  readonly name: string;
  readonly imageUrl: string | null;
  readonly attributes: Readonly<Record<string, string>>;
  readonly price: number;
  readonly priceVersion: string;
  readonly stock: number;
  readonly salePaused?: boolean;
};

export type PublicProductCustomizationRules = {
  readonly mode: "included" | "fixed" | "realtime" | "disabled";
  readonly feeMinor: number;
  readonly scope: string;
};

export type PublicProduct = {
  readonly id: string;
  readonly storeId: string | null;
  readonly name: string;
  readonly category: string;
  readonly resourceType: "product" | "template" | "element";
  readonly description: string | null;
  readonly coverUrl: string | null;
  readonly gallery: readonly string[];
  readonly basePrice: number;
  readonly currency: string;
  readonly deliveryDays: {
    readonly minimum: number;
    readonly maximum: number;
  };
  readonly afterSalesSummary: string;
  readonly shipping: {
    readonly method: string;
    readonly fee: number;
  };
  readonly priceVersion: string;
  readonly priceUpdatedAt: string;
  readonly customizable: boolean;
  readonly customizationRules?: PublicProductCustomizationRules | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly variants: readonly PublicProductVariant[];
  readonly store: PublicStore | null;
};

export type PublicProductListItem = Omit<PublicProduct, "variants"> & {
  readonly variantCount: number;
  readonly hasVariants: boolean;
};

export type PublicProductPage = {
  readonly items: readonly PublicProductListItem[];
  readonly nextCursor: string | null;
};

/** Store-declared options a buyer may choose when creating with this product (not variant dimensions). */
export type PublicProductCustomization = {
  readonly verifiedByStore: boolean;
  readonly processes: readonly string[];
  readonly options: readonly { readonly label: string; readonly options: readonly string[] }[];
};

export type PublicProductDetail = {
  /** Null when the store declares no customization boundary; older services omit it. */
  readonly customization: PublicProductCustomization | null;
  readonly product: Omit<PublicProduct, "variants">;
  readonly variants: {
    readonly total: number;
    readonly items: readonly PublicProductVariant[];
    readonly nextCursor: string | null;
  };
  readonly commerce: {
    readonly checkedAt: string;
    readonly deliveryDays: {
      readonly minimum: number;
      readonly maximum: number;
    };
    readonly afterSalesSummary: string;
    readonly shipping: {
      readonly method: string;
      readonly fee: number;
    };
    readonly priceVersion: string;
    readonly priceUpdatedAt: string;
  };
  readonly reviews: {
    readonly average: number;
    readonly total: number;
    readonly items: readonly {
      readonly id: string;
      readonly reviewerName: string;
      readonly rating: number;
      readonly body: string;
      readonly publishedAt: string;
      readonly merchantReply?: string | null;
      readonly merchantRepliedAt?: string | null;
    }[];
    readonly nextCursor: string | null;
  };
};

export type PublicSearchResult = {
  readonly type: PublicCatalogResourceType;
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly imageUrl: string | null;
  readonly badge: string;
  readonly score: number;
  readonly target: {
    readonly type: PublicCatalogResourceType;
    readonly resourceId: string;
  };
  readonly product?: {
    readonly category: string;
    readonly basePrice: number;
    readonly currency: string;
    readonly customizable: boolean;
  };
  readonly contentId?: string | null;
};

export type PublicSearchPage = {
  readonly items: readonly PublicSearchResult[];
  readonly nextCursor: string | null;
  readonly suggestions: readonly string[];
  readonly meta: {
    readonly query: string;
    readonly type: PublicCatalogSearchType;
    readonly resultCount: number;
    readonly latencyBucket: string;
    readonly authenticated: boolean;
  };
};

export type PublicMarketExperience = {
  readonly version: {
    readonly id: string;
    readonly number: number;
    readonly label: string;
    readonly cacheVersion: string;
    readonly source: "database" | "release_fallback";
  };
  readonly items: readonly {
    readonly id: string;
    readonly key: string;
    readonly type: "brand_intro" | "store" | "topic" | "section";
    readonly sortOrder: number;
    readonly storeId: string | null;
    readonly title: string;
    readonly subtitle: string;
    readonly assetUrl: string | null;
    readonly payload: Readonly<Record<string, unknown>>;
  }[];
  readonly nextCursor: string | null;
  readonly fallback: boolean;
};
