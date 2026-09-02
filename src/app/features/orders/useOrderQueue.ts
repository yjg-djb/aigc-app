import { useCallback, useEffect, useRef, useState } from "react";
import type { OrderQueuePage } from "./types";

type QueueItem = { id: string };
type ListQueue<TItem extends QueueItem, TStatus extends string> = (status: TStatus, options: { cursor?: string | null; limit?: number }) => Promise<OrderQueuePage<TItem>>;
type ReadDetail<TDetail> = (id: string) => Promise<TDetail>;

function message(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function useOrderQueue<TItem extends QueueItem, TDetail, TStatus extends string>(status: TStatus, listQueue: ListQueue<TItem, TStatus>, readDetail: ReadDetail<TDetail>) {
  const [items, setItems] = useState<TItem[]>([]);
  const [selected, setSelected] = useState<TDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");
  const [continuationError, setContinuationError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const pageRevision = useRef(0);
  const detailRevision = useRef(0);

  const load = useCallback(async (cursor: string | null) => {
    const revision = cursor ? pageRevision.current : ++pageRevision.current;
    if (cursor) {
      setLoadingMore(true);
      setContinuationError("");
    } else {
      setLoading(true);
      setError("");
    }
    try {
      const page = await listQueue(status, { cursor, limit:20 });
      if (revision !== pageRevision.current) return;
      if (page.has_more !== Boolean(page.next_cursor)) throw new Error("订单队列续页协议无效");
      setItems(current => {
        const candidates = cursor ? [...current, ...page.items] : page.items;
        return [...new Map(candidates.map(item => [item.id, item])).values()];
      });
      setNextCursor(page.next_cursor);
    } catch (cause) {
      if (revision !== pageRevision.current) return;
      const text = message(cause, cursor ? "无法继续读取订单" : "无法读取订单队列");
      if (cursor) setContinuationError(text);
      else setError(text);
    } finally {
      if (revision === pageRevision.current) {
        if (cursor) setLoadingMore(false);
        else setLoading(false);
      }
    }
  }, [listQueue, status]);

  useEffect(() => {
    const revision = ++detailRevision.current;
    queueMicrotask(() => {
      if (revision !== detailRevision.current) return;
      setSelected(null);
      setDetailError("");
      setNextCursor(null);
      void load(null);
    });
  }, [load]);

  const open = useCallback(async (id: string) => {
    const revision = ++detailRevision.current;
    setSelected(null);
    setDetailLoading(true);
    setDetailError("");
    try {
      const detail = await readDetail(id);
      if (revision !== detailRevision.current) return null;
      setSelected(detail);
      return detail;
    } catch (cause) {
      if (revision !== detailRevision.current) return null;
      setDetailError(message(cause, "无法读取订单详情"));
      return null;
    } finally {
      if (revision === detailRevision.current) setDetailLoading(false);
    }
  }, [readDetail]);

  const close = useCallback(() => {
    ++detailRevision.current;
    setSelected(null);
    setDetailError("");
    setDetailLoading(false);
  }, []);

  const refreshAfterWrite = useCallback(async (id: string) => {
    await load(null);
    return open(id);
  }, [load, open]);

  return {
    items, selected, loading, loadingMore, detailLoading, error, continuationError, detailError,
    hasMore:Boolean(nextCursor),
    loadMore:() => nextCursor ? load(nextCursor) : Promise.resolve(),
    retry:() => load(null),
    retryMore:() => nextCursor ? load(nextCursor) : Promise.resolve(),
    open, close, refreshAfterWrite,
  };
}
