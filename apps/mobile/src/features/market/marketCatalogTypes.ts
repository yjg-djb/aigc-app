import type { PublicReadState } from "../../shared/api/publicReadState.ts";
import type { PublicCatalogPresentationEvidence, PublicProductListItem } from "../../shared/catalog/publicCatalogTypes.ts";
import type { MarketExperienceView } from "./marketExperiencePagination.ts";

/** Pure catalogue contracts: consumers of these types must not load hooks, auth or native SDK declarations. */
export type ConnectedMarketData = {
  /** Optional legacy editorial data: the current market renders only the product catalogue. */
  readonly experience?: MarketExperienceView;
  readonly products: readonly PublicProductListItem[];
  readonly nextProductCursor: string | null;
  readonly productsCapped: boolean;
  readonly loadedProductPages?: number;
  readonly loadedProductCursors?: readonly string[];
  readonly productPresentationEvidence: PublicCatalogPresentationEvidence<"none">;
  readonly experiencePresentationEvidence?: PublicCatalogPresentationEvidence<"none">;
};
export type MarketCatalogState = { readonly status: "preview" } | PublicReadState<ConnectedMarketData>;
