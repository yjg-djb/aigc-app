import { productFavoritesCopy as copy } from "../../shared/messages/productFavorites.zh-CN.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import type { ProductFavoritesClient } from "../../shared/commerce/productFavorites.ts";

export function createProductFavoriteController(binding: string, productId: string) {
  let state: { saved: boolean | null; busy: boolean; error: string | null; pending: boolean } = { saved: null, busy: false, error: null, pending: false };
  let lease: { client: ProductFavoritesClient; active: boolean } | null = null;
  let pending: { key: string; active: boolean } | null = null;
  const listeners = new Set<() => void>();
  const update = (patch: Partial<typeof state>) => { state = { ...state, ...patch }; listeners.forEach(listener => listener()); };
  async function run(write: boolean) {
    const owner = lease;
    if (!owner?.active || state.busy) return;
    const current = () => owner.active && owner === lease;
    update({ busy: true, error: null });
    try {
      if (write) {
        if (!pending) {
          // Preserve the intent of the visible button. Another device may already
          // have saved it; that must not turn a tap on "收藏" into a removal.
          let saved = state.saved;
          if (saved === null) { const before = await owner.client.get(productId); if (!current()) return; saved = before.active; }
          pending = { key: createSessionBoundIdempotencyKey(binding, "product-favorite"), active: !saved };
        }
        update({ pending: true });
        await owner.client.set(productId, pending.active, pending.key); if (!current()) return;
      }
      const actual = await owner.client.get(productId); if (!current()) return;
      // A newer change on another device wins. Never replay an old command to overwrite it.
      if (write) pending = null;
      update({ saved: actual.active, pending: !!pending, error: pending ? copy.uncertain : null });
    } catch (error) {
      if (!current()) return;
      if (isMobileApiError(error) && error.status && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)) pending = null;
      update({ pending: !!pending, error: isMobileApiError(error) && error.kind === "authentication"
        ? copy.signInToSave : pending ? copy.uncertain : copy.readError });
    } finally { if (current()) update({ busy: false }); }
  }
  return {
    snapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    activate(client: ProductFavoritesClient) { if (lease) lease.active = false; lease = { client, active: true }; update({ busy: false }); void run(false); },
    suspend() { if (lease) lease.active = false; lease = null; },
    toggle: () => run(true),
  };
}
