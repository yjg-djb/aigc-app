import { useEffect } from "react";

type AsyncLoad = () => void | Promise<void>;

export function useAsyncLoad(
  load: AsyncLoad,
  enabled = true,
  reloadKey?: unknown,
) {
  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void load();
    });

    return () => {
      cancelled = true;
    };
  }, [enabled, load, reloadKey]);
}
