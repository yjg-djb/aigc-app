import type { MessageTarget } from "../../shared/messages/messageCenterTypes.ts";
import type { DirectPurchaseSelection } from "../../shared/commerce/directPurchase.ts";
import type { ConsumerRoute } from "../../shared/navigation/routes";
import type { DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";
import type { DemoProductId } from "../../shared/catalog/demoCatalog";
import type { DemoStoreId } from "../../shared/catalog/demoStores";

/** Each stack entry owns its selection; popping restores that entry's resource. */
export type ConsumerRouteEntry =
  | { readonly route: "message-conversation" | "message-notice" | "message-generation"; readonly id: string | null }
  | { readonly route: "message-context"; readonly target: MessageTarget | null; readonly noticeId?: string; readonly autoStartChat?: boolean }
  | { readonly route: "confirmed-product"; readonly generationId: string | null; readonly cartItem?: DesignerCartItem }
  | { readonly route: "checkout"; readonly purchase?: DirectPurchaseSelection; readonly selectedItemIds?: readonly string[] }
  | { readonly route: "cart"; readonly section?: "products" | "designs" }
  | { readonly route: "public-product-detail"; readonly publicProductId: string | null }
  | { readonly route: "public-content-detail"; readonly publicContentId: string | null }
  | { readonly route: "product-detail"; readonly productId: DemoProductId }
  | { readonly route: "store-detail"; readonly storeId: DemoStoreId }
  | { readonly route: "order-detail"; readonly orderId: string }
  | { readonly route: "after-sales"; readonly orderId: string; readonly requestId?: string; readonly initialChat?: boolean }
  | { readonly route: "account-center"; readonly initialView?: "main" | "real-name" | "creator"; readonly backLabel?: string }
  | { readonly route: Exclude<ConsumerRoute, "message-conversation" | "message-notice" | "message-context" | "message-generation" | "checkout" | "confirmed-product" | "cart" | "public-product-detail" | "public-content-detail" | "product-detail" | "store-detail" | "order-detail" | "after-sales" | "account-center"> };

/** Generic route actions start without a public/private resource selection. */
export function createConsumerRouteEntry(route: ConsumerRoute): ConsumerRouteEntry {
  switch (route) {
    case "message-conversation":
    case "message-notice":
    case "message-generation": return { route, id: null };
    case "message-context": return { route, target: null };
    case "confirmed-product": return { route, generationId: null };
    case "public-product-detail": return { route, publicProductId: null };
    case "public-content-detail": return { route, publicContentId: null };
    case "product-detail": return { route, productId: "lava" };
    case "store-detail": return { route, storeId: "snowline" };
    case "order-detail":
    case "after-sales": return { route, orderId: "" };
    default: return { route };
  }
}

type ConsumerStackItem = ConsumerRoute | ConsumerRouteEntry;

export type ConsumerBackDecision<T extends ConsumerStackItem = ConsumerRoute> = {
  readonly handled: boolean;
  readonly stack: T[];
};

export function pushConsumerRoute<T extends ConsumerStackItem>(stack: readonly T[], route: T): T[] {
  return [...stack, route];
}

export function popConsumerRoute<T extends ConsumerStackItem>(stack: readonly T[]): T[] {
  return stack.slice(0, -1);
}

export function replaceConsumerRouteStack<T extends ConsumerStackItem = ConsumerRouteEntry>(...routes: readonly T[]): T[] {
  return [...routes];
}

export function resolveConsumerSystemBack<T extends ConsumerStackItem>(stack: readonly T[]): ConsumerBackDecision<T> {
  return stack.length
    ? { handled: true, stack: popConsumerRoute(stack) }
    : { handled: false, stack: [] };
}
