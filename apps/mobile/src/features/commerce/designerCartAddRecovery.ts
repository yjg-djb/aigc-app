import { MobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import type { PurchaseQuote } from "../../shared/ai/designerPurchaseClient.ts";
import type { createDesignerCartClient, DesignerCartAddReceipt } from "../../shared/commerce/designerCartClient.ts";

type CartState = "idle" | "adding" | "added" | "error" | "rejected";
type Lease = Readonly<{ active: () => boolean }>;
type Pending = { readonly quote: PurchaseQuote; readonly key: string; receipt: DesignerCartAddReceipt | null; unknown: boolean; attempts: number };
function firstRejection(error: unknown): boolean {
  if (!(error instanceof MobileApiError) || error.kind !== "server") return false;
  return error.code === "AI_DESIGNER_CART_SCHEMA_REQUIRED" ? error.status === 503 : error.status === 409 && [
    "AI_DESIGNER_CART_QUOTE_CHANGED", "AI_DESIGNER_CART_SELECTION_EXISTS", "AI_DESIGNER_CART_LIMIT_REACHED",
    "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE", "AI_DESIGNER_PURCHASE_PRODUCT_UNAVAILABLE",
  ].includes(error.code);
}

/** One mounted purchase identity owns its original command; visits only own callbacks. */
export function createDesignerCartAddRecovery(scope: string) {
  let lease: Lease | null = null, state: CartState = "idle", pending: Pending | null = null, busy = false;
  let snapshot = { scope, lease, state, uncertain: false } as { readonly scope: string; readonly lease: Lease | null; readonly state: CartState; readonly uncertain: boolean };
  const listeners = new Set<() => void>();
  const publish = () => { snapshot = { scope, lease, state, uncertain: pending !== null }; listeners.forEach(listener => listener()); };
  const owns = (candidate: Lease | null): candidate is Lease => candidate !== null && candidate === lease && candidate.active();
  return {
    snapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    owns,
    canEdit: (candidate: Lease | null) => owns(candidate) && pending === null,
    reset(candidate: Lease | null) { if (owns(candidate) && pending === null) { state = "idle"; publish(); } },
    connect() {
      let active = true;
      const current: Lease = { active: () => active };
      lease = current; state = pending ? "error" : "idle"; publish();
      return () => {
        active = false;
        if (lease === current) { lease = null; state = pending ? "error" : "idle"; publish(); }
      };
    },
    async add(candidate: Lease | null, quote: PurchaseQuote | null, binding: string, client: Pick<ReturnType<typeof createDesignerCartClient>, "addReceipt" | "confirmAdd">): Promise<"blocked" | "added" | "rejected" | "error"> {
      if (!owns(candidate) || busy || state === "added" || !quote && !pending) return "blocked";
      if (!pending) {
        if (!quote) return "blocked";
        pending = { quote: Object.freeze({ ...quote, ...(quote.delivery ? { delivery: Object.freeze({ ...quote.delivery }) } : {}) }),
          key: createSessionBoundIdempotencyKey(binding, "commerce-cart-add"), receipt: null, unknown: false, attempts: 0 };
      }
      const original = pending;
      busy = true; state = "adding"; publish();
      try {
        if (!original.receipt) {
          original.attempts++;
          original.receipt = await client.addReceipt(original.quote, original.key);
        }
        if (!owns(candidate)) throw Error("CART_SCOPE_CHANGED");
        await client.confirmAdd(original.quote, original.receipt);
        if (!owns(candidate)) throw Error("CART_SCOPE_CHANGED");
        pending = null; state = "added"; publish(); return "added";
      } catch (error) {
        const rejected = owns(candidate) && original.attempts === 1 && !original.receipt && !original.unknown && firstRejection(error);
        if (rejected) pending = null;
        else original.unknown = true;
        state = rejected ? "rejected" : "error"; publish();
        return rejected ? "rejected" : "error";
      } finally { busy = false; }
    },
  };
}
