import type { ProductItem } from "../features/catalog/viewModel";
import type { CreatedProductPayload } from "../features/creation/types";
import type { ShareItem } from "../features/discover/DiscoverPage";
import type { DisplayOrder } from "../utils/commerce";

export type MainTab = "discover" | "create" | "studio" | "market" | "profile";
export type SubView = "aiResults" | "productionCheck" | "productDetail" | "createdProduct" | "orderDetail" | "contentDetail" | "creatorDetail" | "checkout";
export type MarketWorkspace =
  | "browse"
  | "merchant-apply"
  | "merchant-products"
  | "merchant-orders"
  | "merchant-settlements"
  | "admin-stores"
  | "admin-products"
  | "admin-orders"
  | "admin-platform";

export type CheckoutPayload = { items: ProductItem[]; source?: string };

export type SubViewPayloadMap = {
  aiResults: CreatedProductPayload;
  productionCheck: null;
  productDetail: ProductItem;
  createdProduct: CreatedProductPayload;
  orderDetail: DisplayOrder;
  contentDetail: ShareItem;
  creatorDetail: ShareItem;
  checkout: CheckoutPayload;
};

export type SubEntry<V extends SubView = SubView> = {
  [K in V]: { view: K; data: SubViewPayloadMap[K]; originTab: MainTab };
}[V];

export type AppRoute =
  | { kind: "main"; tab: MainTab; profileSection: number }
  | { kind: "workspace"; workspace: Exclude<MarketWorkspace, "browse"> }
  | { kind: "sub"; view: SubView; id: string };

const MAIN_TABS = new Set<MainTab>(["discover", "create", "studio", "market", "profile"]);

export function pathForMainTab(tab: MainTab, profileSection = 0): string {
  if (tab === "profile" && profileSection === 1) return "/profile/orders";
  return `/${tab}`;
}

const MARKET_WORKSPACE_PATHS: Record<Exclude<MarketWorkspace, "browse">, string> = {
  "merchant-apply":"/merchant/apply",
  "merchant-products":"/merchant/products",
  "merchant-orders":"/merchant/orders",
  "merchant-settlements":"/merchant/settlements",
  "admin-stores":"/admin/stores",
  "admin-products":"/admin/products",
  "admin-orders":"/admin/orders",
  "admin-platform":"/admin/platform",
};

export function pathForMarketWorkspace(workspace: MarketWorkspace): string {
  return workspace === "browse" ? "/market" : MARKET_WORKSPACE_PATHS[workspace];
}

function stableIdForEntry(entry: SubEntry): string {
  switch (entry.view) {
    case "aiResults":
    case "createdProduct":
      return String(entry.data.item.remoteId ?? entry.data.item.id);
    case "productDetail":
      return String(entry.data.remoteId ?? entry.data.id);
    case "orderDetail":
      return entry.data.remoteId ?? entry.data.id;
    case "contentDetail":
      return entry.data.id;
    case "creatorDetail":
      return entry.data.creator;
    case "productionCheck":
      return "current";
    case "checkout":
      return globalThis.crypto?.randomUUID?.() ?? `draft-${Math.random().toString(36).slice(2)}`;
  }
}

export function pathForSubEntry(entry: SubEntry): string {
  const id = encodeURIComponent(stableIdForEntry(entry));
  switch (entry.view) {
    case "aiResults": return `/create/results/${id}`;
    case "productionCheck": return "/studio/production-check";
    case "productDetail": return `/products/${id}`;
    case "createdProduct": return `/creations/${id}`;
    case "orderDetail": return `/orders/${id}`;
    case "contentDetail": return `/content/${id}`;
    case "creatorDetail": return `/creators/${id}`;
    case "checkout": return `/checkout/${id}`;
  }
}

export function parseAppRoute(pathname: string): AppRoute {
  const segments = pathname.split("/").filter(Boolean).map(segment => decodeURIComponent(segment));
  if (segments.length === 0) return { kind:"main", tab:"discover", profileSection:0 };
  const workspacePath = `/${segments.join("/")}`;
  const workspace = Object.entries(MARKET_WORKSPACE_PATHS)
    .find(([, path]) => path === workspacePath)?.[0] as Exclude<MarketWorkspace, "browse"> | undefined;
  if (workspace) return { kind:"workspace", workspace };
  if (MAIN_TABS.has(segments[0] as MainTab)) {
    const tab = segments[0] as MainTab;
    if (tab === "studio" && segments[1] === "production-check") return { kind:"sub", view:"productionCheck", id:"current" };
    if (tab === "create" && segments[1] === "results" && segments[2]) return { kind:"sub", view:"aiResults", id:segments[2] };
    return { kind:"main", tab, profileSection:tab === "profile" && segments[1] === "orders" ? 1 : 0 };
  }
  const [root, id] = segments;
  if (!id) return { kind:"main", tab:"discover", profileSection:0 };
  const views: Record<string, SubView> = {
    products:"productDetail",
    creations:"createdProduct",
    orders:"orderDetail",
    content:"contentDetail",
    creators:"creatorDetail",
    checkout:"checkout",
  };
  const view = views[root];
  return view ? { kind:"sub", view, id } : { kind:"main", tab:"discover", profileSection:0 };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

function isProductItem(value: unknown): value is ProductItem {
  return isRecord(value) && typeof value.id === "number" && typeof value.title === "string" && typeof value.img === "string";
}

function isCreatedProduct(value: unknown): value is CreatedProductPayload {
  return isRecord(value) && isProductItem(value.item);
}

function isDisplayOrder(value: unknown): value is DisplayOrder {
  return isRecord(value) && typeof value.id === "string" && typeof value.title === "string";
}

function isShareItem(value: unknown): value is ShareItem {
  return isRecord(value) && typeof value.id === "string" && typeof value.creator === "string" && isProductItem(value.product);
}

function isSubEntry(value: unknown, view: SubView): value is SubEntry {
  if (!isRecord(value) || value.view !== view || typeof value.originTab !== "string") return false;
  switch (view) {
    case "aiResults":
    case "createdProduct": return isCreatedProduct(value.data);
    case "productionCheck": return value.data === null;
    case "productDetail": return isProductItem(value.data);
    case "orderDetail": return isDisplayOrder(value.data);
    case "contentDetail":
    case "creatorDetail": return isShareItem(value.data);
    case "checkout": return isRecord(value.data) && Array.isArray(value.data.items) && value.data.items.every(isProductItem);
  }
}

function cacheKey(scope: string, route: Extract<AppRoute, { kind: "sub" }>): string {
  return `atelier:route:${scope}:${route.view}:${route.id}`;
}

export function cacheSubEntry(scope: string, entry: SubEntry): { path: string; state: SubEntry } {
  const path = pathForSubEntry(entry);
  const route = parseAppRoute(path);
  if (route.kind === "sub") {
    try { window.sessionStorage.setItem(cacheKey(scope, route), JSON.stringify(entry)); } catch { /* session cache is optional */ }
  }
  return { path, state:entry };
}

export function readSubEntry(scope: string, route: Extract<AppRoute, { kind: "sub" }>, locationState: unknown): SubEntry | null {
  if (isSubEntry(locationState, route.view)) return locationState;
  try {
    const raw = window.sessionStorage.getItem(cacheKey(scope, route));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isSubEntry(parsed, route.view) ? parsed : null;
  } catch {
    return null;
  }
}

export function fallbackTabForSubView(view: SubView): MainTab {
  if (view === "aiResults" || view === "createdProduct") return "create";
  if (view === "productionCheck") return "studio";
  if (view === "orderDetail") return "profile";
  return "market";
}
