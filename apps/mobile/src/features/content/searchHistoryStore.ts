import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { deleteLocalPreference, readLocalPreference, writeLocalPreference } from "../../platform/auth/localPreferenceStore.ts";

const MAX_HISTORY_ITEMS = 10;
const KEY_PREFIX = "ido_search_hist_v2_";

type ScopeState = {
  items: readonly string[];
  hydrated: boolean;
  epoch: number;
  queue: Promise<readonly string[]>;
};

const states = new Map<string, ScopeState>();

function storageKey(scope: string): string {
  const digest = bytesToHex(sha256(new TextEncoder().encode(scope))).slice(0, 24);
  return `${KEY_PREFIX}${digest}`;
}

function normalizeTerm(entry: string): string {
  return entry.normalize("NFKC").replace(/\s+/gu, " ").trim().slice(0, 80);
}

function sanitizeHistory(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const items: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const normalized = normalizeTerm(entry);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    items.push(normalized);
    if (items.length >= MAX_HISTORY_ITEMS) break;
  }
  return items;
}

function getScopeState(scope: string): ScopeState {
  let state = states.get(scope);
  if (!state) {
    state = { items: [], hydrated: false, epoch: 0, queue: Promise.resolve([]) };
    states.set(scope, state);
  }
  return state;
}

async function readFromDisk(scope: string): Promise<readonly string[]> {
  try {
    const raw = await readLocalPreference(storageKey(scope));
    return raw ? sanitizeHistory(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

async function persistToDisk(scope: string, items: readonly string[]): Promise<void> {
  const key = storageKey(scope);
  if (!items.length) {
    await deleteLocalPreference(key);
  } else {
    await writeLocalPreference(key, JSON.stringify(items));
  }
}

export function resolveSearchHistoryScope(session: {
  readonly status: string;
  readonly sessionBinding: string | null;
  readonly account?: { readonly accountId?: string | null } | null;
}): string {
  if (session.status !== "authenticated") return "guest";
  const accountId = session.account?.accountId?.trim();
  if (accountId) return `account:${accountId}`;
  return session.sessionBinding ? `session:${session.sessionBinding}` : "guest";
}

export function readCachedSearchHistory(scope: string): readonly string[] {
  return states.get(scope)?.items ?? [];
}

/** Loads persisted history without clobbering any optimistic writes or clears that happened during cold start. */
export function loadSearchHistory(scope: string): Promise<readonly string[]> {
  const state = getScopeState(scope);
  if (state.hydrated) return Promise.resolve(state.items);
  const startEpoch = state.epoch;
  state.queue = state.queue.then(async () => {
    if (state.hydrated || state.epoch !== startEpoch) return state.items;
    const disk = await readFromDisk(scope);
    if (state.epoch !== startEpoch) return state.items;
    state.items = sanitizeHistory([...state.items, ...disk]);
    state.hydrated = true;
    return state.items;
  });
  return state.queue;
}

/** Records a search term immediately in memory, then merges with cold-start disk history before persisting. */
export function recordSearchHistoryTerm(scope: string, rawTerm: string): Promise<readonly string[]> {
  const term = normalizeTerm(rawTerm);
  const state = getScopeState(scope);
  if (!term) return Promise.resolve(state.items);
  const optimistic = sanitizeHistory([term, ...state.items]);
  state.items = optimistic;
  const writeEpoch = state.epoch;
  state.queue = state.queue.then(async () => {
    if (state.epoch !== writeEpoch) return state.items;
    let base: readonly string[];
    if (!state.hydrated) {
      const disk = await readFromDisk(scope);
      if (state.epoch !== writeEpoch) return state.items;
      base = sanitizeHistory([term, ...state.items, ...disk]);
      state.hydrated = true;
    } else {
      base = sanitizeHistory([term, ...state.items]);
    }
    state.items = base;
    await persistToDisk(scope, base);
    return base;
  });
  return state.queue;
}

/** Removes a single search term safely after ensuring disk state is hydrated. */
export function removeSearchHistoryTerm(scope: string, rawTerm: string): Promise<readonly string[]> {
  const term = normalizeTerm(rawTerm);
  const state = getScopeState(scope);
  state.items = state.items.filter(item => item !== term);
  const writeEpoch = state.epoch;
  state.queue = state.queue.then(async () => {
    if (state.epoch !== writeEpoch) return state.items;
    let base: readonly string[];
    if (!state.hydrated) {
      const disk = await readFromDisk(scope);
      if (state.epoch !== writeEpoch) return state.items;
      base = sanitizeHistory([...state.items, ...disk]).filter(item => item !== term);
      state.hydrated = true;
    } else {
      base = state.items.filter(item => item !== term);
    }
    state.items = base;
    await persistToDisk(scope, base);
    return base;
  });
  return state.queue;
}

/** Clears all history for a scope and invalidates any in-flight cold-start read so cleared items cannot resurrect. */
export function clearSearchHistoryScope(scope: string): Promise<readonly string[]> {
  const state = getScopeState(scope);
  state.epoch += 1;
  state.hydrated = true;
  state.items = [];
  const clearEpoch = state.epoch;
  state.queue = state.queue.then(async () => {
    if (state.epoch !== clearEpoch) return state.items;
    await persistToDisk(scope, []);
    return state.items;
  });
  return state.queue;
}

export async function saveSearchHistory(scope: string, items: readonly string[]): Promise<void> {
  const clean = sanitizeHistory(items);
  const state = getScopeState(scope);
  state.epoch += 1;
  state.hydrated = true;
  state.items = clean;
  const writeEpoch = state.epoch;
  state.queue = state.queue.then(async () => {
    if (state.epoch !== writeEpoch) return state.items;
    await persistToDisk(scope, clean);
    return state.items;
  });
  await state.queue;
}

export function clearSearchHistoryCache(): void {
  states.clear();
}
