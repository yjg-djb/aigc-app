import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { createViewingHistoryClient, type ViewingHistoryClient, type ViewingHistoryEntry, type ViewingHistoryType } from "../../shared/history/viewingHistoryRepository.ts";

export type ViewingHistoryView =
  | { readonly status: "loading" }
  | { readonly status: "signed-out" }
  | { readonly status: "error"; readonly code: string }
  | { readonly status: "ready"; readonly items: readonly ViewingHistoryEntry[]; readonly nextCursor: string | null };

const MAX_LOADED = 200;
export const viewingAssetOrigin = () => mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : null;
const failureCode = (error: unknown) => isMobileApiError(error) ? error.code : "VIEWING_HISTORY_READ_FAILED";

/** Server-owned history for the signed-in account, re-read on every visit, filter change and foreground return. */
export function useViewingHistory(type: ViewingHistoryType | null) {
  const session = useMobileSession(), read = resolveCommerceReadSession(session), binding = read.binding;
  const signedOut = session.status === "signed-out" || session.status === "unverified";
  const { active, revision, client, isActive } = useScreenRequestGate(!!binding);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<ViewingHistoryView>({ status: "loading" });
  const [busy, setBusy] = useState<"more" | "clear" | "remove" | null>(null);
  const [actionFailure, setActionFailure] = useState<string | null>(null);
  const owner = useRef<{ readonly client: ViewingHistoryClient; live: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!binding || !active) { owner.current = null; setView(signedOut ? { status: "signed-out" } : { status: "loading" }); return; }
    const lease = { client: createViewingHistoryClient(client, binding, () => { if (!lease.live || !isActive()) throw Error("VIEWING_HISTORY_SCREEN_INACTIVE"); }, viewingAssetOrigin()), live: true };
    owner.current = lease;
    setView({ status: "loading" }); setActionFailure(null); setBusy(null);
    void lease.client.list(type, null).then(page => { if (lease.live) setView({ status: "ready", ...page }); },
      error => { if (lease.live) setView({ status: "error", code: failureCode(error) }); });
    return () => { lease.live = false; if (owner.current === lease) owner.current = null; };
  }, [binding, active, revision, client, isActive, type, attempt, signedOut]);
  const loadMore = useCallback(() => {
    const lease = owner.current;
    if (!lease || busy || view.status !== "ready" || !view.nextCursor || view.items.length >= MAX_LOADED) return;
    const current = view;
    setBusy("more"); setActionFailure(null);
    void lease.client.list(type, current.nextCursor).then(page => {
      if (!lease.live) return;
      const seen = new Set(current.items.map(item => `${item.type}:${item.id}`));
      setView({ status: "ready", items: [...current.items, ...page.items.filter(item => !seen.has(`${item.type}:${item.id}`))], nextCursor: page.nextCursor });
    }, error => { if (lease.live) setActionFailure(failureCode(error)); }).finally(() => { if (lease.live) setBusy(null); });
  }, [busy, type, view]);
  /** Resolves true only after the server confirmed the clear. */
  const clear = useCallback(async () => {
    const lease = owner.current;
    if (!lease || busy) return false;
    setBusy("clear"); setActionFailure(null);
    try {
      await lease.client.clear();
      if (lease.live) setView({ status: "ready", items: [], nextCursor: null });
      return true;
    } catch (error) {
      if (lease.live) setActionFailure(failureCode(error));
      return false;
    } finally { if (lease.live) setBusy(null); }
  }, [busy]);
  /** Deletes the chosen entries one by one; each disappears only after the server confirmed it. Resolves true when all did. */
  const remove = useCallback(async (entries: readonly ViewingHistoryEntry[]) => {
    const lease = owner.current;
    if (!lease || busy || view.status !== "ready" || !entries.length) return false;
    setBusy("remove"); setActionFailure(null);
    const gone = new Set<string>();
    try {
      for (const entry of entries) { await lease.client.remove(entry.type, entry.id); gone.add(`${entry.type}:${entry.id}`); }
      return true;
    } catch (error) {
      if (lease.live) setActionFailure(failureCode(error));
      return false;
    } finally {
      if (lease.live) {
        setView(current => current.status === "ready" ? { ...current, items: current.items.filter(item => !gone.has(`${item.type}:${item.id}`)) } : current);
        setBusy(null);
      }
    }
  }, [busy, view.status]);
  return { view, busy, actionFailure, capped: view.status === "ready" && view.items.length >= MAX_LOADED, loadMore, clear, remove, retry: () => setAttempt(value => value + 1) };
}
