import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { readDemoOrders } from "../../demo/fixtures/orders";
import { apiOrderSummaryToDisplayOrder, type DisplayOrder } from "../../utils/commerce";
import type { ProductItem } from "../catalog/viewModel";
import { PublicReadProtocolError, publicReadFailure, type PublicReadFailure } from "../public-read/presentation";
import { listOrders } from "./api";
import { ORDER_PAGE_LIMIT, ORDER_RETAIN_LIMIT, type OrderPageEvidence } from "./orderRead";
import { useCheckoutSubmission } from "./useCheckoutSubmission";

type OrdersOptions = {
  accountId: string | null;
  catalogLoading: boolean;
  cloudModeEnabled: boolean;
  hasCloudIdentity: boolean;
  onCheckoutCommitted: () => Promise<void> | void;
  onNotice: (message: string) => void;
  presentationDemo: boolean;
  products: ProductItem[];
};

export type OrderReadState = {
  readonly loading: boolean;
  readonly ready: boolean;
  readonly unavailable: boolean;
  readonly failure: PublicReadFailure | null;
  readonly pageBusy: boolean;
  readonly pageFailure: PublicReadFailure | null;
  readonly evidence: readonly OrderPageEvidence[];
  readonly nextCursor: string | null;
  readonly capped: boolean;
  readonly needsRefresh: boolean;
};
type Snapshot = { readonly scope: string; readonly items: DisplayOrder[]; readonly read: OrderReadState };
type Session = { readonly initial: Snapshot; snapshot: Snapshot; sequence: number; busy: boolean; readonly cursors: Set<string> };

function initialSnapshot(scope: string, demo: boolean, available: boolean): Snapshot {
  return { scope, items: demo ? readDemoOrders() : [], read: {
    loading: !demo && available, ready: false, unavailable: !demo && !available,
    failure: null, pageBusy: false, pageFailure: null, evidence: [], nextCursor: null, capped: false, needsRefresh: false,
  } };
}

export function useOrders({ accountId, catalogLoading, cloudModeEnabled, hasCloudIdentity, onCheckoutCommitted, onNotice, presentationDemo, products }: OrdersOptions) {
  const available = cloudModeEnabled && hasCloudIdentity && accountId !== null;
  const scope = JSON.stringify([accountId, cloudModeEnabled, hasCloudIdentity, presentationDemo]);
  const initial = useMemo(() => initialSnapshot(scope, presentationDemo, available), [scope, presentationDemo, available]);
  const [snapshot, setSnapshot] = useState(initial);
  if (snapshot.scope !== scope) setSnapshot(initial);
  const session = useRef<Session | null>(null);

  // Each committed session owns a distinct object, including A -> B -> A and unmount.
  useLayoutEffect(() => {
    const current: Session = { initial, snapshot: initial, sequence: 0, busy: false, cursors: new Set() };
    session.current = current;
    return () => { if (session.current === current) session.current = null; };
  }, [initial]);

  const publish = useCallback((owner: Session, next: Snapshot) => {
    if (session.current !== owner || owner.initial !== initial) return;
    owner.snapshot = next;
    setSnapshot(next);
  }, [initial]);

  // Existing checkout authority stays the only writer. Its confirmed update invalidates
  // older list reads; continuation requires a new first page, never a mixed snapshot.
  const acceptCheckoutItems = useCallback<Dispatch<SetStateAction<DisplayOrder[]>>>(update => {
    const owner = session.current;
    if (!owner || owner.initial !== initial) return;
    const items = typeof update === "function" ? update(owner.snapshot.items) : update;
    owner.sequence += 1; owner.busy = false; owner.cursors.clear();
    publish(owner, { scope, items: items.slice(0, ORDER_RETAIN_LIMIT), read: {
      ...initial.read, loading: false, needsRefresh: !presentationDemo,
    } });
  }, [initial, presentationDemo, publish, scope]);

  const { submitCheckout } = useCheckoutSubmission({ accountId, catalogLoading, cloudModeEnabled, hasCloudIdentity,
    onAuthorityRefresh: onCheckoutCommitted, onNotice, presentationDemo, products, setItems: acceptCheckoutItems });

  useEffect(() => {
    if (presentationDemo && snapshot.scope === scope) window.localStorage.setItem("atelier.demo.orders", JSON.stringify(snapshot.items));
  }, [presentationDemo, scope, snapshot]);

  const read = useCallback(async (more: boolean): Promise<boolean> => {
    const owner = session.current;
    if (!owner || owner.initial !== initial || presentationDemo || !available) return false;
    const previous = owner.snapshot;
    const cursor = more ? previous.read.nextCursor : null;
    if (more && (owner.busy || !cursor || previous.read.failure || previous.read.needsRefresh)) return false;
    const sequence = ++owner.sequence;
    owner.busy = true;
    publish(owner, { ...previous, read: { ...previous.read,
      loading: !more, pageBusy: more, failure: more ? previous.read.failure : null, pageFailure: null,
    } });
    try {
      const page = await listOrders({ cursor, limit: ORDER_PAGE_LIMIT });
      if (session.current !== owner || owner.sequence !== sequence) return false;
      const additions = page.items.map(apiOrderSummaryToDisplayOrder);
      if (more) {
        const ids = new Set(previous.items.map(item => item.remoteId));
        const numbers = new Set(previous.items.map(item => item.id));
        if (page.next_cursor === cursor || (page.next_cursor !== null && owner.cursors.has(page.next_cursor))
          || additions.some(item => ids.has(item.remoteId) || numbers.has(item.id))) {
          throw new PublicReadProtocolError("ORDER_CONTINUATION_INVALID", "订单续页出现重复或游标未推进，本页未合并，请使用同一游标重试", page.evidence.requestId);
        }
      }
      const items = more ? [...previous.items, ...additions] : additions;
      const capped = items.length >= ORDER_RETAIN_LIMIT && page.has_more;
      if (!more) owner.cursors.clear();
      if (cursor) owner.cursors.add(cursor);
      publish(owner, { scope, items: items.slice(0, ORDER_RETAIN_LIMIT), read: {
        ...initial.read, loading: false, ready: true, nextCursor: capped ? null : page.next_cursor, capped,
        evidence: more ? [...previous.read.evidence, page.evidence] : [page.evidence],
      } });
      return true;
    } catch (cause) {
      if (session.current !== owner || owner.sequence !== sequence) return false;
      const failure = publicReadFailure(cause, more ? "ORDER_CONTINUATION_READ_FAILED" : "ORDER_PAGE_READ_FAILED",
        more ? "更多订单读取失败，请使用同一游标重试" : "账号订单加载失败，请重新读取");
      publish(owner, { ...previous, read: { ...previous.read, loading: false, pageBusy: false,
        failure: more ? previous.read.failure : failure, pageFailure: more ? failure : null,
      } });
      return false;
    } finally {
      if (session.current === owner && owner.sequence === sequence) owner.busy = false;
    }
  }, [available, initial, presentationDemo, publish, scope]);

  useEffect(() => {
    const owner = session.current;
    queueMicrotask(() => { if (session.current === owner && owner?.sequence === 0) void read(false); });
  }, [read]);

  const reloadOrders = useCallback(() => read(false), [read]);
  const loadMoreOrders = useCallback(() => read(true), [read]);
  return { items: snapshot.items, orderRead: snapshot.read, reloadOrders, loadMoreOrders, submitCheckout };
}
