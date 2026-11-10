import { productFavoritesCopy as copy } from "../../shared/messages/productFavorites.zh-CN.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import type { ProductFavorite, ProductFavoritesClient } from "../../shared/commerce/productFavorites.ts";

export function createProductFavoriteController(binding: string, productId: string, invalidate: () => void = () => undefined) {
  type Lease = { client: ProductFavoritesClient; active: boolean; writing: boolean };
  type Pending = { readonly key: string; readonly active: boolean; receipt: ProductFavorite | null; uncertain: boolean };
  let state: { saved: boolean | null; busy: boolean; error: string | null; pending: boolean; toggle: () => Promise<void> } = {
    saved: null, busy: false, error: null, pending: false, toggle: async () => undefined,
  };
  let lease: Lease | null = null, pending: Pending | null = null;
  const listeners = new Set<() => void>();
  const update = (patch: Partial<typeof state>) => { state = { ...state, ...patch }; listeners.forEach(listener => listener()); };
  async function run(owner: Lease, write: boolean) {
    const current = () => owner.active && owner === lease;
    if (!current() || state.busy) return;
    update({ busy: true, error: null });
    let invalidateOnFinish = false;
    try {
      if (write) {
        if (!pending) {
          // Preserve the intent of the visible button. Another device may already
          // have saved it; that must not turn a tap on "收藏" into a removal.
          let saved = state.saved;
          if (saved === null) { const before = await owner.client.get(productId); if (!current()) return; saved = before.active; }
          pending = { key: createSessionBoundIdempotencyKey(binding, "product-favorite"), active: !saved, receipt: null, uncertain: false };
        }
        update({ pending: true });
        invalidateOnFinish = true; invalidate();
        if (!pending.receipt) {
          owner.writing = true;
          const receipt = await owner.client.set(productId, pending.active, pending.key); if (!current()) return;
          pending.receipt = receipt; owner.writing = false;
        }
      }
      const actual = await owner.client.get(productId); if (!current()) return;
      // A newer change on another device wins. Never replay an acknowledged
      // command to overwrite it; only a current authority read releases it.
      if (write) pending = null;
      update({ saved: actual.active, pending: !!pending, error: pending ? copy.uncertain : null });
    } catch (error) {
      if (!current()) return;
      const refused = isMobileApiError(error) && ["server", "authentication"].includes(error.kind)
        && error.status !== null && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
      if (pending) {
        if (owner.writing && refused && !pending.uncertain && !pending.receipt) { pending = null; invalidateOnFinish = false; }
        else pending.uncertain = true;
      }
      update({ pending: !!pending, error: isMobileApiError(error) && error.kind === "authentication"
        ? copy.signInToSave : pending ? copy.uncertain : copy.readError });
    } finally {
      if (invalidateOnFinish) invalidate();
      if (current()) { owner.writing = false; update({ busy: false }); }
    }
  }
  const suspend = () => {
    if (lease) {
      lease.active = false;
      if (state.busy && pending) invalidate();
      if (lease.writing && pending && !pending.receipt) pending.uncertain = true;
    }
    lease = null;
    update({ busy: false, pending: !!pending, error: pending ? copy.uncertain : state.error, toggle: async () => undefined });
  };
  return {
    snapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    activate(client: ProductFavoritesClient) {
      suspend();
      const owner: Lease = { client, active: true, writing: false }; lease = owner;
      // React receives this committed lease's action, never a lookup of a later lease.
      update({ busy: false, toggle: () => run(owner, true) }); void run(owner, false);
    },
    suspend,
    toggle: () => state.toggle(),
  };
}
