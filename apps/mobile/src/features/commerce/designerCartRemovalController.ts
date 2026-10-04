import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import type { createDesignerCartClient, DesignerCartItem, DesignerCartRemoveReceipt } from "../../shared/commerce/designerCartClient.ts";

type Client = Pick<ReturnType<typeof createDesignerCartClient>, "list" | "removeReceipt" | "confirmRemove">;
type Lease = { active: boolean; readonly client: Client; flight: object | null };
type Pending = { readonly item: Readonly<Pick<DesignerCartItem, "id" | "revision">>; readonly key: string;
  receipt: DesignerCartRemoveReceipt | null; uncertain: boolean; refused: boolean };
type Snapshot = { readonly lease: Lease | null; readonly items: readonly DesignerCartItem[]; readonly error: boolean; readonly busy: boolean; readonly confirm: string | null };

/** One mounted account owns intent; each committed visible visit owns its requests. */
export function createDesignerCartRemovalController(binding: string) {
  let state: Snapshot = { lease: null, items: [], error: false, busy: true, confirm: null };
  let lease: Lease | null = null, pending: Pending | null = null;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<Snapshot>) => { state = { ...state, ...patch }; listeners.forEach(listener => listener()); };
  const current = (owner: Lease | null): owner is Lease => !!owner?.active && owner === lease;
  const canOpen = (owner: Lease | null, item: DesignerCartItem) => current(owner) && !owner.flight && state.items.some(row => row.id === item.id && row.revision === item.revision);
  async function read(owner: Lease | null) {
    if (!current(owner) || owner.flight) return;
    const ticket = {}; owner.flight = ticket; publish({ busy: true, error: false });
    try {
      const items = await owner.client.list();
      if (current(owner) && owner.flight === ticket) publish({ items, error: !!pending, confirm: null });
    } catch { if (current(owner) && owner.flight === ticket) publish({ error: true }); }
    finally { if (current(owner) && owner.flight === ticket) { owner.flight = null; publish({ busy: false }); } }
  }
  async function recover(owner: Lease | null, command: Pending) {
    if (!current(owner) || owner.flight || pending !== command) return;
    const ticket = {}; owner.flight = ticket;
    const active = () => current(owner) && owner.flight === ticket && pending === command;
    publish({ busy: true, error: false });
    const recoverRefusal = async () => {
      const items = await owner.client.list(); if (!active()) return;
      pending = null; publish({ items, confirm: null, error: true });
    };
    try {
      if (command.refused) { await recoverRefusal(); return; }
      if (!command.receipt) {
        const receipt = await owner.client.removeReceipt(command.item, command.key);
        if (!active()) return; command.receipt = receipt;
      }
      const items = await owner.client.confirmRemove(command.item, command.key, command.receipt);
      if (!active()) return;
      pending = null; publish({ items, confirm: null, error: false });
    } catch (error) {
      if (!active()) return;
      const refused = !command.receipt && !command.uncertain && !command.refused && isMobileApiError(error)
        && error.kind === "server" && error.status === 409 && error.code === "AI_DESIGNER_CART_VERSION_CONFLICT";
      if (refused) {
        // Server checks version before DELETE/receipt insertion. Only this first
        // exact refusal permits read-only refresh; a later409 cannot clear unknown.
        command.refused = true;
        try { await recoverRefusal(); } catch { if (active()) publish({ error: true }); }
      } else { if (!command.refused) command.uncertain = true; publish({ error: true }); }
    } finally { if (current(owner) && owner.flight === ticket) { owner.flight = null; publish({ busy: false }); } }
  }
  return {
    snapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    connect(client: Client) {
      const owner: Lease = { active: true, client, flight: null }; lease = owner;
      publish({ lease: owner, items: [], confirm: null, busy: true, error: !!pending }); void read(owner);
      return () => {
        owner.active = false;
        if (lease !== owner) return;
        if (owner.flight && pending && !pending.receipt && !pending.refused) pending.uncertain = true;
        lease = null; publish({ lease: null, items: [], busy: false, error: !!pending, confirm: null });
      };
    },
    canOpen,
    confirm(owner: Lease | null, id: string | null) {
      if (!current(owner) || owner.flight || id !== null && !state.items.some(item => item.id === id)) return;
      publish({ confirm: id });
    },
    async remove(owner: Lease | null, item: DesignerCartItem) {
      if (!canOpen(owner, item) || state.confirm !== item.id || pending && pending.item.id !== item.id) return;
      pending ??= { item: Object.freeze({ id: item.id, revision: item.revision }), key: createSessionBoundIdempotencyKey(binding, "commerce-cart-delete"), receipt: null, uncertain: false, refused: false };
      await recover(owner, pending);
    },
    retry(owner: Lease | null) { return pending ? recover(owner, pending) : read(owner); },
  };
}
