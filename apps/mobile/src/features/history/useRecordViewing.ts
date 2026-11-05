import { useLayoutEffect } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { createViewingHistoryClient, type ViewingHistoryType } from "../../shared/history/viewingHistoryRepository.ts";

/** Records a visible work or opened detail for a signed-in account. A failed record never blocks the page;
 * it is reported, not retried, because the next visit records again. */
export function useRecordViewing(type: ViewingHistoryType, id: string | null, minimumVisibleMs = 0) {
  const session = useMobileSession();
  const binding = id ? resolveCommerceReadSession(session).binding : null;
  const { active, client, isActive } = useScreenRequestGate(!!binding && !!id);
  useLayoutEffect(() => {
    if (!binding || !active || !id) return;
    let live = true;
    const history = createViewingHistoryClient(client, binding, () => { if (!live || !isActive()) throw Error("VIEWING_HISTORY_SCREEN_INACTIVE"); });
    const record = () => {
      if (!live || !isActive()) return;
      void history.record(type, id).catch(error => {
        if (live) console.warn("viewing_history_record_failed", isMobileApiError(error) ? error.code : "VIEWING_HISTORY_RECORD_FAILED");
      });
    };
    const timer = minimumVisibleMs > 0 ? setTimeout(record, minimumVisibleMs) : null;
    if (timer === null) record();
    return () => { live = false; if (timer !== null) clearTimeout(timer); };
  }, [active, binding, client, id, isActive, type, minimumVisibleMs]);
}
