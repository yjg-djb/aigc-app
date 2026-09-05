import { MobileApiError } from "../../platform/network/apiError.ts";
import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { createSessionBoundAiRepository } from "./aiSessionRepository.ts";
import { classifyAiTaskFailure, type AiTaskFailure } from "./aiTaskState.ts";
import type { AiDesignSessionSummary } from "./aiTypes.ts";

export type AiDesignListState = { readonly phase: "idle" | "loading" | "ready" | "unavailable"; readonly items: readonly AiDesignSessionSummary[]; readonly nextCursor: string | null; readonly page: number; readonly atLimit: boolean; readonly failure: AiTaskFailure | null };
export const initialAiDesignListState: AiDesignListState = { phase: "idle", items: [], nextCursor: null, page: 0, atLimit: false, failure: null };
export function createAiDesignListController(options: { readonly client: MobileApiClient; readonly binding: string; readonly currentBinding: () => string | null }) {
  let state = initialAiDesignListState, disposed = false, epoch = 0, active: AbortController | null = null;
  const listeners = new Set<() => void>(), cursors = new Set<string>(), ids = new Set<string>();
  const repository = createSessionBoundAiRepository(options.client, options.binding, () => disposed ? null : options.currentBinding());
  function publish(next: AiDesignListState) { state = next; for (const callback of listeners) callback(); }
  function valid() {
    if (disposed) return false;
    if (options.binding.length >= 16 && options.currentBinding() === options.binding) return true;
    disposed = true; epoch++; active?.abort(); active = null; cursors.clear(); ids.clear(); publish({ ...initialAiDesignListState, phase: "unavailable" }); listeners.clear(); return false;
  }
  function current(ticket: number) { return valid() && epoch === ticket; }
  async function read(next: boolean) {
    if (!valid() || active || next && (!state.nextCursor || state.atLimit)) return "blocked";
    const requested = next ? state.nextCursor : null, previous = state, ticket = ++epoch, abort = new AbortController(); active = abort;
    publish({ ...(next ? state : initialAiDesignListState), phase: "loading", failure: null });
    try {
      const page = await repository.listDesignSessions({ cursor: requested, limit: 20, signal: abort.signal });
      if (!current(ticket)) return "discarded";
      if (next && (page.nextCursor && cursors.has(page.nextCursor) || page.items.some(item => ids.has(item.id)))) throw new MobileApiError({ kind: "protocol", code: "AI_DESIGN_PAGE_CYCLE", message: "草稿分页重复，请返回最新列表重新读取。" });
      if (!next) { cursors.clear(); ids.clear(); }
      if (requested) cursors.add(requested); for (const item of page.items) ids.add(item.id);
      const number = next ? previous.page + 1 : 1;
      publish({ phase: "ready", items: page.items, nextCursor: page.nextCursor, page: number, atLimit: number >= 10 && page.nextCursor !== null, failure: null });
      return "ready";
    } catch (error) {
      if (!current(ticket)) return "discarded";
      publish({ ...(next ? previous : initialAiDesignListState), phase: next ? "ready" : "unavailable", failure: classifyAiTaskFailure(error, false) }); return "failed";
    } finally { if (epoch === ticket) active = null; }
  }
  return {
    getState: () => { valid(); return state; },
    subscribe(callback: () => void) { if (valid()) listeners.add(callback); return () => { listeners.delete(callback); }; },
    refresh: () => read(false), nextPage: () => read(true),
    pause() { if (!valid()) return; epoch++; active?.abort(); active = null; publish({ ...state, phase: state.page ? "ready" : "idle" }); },
    dispose() { disposed = true; epoch++; active?.abort(); active = null; state = initialAiDesignListState; cursors.clear(); ids.clear(); listeners.clear(); },
  };
}
