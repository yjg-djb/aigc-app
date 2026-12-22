import { useLayoutEffect, useRef, useState } from "react";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { agentWorkspaceError } from "../agents/useAgentWorkspace.ts";
import { tryOnSources, type TryOnSource } from "../../shared/ai/agentClient/tryOn.ts";
import type { WearableInput, WearableSourceItem } from "../../shared/ai/agentClient/wearable.ts";
import { assessWearableSelection, replaceWearableConflict, toggleWearable, wearableViewChoices } from "./wearableSelection.ts";

type Page = { readonly items: readonly WearableSourceItem[]; readonly nextAfter: string | null; readonly loading: boolean; readonly error: string | null };
const blank = (): Record<TryOnSource, Page> => ({ work: { items: [], nextAfter: null, loading: true, error: null },
  favorite: { items: [], nextAfter: null, loading: true, error: null }, cart: { items: [], nextAfter: null, loading: true, error: null } });
const same = (a: WearableSourceItem, b: WearableSourceItem) => JSON.stringify(a) === JSON.stringify(b);

/** Selection and pending reads are scoped to the current account and capability lease. */
export function useWearableCatalog(client: AgentWorkspaceClient | null, binding: string, enabled: boolean) {
  const [revision, setRevision] = useState(0);
  const [pages, setPages] = useState<{ client: AgentWorkspaceClient | null; binding: string; revision: number; rows: Record<TryOnSource, Page> }>(
    { client, binding, revision, rows: blank() });
  const [selection, setSelection] = useState<{ binding: string; items: readonly WearableSourceItem[] }>({ binding, items: [] });
  const current = useRef(selection), selectionVersion = useRef(0);
  if (current.current.binding !== binding) { current.current = { binding, items: [] }; selectionVersion.current++; }
  const update = (items: readonly WearableSourceItem[]) => { const next = { binding, items }; current.current = next; setSelection(next); };
  const [activeSource, setActiveSource] = useState<TryOnSource>("work");
  const lease = useRef<{ client: AgentWorkspaceClient; active: boolean; controller: AbortController; busy: Set<TryOnSource> } | null>(null);
  const matching = pages.client === client && pages.binding === binding && pages.revision === revision;
  const view = matching ? pages.rows : blank();
  if (!matching) setPages({ client, binding, revision, rows: view });
  const latest = useRef(view); useLayoutEffect(() => { latest.current = view; });
  useLayoutEffect(() => {
    if (!client || !enabled) return;
    const owner = { client, active: true, controller: new AbortController(), busy: new Set<TryOnSource>() };
    lease.current = owner;
    for (const source of tryOnSources) void (async () => {
      try {
        const page = await client.wearableSources(source, undefined, owner.controller.signal);
        if (owner.active) setPages(current => current.client !== client || current.binding !== binding || current.revision !== revision ? current
          : { ...current, rows: { ...current.rows, [source]: { ...page, loading: false, error: null } } });
      } catch (error) {
        if (owner.active) setPages(current => current.client !== client || current.binding !== binding || current.revision !== revision ? current
          : { ...current, rows: { ...current.rows, [source]: { items: [], nextAfter: null, loading: false, error: agentWorkspaceError(error, "read") } } });
      }
    })();
    return () => { owner.active = false; owner.controller.abort(); if (lease.current === owner) lease.current = null; };
  }, [client, binding, revision, enabled]);
  const available = () => !!enabled && !!lease.current?.active && lease.current.client === client && current.current.binding === binding;
  async function more(source: TryOnSource) {
    const owner = lease.current, page = latest.current[source];
    if (!available() || !owner || owner.busy.has(source) || !page.nextAfter) return;
    owner.busy.add(source);
    try {
      const next = await owner.client.wearableSources(source, page.nextAfter, owner.controller.signal);
      if (owner.active) setPages(current => current.client !== owner.client || current.binding !== binding || current.revision !== revision ? current
        : { ...current, rows: { ...current.rows, [source]: { items: [...page.items, ...next.items.filter(item => !page.items.some(old => old.id === item.id))],
          nextAfter: next.nextAfter, loading: false, error: null } } });
    } catch (error) {
      if (owner.active) setPages(current => current.client !== owner.client || current.binding !== binding || current.revision !== revision ? current
        : { ...current, rows: { ...current.rows, [source]: { ...current.rows[source], error: agentWorkspaceError(error, "read") } } });
    } finally { owner.busy.delete(source); }
  }
  async function restore(items: WearableInput["items"]) {
    const owner = lease.current, turn = selectionVersion.current;
    if (!available() || !owner) throw Error("AI_WEARABLE_NOT_CONFIGURED");
    const resolved = await Promise.all(items.map(item => owner.client.wearableSource(item.source, item.id, owner.controller.signal)));
    wearableViewChoices(resolved);
    if (resolved.some((item, index) => item.slot !== items[index]?.slot)) throw Error("AI_TRY_ON_SOURCE_CHANGED");
    if (!owner.active || selectionVersion.current !== turn) throw Error("AI_TRY_ON_SOURCE_CHANGED");
    selectionVersion.current++; update(resolved); return resolved;
  }
  return { pages: view, activeSource, activePage: view[activeSource], selectedItems: current.current.items,
    getSelectedItems: () => current.current.binding === binding ? current.current.items : [],
    selectionVersion: () => selectionVersion.current, changeSource: setActiveSource, more, restore,
    cancelRestore() { selectionVersion.current++; },
    refresh: () => setRevision(value => value + 1),
    clear() { if (!available()) return; selectionVersion.current++; update([]); },
    restoreItems(items: readonly WearableSourceItem[]) {
      if (!available()) return false;
      selectionVersion.current++;
      update(items);
      return true;
    },
    remove(productKey: string) {
      if (!available()) return;
      const items = current.current.items.filter(item => item.productKey !== productKey);
      if (items.length !== current.current.items.length) { selectionVersion.current++; update(items); }
    },
    toggle(item: WearableSourceItem) {
      if (!available()) return "inactive" as const;
      const page = latest.current[item.source], candidate = page.items.find(value => value.id === item.id);
      if (page.loading || page.error || !candidate || !same(candidate, item)) return "stale" as const;
      const result = assessWearableSelection(current.current.items, item);
      if (result === "add" || result === "remove") { selectionVersion.current++; update(toggleWearable(current.current.items, item)); }
      return result;
    },
    replace(item: WearableSourceItem, expectedVersion: number) {
      if (!available()) return "inactive" as const;
      const page = latest.current[item.source], candidate = page.items.find(value => value.id === item.id);
      if (page.loading || page.error || !candidate || !same(candidate, item) || selectionVersion.current !== expectedVersion
        || assessWearableSelection(current.current.items, item) !== "conflict") return "stale" as const;
      selectionVersion.current++; update(replaceWearableConflict(current.current.items, item)); return "replaced" as const;
    },
    reconcileWork(id: string) {
      selectionVersion.current++;
      update(current.current.items.filter(item => item.source !== "work" || item.id !== id));
      setRevision(value => value + 1);
    },
  };
}
