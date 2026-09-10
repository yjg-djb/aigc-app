import type { ProductEntryKey } from "./contract.ts";
import type { ConsumerRoute } from "../../shared/navigation/routes.ts";

const protectedRoutes: readonly ConsumerRoute[] = [
  "account-center", "address-center", "cart", "checkout", "order-center",
  "order-detail", "after-sales", "content-publishing", "ai-results",
  "profile-wallet", "profile-features", "profile-messages",
];

export function routeRequiresLogin(route: ConsumerRoute): boolean {
  return protectedRoutes.includes(route);
}

export type LoginDestination = {
  readonly entry: ProductEntryKey;
  readonly routes: readonly ConsumerRoute[];
  readonly publicProductId: string | null;
  readonly publicContentId: string | null;
};

/** Only navigation metadata survives the account-owned tree. Never replay a mutation. */
export function createLoginNavigation(now: () => number = Date.now) {
  let pending: { destination: LoginDestination; binding: string | null; expires: number } | null = null;
  return {
    remember(destination: LoginDestination, binding: string | null) {
      pending = {
        destination: { ...destination, routes: destination.routes
          .filter(route => route !== "login")
          // Private order selections are intentionally not carried through authentication.
          .map(route => route === "order-detail" || route === "after-sales" ? "order-center" : route) },
        binding, expires: now() + 10 * 60_000,
      };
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
