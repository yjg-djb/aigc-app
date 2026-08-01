export type DiscoverySearchType = "all" | "content" | "product" | "store" | "creator";

export type DiscoverySearchResult = {
  type: Exclude<DiscoverySearchType,"all">;
  id: string;
  title: string;
  subtitle: string;
  image_url?: string | null;
  badge: string;
  score: number;
  target: { type:Exclude<DiscoverySearchType,"all">;resource_id:string };
  product?: { category:string;base_price:number;currency:string;customizable:boolean };
  content_id?: string | null;
};

export type DiscoverySearchPage = {
  items: DiscoverySearchResult[];
  next_cursor?: string | null;
  suggestions: string[];
  meta: {
    query:string;
    type:DiscoverySearchType;
    result_count:number;
    latency_bucket:string;
    authenticated:boolean;
  };
};
