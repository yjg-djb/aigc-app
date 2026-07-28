import type { MarketCatalogMeta, MarketStoreType } from "../catalog/viewModel";

export type MarketStore = { id: number; name: string; type: MarketStoreType; desc: string; logo: string; tint: string; products: string };
export type MarketIp = { id: string; name: string; mark: string; theme: string; categories: string[]; storeIds: number[]; tint: string; accent: string };
export type LegacyMarketCatalogMeta = Omit<MarketCatalogMeta, "resource"> & { resource: string };
