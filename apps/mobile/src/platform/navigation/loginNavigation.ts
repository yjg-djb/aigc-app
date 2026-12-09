import type { ProductEntryKey } from "./contract.ts";
import type { ConsumerRoute } from "../../shared/navigation/routes.ts";
import { createConsumerRouteEntry, type ConsumerRouteEntry } from "./consumerNavigationStack.ts";

const protectedRoutes: readonly ConsumerRoute[] = [
  "confirmed-product",
  "account-center", "address-center", "cart", "checkout", "order-center",
  "order-detail", "after-sales", "content-publishing",
  "profile-wallet", "profile-features", "profile-messages", "message-trade",
  "message-conversation", "message-notice", "message-context", "message-generation",
];

export function routeRequiresLogin(route: ConsumerRoute): boolean {
  return protectedRoutes.includes(route);
}

export type LoginDestination = {
  readonly entry: ProductEntryKey;
  readonly routes: readonly ConsumerRouteEntry[];
};

function loginReturnEntry(entry: ConsumerRouteEntry): ConsumerRouteEntry {
  switch (entry.route) {
    case "message-trade":
    case "message-conversation":
    case "message-notice":
    case "message-context":
    case "message-generation": return { route: "profile-messages" };
    // Only explicitly public resource selections survive the account-owned tree.
    case "public-product-detail": return { route: entry.route, publicProductId: entry.publicProductId };
    case "public-content-detail": return { route: entry.route, publicContentId: entry.publicContentId };
    case "product-detail": return { route: entry.route, productId: entry.productId };
    case "store-detail": return { route: entry.route, storeId: entry.storeId };
    case "order-detail":
    case "after-sales": return { route: "order-center" };
    case "checkout": return entry.purchase ? { route: "public-product-detail", publicProductId: entry.purchase.productId } : { route: "checkout" };
    case "confirmed-product": return { route: "cart", section: "designs" };
    default: return createConsumerRouteEntry(entry.route);
  }
}

function loginReturnDestination(destination: LoginDestination): LoginDestination {
  const routes: ConsumerRouteEntry[] = [];
  for (const entry of destination.routes) {
    if (entry.route === "login") continue;
    const next = loginReturnEntry(entry), previous = routes.at(-1);
    if (next.route === "profile-messages" && previous?.route === "profile-messages") continue;
    // Reauthentication returns direct purchase to freshly read product details,
    // never to cart checkout or to an old price/address snapshot.
    if (entry.route === "checkout" && entry.purchase && previous?.route === "public-product-detail"
      && next.route === "public-product-detail" && previous.publicProductId === next.publicProductId) continue;
    routes.push(next);
  }
  return { ...destination, routes };
}

/** Only navigation metadata survives the account-owned tree. Never replay a mutation. */
export function createLoginNavigation(now: () => number = Date.now) {
  let pending: { destination: LoginDestination; binding: string | null; expires: number } | null = null;
  return {
    remember(destination: LoginDestination, binding: string | null) {
      pending = {
        destination: loginReturnDestination(destination),
        binding, expires: now() + 10 * 60_000,
      };
    },
    // A newly accepted public link replaces an existing login return without renewing it.
    supersede(destination: LoginDestination) {
      if (!pending) return;
      if (now() >= pending.expires) { pending = null; return; }
      pending = { ...pending, destination: loginReturnDestination(destination) };
    },
    clear() { pending = null; },
    consume(status: string, binding: string | null): LoginDestination | null {
      if (status !== "authenticated" || !binding) return null;
      const value = pending;
      pending = null;
      if (!value || now() >= value.expires || (value.binding !== null && value.binding !== binding)) return null;
      return value.destination;
    },
  };
}
