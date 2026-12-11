import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

/** Approved platform/auth storage adapter for small non-sensitive per-account preferences
 * (such as search history and session-scoped after-sale drafts). Keeps expo-secure-store strictly inside src/platform/auth. */

export const AFTER_SALE_DRAFT_KEY_PREFIX = "ido_as_draft_v1_";
export const AFTER_SALE_DRAFT_INDEX_KEY = "ido_as_draft_idx_v1";

type SecureStoreApi = {
  readonly WHEN_UNLOCKED_THIS_DEVICE_ONLY?: unknown;
  getItemAsync?: (key: string, options?: Record<string, unknown>) => Promise<string | null>;
  setItemAsync?: (key: string, value: string, options?: Record<string, unknown>) => Promise<void>;
  deleteItemAsync?: (key: string, options?: Record<string, unknown>) => Promise<void>;
};

type SessionDraftScopeListener = (nextScopeDigest: string | null) => Promise<void> | void;

export class LocalPreferencePersistError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LocalPreferencePersistError";
    this.code = code;
  }
}

export class LocalPreferenceReadError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LocalPreferenceReadError";
    this.code = code;
  }
}

let overrideStore: SecureStoreApi | null = null;
const sessionDraftListeners = new Set<SessionDraftScopeListener>();
/** Authoritative session draft scope & generation owned solely by session lifecycle transitions.
 * `undefined` = standalone pre-session state; `null` = signed-out; string = authenticated scope digest. */
let boundSessionScopeDigest: string | null | undefined = undefined;
let sessionScopeGeneration = 0;

async function resolveStore(): Promise<SecureStoreApi | null> {
  if (overrideStore) return overrideStore;
  try {
    const mod = (await import("expo-secure-store")) as unknown as SecureStoreApi;
    return typeof mod.getItemAsync === "function" ? mod : null;
  } catch {
    return null;
  }
}

function storeOptions(store: SecureStoreApi): Record<string, unknown> | undefined {
  return store.WHEN_UNLOCKED_THIS_DEVICE_ONLY !== undefined
    ? { keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
    : undefined;
}

export function resolveSessionDraftScope(session: {
  readonly sessionBinding?: string | null;
  readonly account?: { readonly accountId?: string | null } | null;
}): string | null {
  const accountId = session.account?.accountId?.trim();
  if (accountId) return `account:${accountId}`;
  const binding = session.sessionBinding?.trim();
  return binding ? `session:${binding}` : null;
}

export function computeSessionDraftScopeDigest(scope: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(scope))).slice(0, 24);
}

export function getSessionDraftGeneration(): number {
  return sessionScopeGeneration;
}

export function getBoundSessionDraftScopeDigest(): string | null | undefined {
  return boundSessionScopeDigest;
}

export function resetSessionDraftScopeStateForTests(): void {
  boundSessionScopeDigest = undefined;
  sessionScopeGeneration += 1;
}

export function registerSessionDraftScopeListener(listener: SessionDraftScopeListener): () => void {
  sessionDraftListeners.add(listener);
  return () => {
    sessionDraftListeners.delete(listener);
  };
}

export function setLocalPreferenceStoreForTests(store: SecureStoreApi | null): void {
  overrideStore = store;
}

export async function readLocalPreference(key: string): Promise<string | null> {
  const store = await resolveStore();
  if (!store?.getItemAsync) return null;
  try {
    return await store.getItemAsync(key, storeOptions(store));
  } catch {
    return null;
  }
}

/** Strict read for safety-critical drafts: distinguishes absent (`null`) from transient device read failure (throws). */
export async function readLocalPreferenceStrict(key: string): Promise<string | null> {
  const store = await resolveStore();
  if (!store?.getItemAsync) return null;
  try {
    return await store.getItemAsync(key, storeOptions(store));
  } catch (cause) {
    throw new LocalPreferenceReadError(
      "LOCAL_PREFERENCE_READ_FAILED",
      "读取本机暂存售后草稿失败，请重试恢复后再提交。",
      { cause },
    );
  }
}

