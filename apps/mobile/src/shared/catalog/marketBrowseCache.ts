import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { createScreenRequestGate } from "../../platform/navigation/screenRequestGate.ts";
import { classifyPublicReadFailure } from "../api/publicReadState.ts";

export type MarketReadSnapshot<T> = {
  readonly data: T | undefined;
  readonly error: MobileApiError | null;
  readonly refreshError: MobileApiError | null;
  readonly updateError: MobileApiError | null;
  readonly busy: "read" | "update" | null;
};
export type MarketReadLoader<T> = (client: MobileApiClient, previous: T | undefined) => Promise<T>;
type Reader<T> = { load: MarketReadLoader<T>; ttlMs: number };
type Flight = { gate: ReturnType<typeof createScreenRequestGate>; promise: Promise<void> };
export type MarketReadEntry<T> = {
  readonly owner: string;
  readonly sessionBinding: string | null;
  snapshot: MarketReadSnapshot<T>;
  readonly listeners: Set<() => void>;
  readonly readers: Map<object, Reader<T>>;
  revision: number;
  loadedRevision: number;
  updatedAt: number;
  touched: number;
  flight: Flight | null;
  expiry: ReturnType<typeof setTimeout> | null;
};
const empty = <T>(): MarketReadSnapshot<T> => ({ data: undefined, error: null, refreshError: null, updateError: null, busy: null });
const cancelled = () => new MobileApiError({ kind: "cancelled", code: "MARKET_READ_INACTIVE", message: "市场页面已暂停读取。" });

