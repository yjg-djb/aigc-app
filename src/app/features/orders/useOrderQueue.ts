import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { OrderQueuePage } from "./types";

type QueueItem = { id: string };
type ListQueue<TItem extends QueueItem, TStatus extends string> = (status: TStatus, options: { cursor?: string | null; limit?: number }) => Promise<OrderQueuePage<TItem>>;
type ReadDetail<TDetail> = (id: string) => Promise<TDetail>;
type QueueState<TItem, TDetail> = {
  items: TItem[];
  selected: TDetail | null;
  loading: boolean;
  loadingMore: boolean;
  detailLoading: boolean;
  error: string;
  continuationError: string;
  detailError: string;
  nextCursor: string | null;
};

function emptyQueue<TItem, TDetail>(): QueueState<TItem, TDetail> {
  return { items: [], selected: null, loading: true, loadingMore: false, detailLoading: false, error: "", continuationError: "", detailError: "", nextCursor: null };
}

function message(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function useOrderQueue<TItem extends QueueItem, TDetail extends QueueItem, TStatus extends string>(status: TStatus, listQueue: ListQueue<TItem, TStatus>, readDetail: ReadDetail<TDetail>) {
  const scope = useMemo(() => ({ status, listQueue, readDetail }), [status, listQueue, readDetail]);
  const activeScope = useRef<typeof scope | null>(null);
  const [state, setState] = useState(() => ({ ...emptyQueue<TItem, TDetail>(), scope }));
  const pageOwner = useRef<object | null>(null);
  const nextCursor = useRef<string | null>(null);
  const selection = useRef<{ id: string } | null>(null);
  const detailOwner = useRef<object | null>(null);

  // Only committed filters/readers may own requests. An abandoned render cannot cancel them.
  useLayoutEffect(() => {
    activeScope.current = scope;
    return () => {
      activeScope.current = null;
      pageOwner.current = null;
      nextCursor.current = null;
      selection.current = null;
      detailOwner.current = null;
    };
  }, [scope]);

  const update = useCallback((change: (current: QueueState<TItem, TDetail>) => QueueState<TItem, TDetail>) => {
    if (activeScope.current !== scope) return;
    setState(current => activeScope.current === scope ? ({ ...change(current.scope === scope ? current : emptyQueue<TItem, TDetail>()), scope }) : current);
  }, [scope]);

  const load = useCallback(async (cursor: string | null) => {
    if (activeScope.current !== scope || (cursor && (pageOwner.current || cursor !== nextCursor.current))) return;
    const owner = {};
    pageOwner.current = owner;
    const current = () => activeScope.current === scope && pageOwner.current === owner;
    if (!cursor) nextCursor.current = null;
    update(state => cursor
      ? { ...state, loadingMore: true, continuationError: "" }
      : { ...state, loading: true, loadingMore: false, error: "", continuationError: "", nextCursor: null });
    try {
      const page = await scope.listQueue(scope.status, { cursor, limit: 20 });
      if (!current()) return;
      if (page.has_more !== Boolean(page.next_cursor) || (cursor && page.next_cursor === cursor)) throw new Error("订单队列续页协议无效");
      nextCursor.current = page.next_cursor;
      update(state => {
        const candidates = cursor ? [...state.items, ...page.items] : page.items;
        return { ...state, items: [...new Map(candidates.map(item => [item.id, item])).values()], nextCursor: page.next_cursor };
      });
    } catch (cause) {
      if (!current()) return;
      const text = message(cause, cursor ? "无法继续读取订单" : "无法读取订单队列");
      update(state => cursor ? { ...state, continuationError: text } : { ...state, error: text });
    } finally {
      if (current()) {
        pageOwner.current = null;
        update(state => ({ ...state, loading: false, loadingMore: false }));
      }
    }
  }, [scope, update]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) void load(null); });
    return () => { cancelled = true; };
  }, [load]);

  // Capture before an async write, so closing/reopening even the same order invalidates its UI receipt.
  const captureSelection = useCallback((id: string) => {
    const captured = selection.current;
    return () => activeScope.current === scope && captured !== null && captured.id === id && selection.current === captured;
  }, [scope]);

  const readSelected = useCallback(async (id: string, isSelected: () => boolean) => {
    if (!isSelected()) return null;
    const owner = {};
    detailOwner.current = owner;
    const current = () => isSelected() && detailOwner.current === owner;
    update(state => ({ ...state, selected: null, detailLoading: true, detailError: "" }));
    try {
      const detail = await scope.readDetail(id);
      if (!current()) return null;
      if (detail.id !== id) throw new Error("订单详情回执与当前选择不一致，请重新读取。");
      update(state => ({ ...state, selected: detail }));
      return detail;
    } catch (cause) {
      if (!current()) return null;
      update(state => ({ ...state, detailError: message(cause, "无法读取订单详情") }));
      return null;
    } finally {
      if (current()) {
        detailOwner.current = null;
        update(state => ({ ...state, detailLoading: false }));
      }
    }
  }, [scope, update]);

  const open = useCallback((id: string) => {
    if (activeScope.current !== scope) return Promise.resolve(null);
    selection.current = { id };
    return readSelected(id, captureSelection(id));
  }, [scope, readSelected, captureSelection]);

  const close = useCallback(() => {
    if (activeScope.current !== scope) return;
    selection.current = null;
    detailOwner.current = null;
    update(state => ({ ...state, selected: null, detailError: "", detailLoading: false }));
  }, [scope, update]);

  const refreshAfterWrite = useCallback(async (id: string) => {
    const isSelected = captureSelection(id);
    if (!isSelected()) return null;
    await load(null);
    return readSelected(id, isSelected);
  }, [captureSelection, load, readSelected]);

  // The caller has verified the exact write receipt against this detail. Keep it visible
  // even if the list refresh fails, and invalidate older detail/page requests.
  const acceptVerifiedDetail = useCallback((detail: TDetail) => {
    if (!captureSelection(detail.id)()) return;
    detailOwner.current = null;
    update(state => ({ ...state, selected: detail, detailLoading: false, detailError: "" }));
    void load(null);
  }, [captureSelection, load, update]);

  const visible = state.scope === scope ? state : emptyQueue<TItem, TDetail>();
  const loadMore = () => visible.nextCursor ? load(visible.nextCursor) : Promise.resolve();
  return {
    items: visible.items, selected: visible.selected, loading: visible.loading, loadingMore: visible.loadingMore,
    detailLoading: visible.detailLoading, error: visible.error, continuationError: visible.continuationError, detailError: visible.detailError,
    hasMore: Boolean(visible.nextCursor), loadMore, retry: () => load(null), retryMore: loadMore,
    open, close, refreshAfterWrite, captureSelection, acceptVerifiedDetail,
  };
}
