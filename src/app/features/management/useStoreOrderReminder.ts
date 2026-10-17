import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../services/httpClient";

export const STORE_ORDER_REMINDER_INTERVAL_MS = 60_000;
const LIMIT = 50;
export const STORE_ORDER_REMINDER_PATH = `/api/merchant/orders?status=paid&limit=${LIMIT}`;
/** New after-sale requests wait on the store's first response before any deadline-driven escalation. */
export const STORE_AFTER_SALE_REMINDER_PATH = `/api/merchant/after-sales?status=pending_merchant&limit=${LIMIT}`;

export interface StoreOrderReminder { readonly count: number | null; readonly more: boolean; readonly arrived: number; readonly dismiss: () => void; }

/** Items waiting for the store, re-read every minute while the page is visible. Read-only; never writes. */
function useStorePendingReminder(enabled: boolean, storeId: string | null, path: string): StoreOrderReminder {
  const [state, setState] = useState<{ count: number | null; more: boolean; arrived: number }>({ count: null, more: false, arrived: 0 });
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    seen.current = null; setState({ count: null, more: false, arrived: 0 });
    if (!enabled || !storeId) return;
    let active = true, timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") { timer = setTimeout(poll, STORE_ORDER_REMINDER_INTERVAL_MS); return; }
      try {
        const page = await apiRequest<{ items?: { id?: unknown }[]; has_more?: boolean; next_cursor?: string | null }>(path);
        if (!active) return;
        const ids = (page.items ?? []).map(item => String(item.id)), previous = seen.current;
        const fresh = previous ? ids.filter(id => !previous.has(id)).length : 0;
        seen.current = new Set(ids);
        const more = page.has_more === true || (typeof page.next_cursor === "string" && page.next_cursor.length > 0);
        setState(current => ({ count: ids.length, more, arrived: fresh > 0 ? current.arrived + fresh : current.arrived }));
      } catch { /* A failed reminder poll is silent; the destination page shows authoritative errors. */ }
      if (active) timer = setTimeout(poll, STORE_ORDER_REMINDER_INTERVAL_MS);
    };
    void poll();
    const onVisible = () => { if (document.visibilityState === "visible") { if (timer) clearTimeout(timer); void poll(); } };
    document.addEventListener("visibilitychange", onVisible);
    return () => { active = false; if (timer) clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [enabled, storeId, path]);
  return { ...state, dismiss: () => setState(current => ({ ...current, arrived: 0 })) };
}

/** Paid fulfilments waiting for the store. */
export function useStoreOrderReminder(enabled: boolean, storeId: string | null): StoreOrderReminder {
  return useStorePendingReminder(enabled, storeId, STORE_ORDER_REMINDER_PATH);
}

/** After-sale requests waiting for the store's first response. */
export function useStoreAfterSaleReminder(enabled: boolean, storeId: string | null): StoreOrderReminder {
  return useStorePendingReminder(enabled, storeId, STORE_AFTER_SALE_REMINDER_PATH);
}

export function reminderBadge(reminder: Pick<StoreOrderReminder, "count" | "more">): string | null {
  return reminder.count ? `${reminder.count}${reminder.more ? "+" : ""}` : null;
}
