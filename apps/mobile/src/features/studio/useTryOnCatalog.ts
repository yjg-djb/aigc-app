import { useLayoutEffect, useRef, useState } from "react";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import type { TryOnItem, TryOnSource, TryOnSourceItem } from "../../shared/ai/agentClient/tryOn.ts";
import { tryOnSources } from "../../shared/ai/agentClient/tryOn.ts";
import { assessTryOnSelection, replaceTryOnGarment, selectedTryOnItems, toggleTryOnGarment } from "./tryOnSelection.ts";
import { agentWorkspaceError } from "../agents/useAgentWorkspace.ts";

type Page = { readonly items: readonly TryOnSourceItem[]; readonly nextAfter: string | null; readonly loading: boolean; readonly error: string | null };
const blank = (): Record<TryOnSource, Page> => ({ work: { items: [], nextAfter: null, loading: true, error: null },
  favorite: { items: [], nextAfter: null, loading: true, error: null }, cart: { items: [], nextAfter: null, loading: true, error: null } });
// Removed/expired works are not selectable cards. Keep the server cursor so a
// page of removed rows cannot hide valid works on a later page.
export const visibleTryOnItems = (items: readonly TryOnSourceItem[]) => items.filter(item => item.source !== "work" || item.unavailableReason !== "AI_TRY_ON_SOURCE_UNAVAILABLE");
/** View-owned selection spans all three existing tabs. Focus/account fences never submit generation. */
export function useTryOnCatalog(client: AgentWorkspaceClient | null, binding: string) {
  const [revision, setRevision] = useState(0);
  const [pages, setPages] = useState<{ client: AgentWorkspaceClient | null; binding: string; revision: number; rows: Record<TryOnSource, Page> }>({ client, binding, revision, rows: blank() });
  const [selection, setSelection] = useState<{ binding: string; items: readonly TryOnSourceItem[] }>({ binding, items: [] });
  const selectionRef = useRef(selection);
  if (selectionRef.current.binding !== binding) selectionRef.current = { binding, items: [] };
  const selectedItems = selectionRef.current.items;
  const updateSelection = (items: readonly TryOnSourceItem[]) => {
    const next = { binding, items }; selectionRef.current = next; setSelection(next);
  };
  const [activeSource, setActiveSource] = useState<TryOnSource>("work");
  const lease = useRef<{ client: AgentWorkspaceClient; live: boolean; busy: Set<TryOnSource>; controller: AbortController } | null>(null);
  const selectionRevision = useRef(0);
  const removed = useRef({ binding, ids: new Set<string>() });
  if (removed.current.binding !== binding) removed.current = { binding, ids: new Set() };
  const retained = (items: readonly TryOnSourceItem[]) => visibleTryOnItems(items).filter(item => item.source !== "work" || !removed.current.ids.has(item.id));
  const matching = pages.client === client && pages.binding === binding && pages.revision === revision;
  const refreshing = (): Record<TryOnSource, Page> => Object.fromEntries(tryOnSources.map(source => [source,
    { ...pages.rows[source], loading: true, error: null }])) as Record<TryOnSource, Page>;
  // Keep same-account card metadata while revalidating; private pixels still
  // expire with the client lease. An account change must start completely empty.
  const view = matching ? pages.rows : pages.binding === binding ? refreshing() : blank();
  if (!matching) setPages({ client, binding, revision, rows: view });
  const pagesRef = useRef(view);
  useLayoutEffect(() => { pagesRef.current = view; });
  useLayoutEffect(() => {
    if (!client) return;
    const owner = { client, live: true, busy: new Set<TryOnSource>(), controller: new AbortController() };
    lease.current = owner;
    for (const source of tryOnSources) void (async () => {
      try {
        const page = await client.tryOnSources(source, undefined, owner.controller.signal);
        if (!owner.live) return;
        setPages(current => current.client !== client ? current : { ...current, rows: { ...current.rows, [source]: { ...page, items: retained(page.items), loading: false, error: null } } });
      } catch (error) {
        if (owner.live) setPages(current => current.client !== client ? current : { ...current, rows: { ...current.rows,
          [source]: { items: [], nextAfter: null, loading: false, error: agentWorkspaceError(error, "read") } } });
      }
    })();
    return () => { owner.live = false; owner.controller.abort(); if (lease.current === owner) lease.current = null; };
  }, [client, binding, revision]);
  async function more(source: TryOnSource) {
    const owner = lease.current, page = view[source];
    if (!owner?.live || owner.client !== client || owner.busy.has(source) || !page.nextAfter) return;
    owner.busy.add(source);
    try {
      const next = await owner.client.tryOnSources(source, page.nextAfter, owner.controller.signal);
      if (owner.live) setPages(current => current.client !== client ? current : { ...current, rows: { ...current.rows,
        [source]: { items: retained([...page.items, ...next.items.filter(item => !page.items.some(prior => prior.id === item.id))]), nextAfter: next.nextAfter, loading: false, error: null } } });
    } catch (error) {
      if (owner.live) setPages(current => current.client !== client ? current : { ...current, rows: { ...current.rows,
        [source]: { ...current.rows[source], error: agentWorkspaceError(error, "read") } } });
    } finally { owner.busy.delete(source); }
  }
  async function restore(items: readonly TryOnItem[]) {
    const owner = lease.current, turn = selectionRevision.current;
    if (!owner?.live || owner.client !== client) return;
    const resolved = await Promise.all(items.map(item => owner.client.tryOnSource(item.source, item.id, owner.controller.signal)));
    selectedTryOnItems(resolved);
    if (resolved.some((item, index) => item.slot !== items[index]?.slot)) throw Error("AI_TRY_ON_SOURCE_CHANGED");
    if (owner.live && selectionRevision.current === turn) { selectionRevision.current++; updateSelection(resolved); }
  }
  return { pages: view, activeSource, selectedItems, activePage: view[activeSource],
    getSelectedItems() { return selectionRef.current.binding === binding ? selectionRef.current.items : []; },
    selectionVersion() { return selectionRevision.current; },
    replace(item: TryOnSourceItem, expectedVersion: number) {
      if (!lease.current?.live || lease.current.client !== client || selectionRef.current.binding !== binding) return "inactive" as const;
      const page = pagesRef.current[item.source];
      const candidate = page.items.find(value => value.id === item.id);
      if (page.loading || page.error || !candidate || candidate.garmentKey !== item.garmentKey || candidate.slot !== item.slot
        || candidate.unavailableReason !== item.unavailableReason || candidate.variantId !== item.variantId
        || candidate.productId !== item.productId || candidate.contentPath !== item.contentPath || candidate.title !== item.title) return "stale" as const;
      if (selectionRevision.current !== expectedVersion || item.source === "work" && removed.current.ids.has(item.id)
        || assessTryOnSelection(selectionRef.current.items, item) !== "conflict") return "stale" as const;
      selectionRevision.current++; updateSelection(replaceTryOnGarment(selectionRef.current.items, item));
      return "replaced" as const;
    },
    changeSource: setActiveSource, more, restore,
    clear() { selectionRevision.current++; updateSelection([]); },
    restoreItems(items: readonly TryOnSourceItem[]) {
      if (!lease.current?.live || lease.current.client !== client || selectionRef.current.binding !== binding) return false;
      selectionRevision.current++;
      updateSelection(items);
      return true;
    },
    cancelRestore() { selectionRevision.current++; },
    toggle(item: TryOnSourceItem) {
      if (!lease.current?.live || lease.current.client !== client || item.source === "work" && removed.current.ids.has(item.id)) return "inactive" as const;
      const current = selectionRef.current.binding === binding ? selectionRef.current.items : [];
      const result = assessTryOnSelection(current, item);
      if (result !== "add" && result !== "remove") return result;
      selectionRevision.current++;
      updateSelection(toggleTryOnGarment(current, item));
      return result;
    },
    reconcileWork(id: string, revoked: boolean) {
      selectionRevision.current++;
      if (revoked) removed.current.ids.add(id);
      updateSelection(selectionRef.current.binding === binding
        ? selectionRef.current.items.filter(item => item.source !== "work" || item.id !== id) : []);
      if (revoked) setPages(current => ({ ...current, rows: { ...current.rows,
        work: { ...current.rows.work, items: retained(current.rows.work.items) } } }));
      setRevision(value => value + 1);
    },
    refresh() { setRevision(value => value + 1); },
  };
}
