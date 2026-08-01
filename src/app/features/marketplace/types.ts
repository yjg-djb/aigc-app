import type { MarketCatalogMeta, MarketStoreType } from "../catalog/viewModel";

export type MarketExperienceItem = {
  id:string;
  item_key:string;
  item_type:"brand_intro" | "store" | "topic" | "section";
  sort_order:number;
  store_id:string | null;
  title:string;
  subtitle:string;
  asset_url:string | null;
  payload:Record<string,unknown>;
};

export type PublicMarketExperience = {
  version:{
    id:string;version_no:number;label:string;status:"published";cache_version:string;
    layout:Record<string,unknown>;effective_from:string;effective_until:string | null;
    published_at:string | null;source:"database" | "release_fallback";
  };
  items:MarketExperienceItem[];
  next_cursor:string | null;
  fallback:boolean;
};

export type MarketStore = { id: string | number; name: string; type: MarketStoreType; desc: string; logo: string; tint: string; products: string };
export type MarketIp = { id: string; name: string; mark: string; theme: string; categories: string[]; storeIds: Array<string | number>; tint: string; accent: string };
export type LegacyMarketCatalogMeta = Omit<MarketCatalogMeta, "resource"> & { resource: string };
