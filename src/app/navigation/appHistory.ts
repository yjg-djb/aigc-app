import type { AppRoute, MainTab, MerchantWorkbenchSection, PlatformAdminSection } from "./routes";

const APP_HISTORY_MARKER = "ido-app-navigation-v1";
const MAIN_TABS: MainTab[] = ["discover", "create", "studio", "market", "profile"];

export type AppNavigationSnapshot = {
  tab: MainTab;
  route: AppRoute | null;
  depth: number;
};

export type AppNavigationHistoryState = AppNavigationSnapshot & {
  marker: typeof APP_HISTORY_MARKER;
  scope: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isMainTab(value: unknown): value is MainTab {
  return typeof value === "string" && MAIN_TABS.includes(value as MainTab);
}

function isMerchantWorkbenchSection(value: unknown): value is MerchantWorkbenchSection {
  return value === "overview" || value === "products" || value === "orders" || value === "finance" || value === "store";
}

function isPlatformAdminSection(value: unknown): value is PlatformAdminSection {
  return value === "overview" || value === "merchants" || value === "products"
    || value === "market" || value === "orders" || value === "categories" || value === "policies" || value === "finance" || value === "content" || value === "ai" || value === "audit" || value === "roles";
}

function isRoute(value: unknown): value is AppRoute {
  if (!isRecord(value) || !isRecord(value.data)) return false;

  switch (value.view) {
    case "productDetailLookup":
      return typeof value.data.resourceId === "string"
        && isValidPublicResourceId(value.data.resourceId);
    case "orderDetailLookup":
      return typeof value.data.resourceId === "string"
        && isValidOrderResourceId(value.data.resourceId);
    case "creationDetailLookup":
      return typeof value.data.resourceId === "string"
        && isValidPrivateResourceId(value.data.resourceId);
    case "contentDetailLookup":
      return typeof value.data.resourceId === "string"
        && isValidPrivateResourceId(value.data.resourceId)
        && (value.data.commentId == null || (typeof value.data.commentId === "string" && isValidPrivateResourceId(value.data.commentId)));
    case "productDetail":
    case "orderDetail":
      return typeof value.data.id === "number" || typeof value.data.id === "string";
    case "createdProduct":
      return isRecord(value.data.item)
        && (typeof value.data.item.id === "number" || typeof value.data.item.id === "string");
    case "contentDetail":
    case "creatorDetail":
      return typeof value.data.id === "number" || typeof value.data.id === "string";
    case "checkout":
      return Array.isArray(value.data.items);
    case "merchantWorkbench":
      return isMerchantWorkbenchSection(value.data.section);
    case "platformAdmin":
      return isPlatformAdminSection(value.data.section);
    default:
      return false;
  }
}

function currentHref(): string {
  return typeof window === "undefined" ? "http://localhost/" : window.location.href;
}

export function readTabFromUrl(href = currentHref()): MainTab {
  const tab = new URL(href, "http://localhost/").searchParams.get("tab");
  return isMainTab(tab) ? tab : "discover";
}

function isValidPublicResourceId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function isValidPrivateResourceId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

const isValidOrderResourceId = isValidPrivateResourceId;

export function readRouteFromUrl(href = currentHref()): AppRoute | null {
  const url = new URL(href, "http://localhost/");
  const view = url.searchParams.get("view");
  const resourceId = url.searchParams.get("id")?.trim() ?? "";
  if (view === "product" && isValidPublicResourceId(resourceId)) {
    return { view: "productDetailLookup", data: { resourceId } };
  }
  if (view === "order" && isValidOrderResourceId(resourceId)) {
    return { view: "orderDetailLookup", data: { resourceId: resourceId.toLowerCase() } };
  }
  if (view === "creation" && isValidPrivateResourceId(resourceId)) {
    return { view: "creationDetailLookup", data: { resourceId: resourceId.toLowerCase() } };
  }
  if (view === "content" && isValidPrivateResourceId(resourceId)) {
    const commentId=url.searchParams.get("comment")?.trim() || null;
    return { view:"contentDetailLookup",data:{ resourceId:resourceId.toLowerCase(),commentId:commentId && isValidPrivateResourceId(commentId) ? commentId.toLowerCase() : null } };
  }
  if (view === "merchant") {
    const section = url.searchParams.get("section");
    return {
      view:"merchantWorkbench",
      data:{ section:isMerchantWorkbenchSection(section) ? section : "overview" },
    };
  }
  if (view === "platform") {
    const section = url.searchParams.get("section");
    return {
      view:"platformAdmin",
      data:{ section:isPlatformAdminSection(section) ? section : "overview" },
    };
  }
  return null;
}

export function createAppHistoryState(
  snapshot: AppNavigationSnapshot,
  scope: string | null,
): AppNavigationHistoryState {
  const historyRoute = snapshot.route?.view === "orderDetail"
    && snapshot.route.data.remoteId
    && isValidOrderResourceId(snapshot.route.data.remoteId)
    ? {
        view: "orderDetailLookup" as const,
        data: { resourceId: snapshot.route.data.remoteId.toLowerCase() },
      }
      : snapshot.route?.view === "createdProduct"
      && snapshot.route.data.projectId
      && isValidPrivateResourceId(snapshot.route.data.projectId)
      ? {
          view: "creationDetailLookup" as const,
          data: { resourceId: snapshot.route.data.projectId.toLowerCase() },
        }
      : snapshot.route?.view === "contentDetail" && typeof snapshot.route.data.id === "string" && isValidPrivateResourceId(snapshot.route.data.id)
        ? { view:"contentDetailLookup" as const,data:{ resourceId:snapshot.route.data.id.toLowerCase(),commentId:snapshot.route.data.focusCommentId || null } }
        : snapshot.route;
  return {
    marker: APP_HISTORY_MARKER,
    scope,
    ...snapshot,
    route: historyRoute,
  };
}

export function readAppHistoryState(
  value: unknown,
  scope: string | null,
): AppNavigationSnapshot | null {
  if (
    !isRecord(value)
    || value.marker !== APP_HISTORY_MARKER
    || value.scope !== scope
    || !isMainTab(value.tab)
    || !Number.isInteger(value.depth)
    || Number(value.depth) < 0
  ) {
    return null;
  }

  if (value.route !== null && !isRoute(value.route)) return null;

  return {
    tab: value.tab,
    route: value.route as AppRoute | null,
    depth: Number(value.depth),
  };
}

export function buildNavigationUrl(
  tab: MainTab,
  route: AppRoute | null,
  href = currentHref(),
): string {
  const url = new URL(href, "http://localhost/");

  if (tab === "discover") url.searchParams.delete("tab");
  else url.searchParams.set("tab", tab);

  ["view", "id", "items", "source", "section", "comment"].forEach(key => url.searchParams.delete(key));

  if (route) {
    switch (route.view) {
      case "productDetailLookup":
        url.searchParams.set("view", "product");
        url.searchParams.set("id", route.data.resourceId);
        break;
      case "productDetail":
        url.searchParams.set("view", "product");
        url.searchParams.set("id", route.data.remoteId ?? String(route.data.id));
        break;
      case "createdProduct":
        url.searchParams.set("view", "creation");
        if (route.data.projectId && isValidPrivateResourceId(route.data.projectId)) {
          url.searchParams.set("id", route.data.projectId.toLowerCase());
        }
        break;
      case "creationDetailLookup":
        url.searchParams.set("view", "creation");
        url.searchParams.set("id", route.data.resourceId.toLowerCase());
        break;
      case "orderDetail":
        url.searchParams.set("view", "order");
        if (route.data.remoteId && isValidOrderResourceId(route.data.remoteId)) {
          url.searchParams.set("id", route.data.remoteId.toLowerCase());
        }
        break;
      case "orderDetailLookup":
        url.searchParams.set("view", "order");
        url.searchParams.set("id", route.data.resourceId.toLowerCase());
        break;
      case "contentDetail":
        url.searchParams.set("view", "content");
        url.searchParams.set("id", String(route.data.id));
        break;
      case "contentDetailLookup":
        url.searchParams.set("view", "content");
        url.searchParams.set("id", route.data.resourceId.toLowerCase());
        if (route.data.commentId) url.searchParams.set("comment",route.data.commentId.toLowerCase());
        break;
      case "creatorDetail":
        url.searchParams.set("view", "creator");
        url.searchParams.set("id", String(route.data.creatorId));
        break;
      case "checkout":
        url.searchParams.set("view", "checkout");
        url.searchParams.set("items", route.data.items.map(item => item.id).join(","));
        if (route.data.source) url.searchParams.set("source", route.data.source);
        break;
      case "merchantWorkbench":
        url.searchParams.set("view", "merchant");
        if (route.data.section !== "overview") url.searchParams.set("section", route.data.section);
        break;
      case "platformAdmin":
        url.searchParams.set("view", "platform");
        if (route.data.section !== "overview") url.searchParams.set("section", route.data.section);
        break;
    }
  }

  return `${url.pathname}${url.search}${url.hash}`;
}
