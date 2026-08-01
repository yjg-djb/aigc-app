import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

import {
  fetchQuery,
  getQuerySnapshot,
  primeQueryData,
  subscribeQuery,
} from "../query/queryClient";

type UseCachedQueryOptions<T> = {
  enabled?: boolean;
  initialData?: T;
  key: string;
  onError?: (error: unknown) => void;
  queryFn: () => Promise<T>;
  staleTimeMs?: number;
};

export function useCachedQuery<T>({
  enabled = true,
  initialData,
  key,
  onError,
  queryFn,
  staleTimeMs = 30_000,
}: UseCachedQueryOptions<T>) {
  if (initialData !== undefined) primeQueryData(key, initialData);

  const queryFnRef = useRef(queryFn);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    queryFnRef.current = queryFn;
    onErrorRef.current = onError;
  }, [onError, queryFn]);

  const subscribe = useCallback(
    (listener: () => void) => subscribeQuery(key, listener),
    [key],
  );
  const getSnapshot = useCallback(() => getQuerySnapshot<T>(key), [key]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const execute = useCallback((force: boolean) => (
    fetchQuery({
      force,
      key,
      queryFn: () => queryFnRef.current(),
      staleTimeMs,
    }).catch(error => {
      onErrorRef.current?.(error);
      throw error;
    })
  ), [key, staleTimeMs]);

  useEffect(() => {
    if (!enabled) return;
    void execute(false).catch(() => undefined);
  }, [enabled, execute]);

  const refresh = useCallback(() => execute(true), [execute]);

  return { ...snapshot, refresh };
}