export async function writeLocalPreference(key: string, value: string): Promise<void> {
  const store = await resolveStore();
  if (!store?.setItemAsync) return;
  try {
    await store.setItemAsync(key, value, storeOptions(store));
  } catch {
    // Best-effort non-sensitive local preference persistence.
  }
}

/** Verifiable write for pending idempotent requests: throws on unavailable store, write rejection, or readback mismatch. */
export async function writeLocalPreferenceStrict(key: string, value: string): Promise<void> {
  const store = await resolveStore();
  if (!store?.setItemAsync) {
    throw new LocalPreferencePersistError(
      "LOCAL_PREFERENCE_STORE_UNAVAILABLE",
      "本机安全存储暂不可用，无法保存待确认申请记录，请稍后重试。",
    );
  }
  const options = storeOptions(store);
  try {
    await store.setItemAsync(key, value, options);
  } catch (cause) {
    throw new LocalPreferencePersistError(
      "LOCAL_PREFERENCE_WRITE_FAILED",
      "保存待确认申请记录失败，本次未提交，请稍后重试。",
      { cause },
    );
  }
  if (typeof store.getItemAsync === "function") {
    let readBack: string | null;
    try {
      readBack = await store.getItemAsync(key, options);
    } catch (cause) {
      throw new LocalPreferencePersistError(
        "LOCAL_PREFERENCE_VERIFY_FAILED",
        "无法确认待确认申请记录已落盘，本次未提交，请稍后重试。",
        { cause },
      );
    }
    if (readBack !== value) {
      throw new LocalPreferencePersistError(
        "LOCAL_PREFERENCE_VERIFY_MISMATCH",
        "本机安全存储未能持久化待确认申请记录，本次未提交，请稍后重试。",
      );
    }
  }
}

export async function deleteLocalPreference(key: string): Promise<void> {
  const store = await resolveStore();
  if (!store?.deleteItemAsync) return;
  try {
    await store.deleteItemAsync(key, storeOptions(store));
  } catch {
    // Best-effort deletion.
  }
}

/** Purges persisted after-sale drafts from a signed-out or prior account even when AfterSalesScreen was never opened. */
export async function notifySessionDraftScopeChanged(nextScope: string | null): Promise<void> {
  const nextScopeDigest = nextScope ? computeSessionDraftScopeDigest(nextScope) : null;
  if (nextScopeDigest === null || boundSessionScopeDigest !== nextScopeDigest) {
    sessionScopeGeneration += 1;
  }
  boundSessionScopeDigest = nextScopeDigest;
  if (sessionDraftListeners.size > 0) {
    const tasks: Promise<void>[] = [];
    for (const listener of sessionDraftListeners) {
      tasks.push(Promise.resolve().then(() => listener(nextScopeDigest)).catch(() => undefined));
    }
    await Promise.all(tasks);
    return;
  }
  let raw: string | null;
  try {
    raw = await readLocalPreferenceStrict(AFTER_SALE_DRAFT_INDEX_KEY);
  } catch {
    // Keep index intact for retry on transient read failure rather than orphaning entries.
    return;
  }
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as { readonly v?: unknown; readonly scopeDigest?: unknown; readonly keys?: unknown };
    if (!parsed || parsed.v !== 1 || typeof parsed.scopeDigest !== "string" || !Array.isArray(parsed.keys)) return;
    if (nextScopeDigest !== null && parsed.scopeDigest === nextScopeDigest) return;
    for (const entry of parsed.keys) {
      if (typeof entry === "string" && entry.startsWith(AFTER_SALE_DRAFT_KEY_PREFIX)) {
        await deleteLocalPreference(entry);
      }
    }
    await deleteLocalPreference(AFTER_SALE_DRAFT_INDEX_KEY);
  } catch {
    await deleteLocalPreference(AFTER_SALE_DRAFT_INDEX_KEY);
  }
}