/** One bounded, in-memory server-read owner per account tree. No persistence, mutations or optimistic facts. */
export function createMarketBrowseCache(upstream: MobileApiClient, now = Date.now, maximumEntries = 16) {
  const entries = new Map<string, MarketReadEntry<unknown>>();
  let disposed = false;
  const publish = <T>(entry: MarketReadEntry<T>, snapshot: MarketReadSnapshot<T>) => {
    entry.snapshot = snapshot;
    for (const notify of entry.listeners) notify();
  };
  const cancel = <T>(entry: MarketReadEntry<T>) => {
    const flight = entry.flight;
    entry.flight = null;
    flight?.gate.close();
    if (entry.snapshot.busy) publish(entry, { ...entry.snapshot, busy: null });
  };
  const eraseOwner = (owner: string, error: MobileApiError) => {
    for (const entry of entries.values()) if (entry.owner === owner) {
      cancel(entry); entry.loadedRevision = -1; entry.updatedAt = 0;
      publish(entry, { ...empty(), error });
    }
  };
  const run = <T>(entry: MarketReadEntry<T>, kind: "read" | "update", load: MarketReadLoader<T>): Promise<void> => {
    const bind = (options: MobileApiRequestOptions = {}): MobileApiRequestOptions => {
      if (options.auth === "none") return options;
      if (entry.sessionBinding) return { ...options, expectedSessionBinding: entry.sessionBinding };
      // Optional public reads captured while signed out must not acquire a later account's token.
      if (options.auth === "optional") return { ...options, auth: "none" };
      throw new MobileApiError({ kind: "authentication", code: "MARKET_SESSION_UNAVAILABLE", message: "请登录后读取市场账户内容。" });
    };
    const boundClient: MobileApiClient = {
      request: (path, options) => upstream.request(path, bind(options)),
      requestWithMetadata: (path, options) => upstream.requestWithMetadata(path, bind(options)),
    };
    const gate = createScreenRequestGate(boundClient);
    gate.open();
    const previous = entry.snapshot.data, revision = entry.revision;
    const flight: Flight = { gate, promise: Promise.resolve() };
    entry.flight = flight;
    publish(entry, { ...entry.snapshot, busy: kind, error: null,
      ...(kind === "read" ? { refreshError: null } : { updateError: null }) });
    const current = () => entry.flight === flight && gate.isActive() && entry.readers.size > 0;
    flight.promise = Promise.resolve().then(() => {
      if (!current()) throw cancelled();
      return load(gate.client, previous);
    }).then(data => {
      if (!current()) throw cancelled();
      entry.flight = null;
      if (kind === "read") { entry.loadedRevision = revision; entry.updatedAt = now(); }
      publish(entry, { data, error: null, refreshError: kind === "read" ? null : entry.snapshot.refreshError, updateError: null, busy: null });
    }, cause => {
      if (!current()) throw cause;
      entry.flight = null;
      const error = classifyPublicReadFailure(cause);
      if (error.kind === "authentication" || error.status === 401 || error.status === 403) eraseOwner(entry.owner, error);
      else if (error.kind === "cancelled") publish(entry, { ...entry.snapshot, busy: null });
      else publish(entry, { ...entry.snapshot, busy: null,
        ...(previous === undefined ? { error } : kind === "read" ? { refreshError: error } : { updateError: error }) });
      throw error;
    }).finally(() => gate.close());
    return flight.promise;
  };
  const ensure = <T>(entry: MarketReadEntry<T>, force = false): Promise<void> => {
    const reader = [...entry.readers.values()].at(-1);
    if (!reader) return Promise.resolve();
    if (force) { entry.loadedRevision = -1; cancel(entry); }
    if (entry.flight) return entry.flight.promise;
    if (!force && entry.snapshot.data !== undefined && entry.loadedRevision === entry.revision
      && now() - entry.updatedAt < reader.ttlMs) return Promise.resolve();
    return run(entry, "read", reader.load);
  };
  return {
    entry<T>(owner: string, key: string, sessionBinding: string | null = null): MarketReadEntry<T> {
      const id = JSON.stringify([owner, key]);
      let entry = entries.get(id);
      if (!entry) {
        if (entries.size >= maximumEntries) {
          const victim = [...entries].filter(([, candidate]) => !candidate.readers.size && !candidate.listeners.size)
            .sort((a, b) => a[1].touched - b[1].touched)[0];
          if (!victim) throw new MobileApiError({ kind: "configuration", code: "MARKET_CACHE_CAPACITY", message: "市场读取项超出上限。" });
          cancel(victim[1]); if (victim[1].expiry) clearTimeout(victim[1].expiry); entries.delete(victim[0]);
        }
        entry = { owner, sessionBinding, snapshot: empty(), listeners: new Set(), readers: new Map(), revision: 0,
          loadedRevision: -1, updatedAt: 0, touched: now(), flight: null, expiry: null };
        entries.set(id, entry);
      }
      entry.touched = now();
      // Each business key has one repository-decoded payload type; the map itself never interprets that payload.
      return entry as MarketReadEntry<T>;
    },
    subscribe<T>(entry: MarketReadEntry<T>, listener: () => void) { entry.listeners.add(listener); return () => { entry.listeners.delete(listener); }; },
    watch<T>(entry: MarketReadEntry<T>, reader: Reader<T>, revision: number) {
      disposed = false;
      if (entry.expiry) { clearTimeout(entry.expiry); entry.expiry = null; }
      const token = {};
      entry.touched = now();
      entry.readers.set(token, reader);
      if (revision > entry.revision) { entry.revision = revision; cancel(entry); }
      // Failures are rendered from the snapshot; observation never creates an unhandled rejection.
      void ensure(entry).catch(() => undefined);
      return () => {
        if (!entry.readers.delete(token)) return;
        if (!entry.readers.size) {
          cancel(entry);
          if (!disposed) entry.expiry = setTimeout(() => {
            entry.expiry = null;
            if (!entry.readers.size) {
              entry.loadedRevision = -1; entry.updatedAt = 0;
              publish(entry, empty());
            }
          }, 5 * 60_000);
        }
      };
    },
    refresh: <T>(entry: MarketReadEntry<T>) => ensure(entry, true),
    update<T>(entry: MarketReadEntry<T>, load: (client: MobileApiClient, current: T) => Promise<T>): Promise<void> {
      if (!entry.readers.size || entry.snapshot.data === undefined || entry.flight) return Promise.resolve();
      return run(entry, "update", (client, previous) => load(client, previous!));
    },
    dispose() {
      disposed = true;
      for (const entry of entries.values()) {
        cancel(entry);
        if (entry.expiry) clearTimeout(entry.expiry);
        entry.expiry = null; entry.loadedRevision = -1; entry.updatedAt = 0;
        entry.snapshot = empty();
      }
      // Keep entry identities for React StrictMode's cleanup/setup cycle. On real
      // unmount this provider becomes unreachable; payloads and requests are already cleared.
    },
  };
}
export type MarketBrowseCache = ReturnType<typeof createMarketBrowseCache>;
