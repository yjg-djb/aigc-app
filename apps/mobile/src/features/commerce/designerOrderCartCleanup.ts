import type { PurchaseQuote } from "../../shared/ai/designerPurchaseClient.ts";
import type { createDesignerCartClient, DesignerCartItem, DesignerCartRemoveReceipt } from "../../shared/commerce/designerCartClient.ts";
import type { DesignerIntent } from "../../shared/commerce/designerOrderClient.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";

type Client = Pick<ReturnType<typeof createDesignerCartClient>, "removeReceipt" | "confirmRemove">;
type Lease = { active: boolean; readonly client: Client; flight: object | null };
type Cleanup = { readonly requestKey: string; readonly item: Readonly<Pick<DesignerCartItem, "id" | "revision">>;
  orderId: string | null; key: string | null; receipt: DesignerCartRemoveReceipt | null; done: boolean };
type Snapshot = { readonly lease: Lease | null; readonly failed: boolean };

/** Local to one mounted account. Only a matching resolved order admits cleanup. */
export function createDesignerOrderCartCleanup(binding: string) {
  let state: Snapshot = { lease: null, failed: false }, lease: Lease | null = null, pending: Cleanup | null = null;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<Snapshot>) => { state = { ...state, ...patch }; listeners.forEach(listener => listener()); };
  const current = (owner: Lease | null): owner is Lease => !!owner?.active && owner === lease;
  async function recover(owner: Lease, command: Cleanup) {
    if (!current(owner) || owner.flight || pending !== command || command.done || !command.key) return;
    const ticket = {}; owner.flight = ticket;
    const active = () => current(owner) && owner.flight === ticket && pending === command;
    try {
      if (!command.receipt) {
        const receipt = await owner.client.removeReceipt(command.item, command.key);
        if (!active()) return;
        command.receipt = receipt;
      }
      await owner.client.confirmRemove(command.item, command.key, command.receipt);
      if (!active()) return;
      command.done = true; publish({ failed: false });
    } catch { if (active()) publish({ failed: true }); }
    finally { if (current(owner) && owner.flight === ticket) owner.flight = null; }
  }
  return {
    snapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    connect(client: Client) {
      const owner: Lease = { active: true, client, flight: null }; lease = owner; publish({ lease: owner });
      return () => {
        owner.active = false;
        if (lease !== owner) return;
        lease = null; publish({ lease: null, failed: state.failed || !!(owner.flight && pending && !pending.done) });
      };
    },
    capture(owner: Lease | null, requestKey: string, quote: PurchaseQuote, item: DesignerCartItem | undefined) {
      if (!current(owner) || pending?.orderId && !pending.done) return;
      pending = null; publish({ failed: false });
      if (!item || quote.designVersionId !== item.designVersionId || quote.variantId !== item.variantId || quote.quantity !== item.quantity) return;
      pending = { requestKey, item: Object.freeze({ id: item.id, revision: item.revision }), orderId: null, key: null, receipt: null, done: false };
    },
    discardPrepared(owner: Lease | null) {
      if (!current(owner) || pending?.orderId) return;
      pending = null; publish({ failed: false });
    },
    observe(owner: Lease | null, intent: DesignerIntent | null, explicit: boolean) {
      if (!current(owner) || !pending || intent?.state !== "resolved" || !intent.order || intent.idempotencyKey !== pending.requestKey) return;
      if (pending.orderId && pending.orderId !== intent.order.orderId) { publish({ failed: true }); return; }
      if (!pending.orderId) {
        pending.orderId = intent.order.orderId;
        pending.key = createSessionBoundIdempotencyKey(binding, "commerce-cart-delete");
        void recover(owner, pending);
      } else if (explicit) void recover(owner, pending);
    },
  };
}
