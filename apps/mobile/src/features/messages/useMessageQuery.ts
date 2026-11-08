import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { messageCenterCopy as copy } from "../../shared/messages/messageCenterCopy.ts";

export function messageFailure(error: unknown, fallback: string = copy.readFailure): string {
  return isMobileApiError(error) && error.message ? error.message : fallback;
}
export function useMessageQuery<T>(read: () => Promise<T>, active: boolean, revision: number, interval = 0) {
  const [state, setState] = useState<{ value: T | null; error: string | null; loading: boolean }>({ value: null, error: null, loading: true });
  const lease = useRef(0), request = useRef(0), current = useRef(false);
  const refresh = useCallback(async () => {
    if (!current.current || !active) return false;
    const owner = lease.current, ticket = ++request.current;
    try {
      const value = await read();
      if (!current.current || owner !== lease.current || ticket !== request.current) return false;
      setState({ value, error: null, loading: false }); return true;
    } catch (error) {
      if (current.current && owner === lease.current && ticket === request.current) setState(previous => ({ ...previous, error: messageFailure(error), loading: false }));
      return false;
    }
  }, [active, read]);
  useLayoutEffect(() => {
    lease.current++; current.current = active;
    if (!active) { setState({ value: null, error: null, loading: false }); return; }
    setState({ value: null, error: null, loading: true }); void refresh();
    const timer = interval ? setInterval(() => { void refresh(); }, interval) : null;
    return () => { current.current = false; lease.current++; if (timer) clearInterval(timer); };
  }, [active, revision, interval, refresh]);
  const accept = useCallback((update: (previous: T) => T) => {
    if (current.current) setState(previous => previous.value ? { ...previous, value: update(previous.value) } : previous);
  }, []);
  const isCurrent = useCallback(() => current.current, []);
  return { ...state, refresh, accept, isCurrent, lease };
}
