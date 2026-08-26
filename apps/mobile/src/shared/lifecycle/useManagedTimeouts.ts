import { useCallback, useEffect, useRef } from "react";

type ManagedTimer = ReturnType<typeof setTimeout>;

export function useManagedTimeouts() {
  const timersRef = useRef(new Map<string, ManagedTimer>());

  const cancelTimeout = useCallback((key: string) => {
    const timer = timersRef.current.get(key);
    if (timer !== undefined) clearTimeout(timer);
    timersRef.current.delete(key);
  }, []);

  const cancelAllTimeouts = useCallback(() => {
    for (const timer of timersRef.current.values()) clearTimeout(timer);
    timersRef.current.clear();
  }, []);

  const scheduleTimeout = useCallback((key: string, callback: () => void, delay: number) => {
    const currentTimer = timersRef.current.get(key);
    if (currentTimer !== undefined) clearTimeout(currentTimer);

    const timer = setTimeout(() => {
      if (timersRef.current.get(key) === timer) timersRef.current.delete(key);
      callback();
    }, delay);
    timersRef.current.set(key, timer);
  }, []);

  useEffect(() => cancelAllTimeouts, [cancelAllTimeouts]);

  return { cancelAllTimeouts, cancelTimeout, scheduleTimeout } as const;
}
