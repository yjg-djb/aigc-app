import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../services/httpClient";

export const STORE_ORDER_REMINDER_INTERVAL_MS = 60_000;
const LIMIT = 50;

export interface StoreOrderReminder { readonly count: number | null; readonly more: boolean; readonly arrived: number; readonly dismiss: () => void; }

/** Paid fulfilments waiting for the store, re-read every minute while the page is visible. Read-only; never writes. */
export function useStoreOrderReminder(enabled: boolean, storeId: string | null): StoreOrderReminder {
  const [state, setState] = useState<{ count: number | null; more: boolean; arrived: number }>({ count: null, more: false, arrived: 0 });
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    seen.current = null; setState({ count: null, more: false, arrived: 0 });
    if (!enabled || !storeId) return;
    let active = true, timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") { timer = setTimeout(poll, STORE_ORDER_REMINDER_INTERVAL_MS); return; }
      try {
        const page = await apiRequest<{ items?: { id?: unknown }[]; has_more?: boolean }>(`/api/merchant/orders?status=paid&limit=${LIMIT}`);
        if (!active) return;
        const ids = (page.items ?? []).map(item => String(item.id)), previous = seen.current;
        const fresh = previous ? ids.filter(id => !previous.has(id)).length : 0;
        seen.current = new Set(ids);
        setState(current => ({ count: ids.length, more: page.has_more === true, arrived: fresh > 0 ? current.arrived + fresh : current.arrived }));
      } catch { /* A failed reminder poll is silent; the order page shows authoritative errors. */ }
      if (active) timer = setTimeout(poll, STORE_ORDER_REMINDER_INTERVAL_MS);
    };
    void poll();
    const onVisible = () => { if (document.visibilityState === "visible") { if (timer) clearTimeout(timer); void poll(); } };
    document.addEventListener("visibilitychange", onVisible);
    return () => { active = false; if (timer) clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [enabled, storeId]);
  return { ...state, dismiss: () => setState(current => ({ ...current, arrived: 0 })) };
}

export function reminderBadge(reminder: Pick<StoreOrderReminder, "count" | "more">): string | null {
  return reminder.count ? `${reminder.count}${reminder.more ? "+" : ""}` : null;
}
