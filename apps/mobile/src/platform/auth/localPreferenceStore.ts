import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

/** Approved platform/auth storage adapter for small non-sensitive per-account preferences
 * (such as search history and session-scoped after-sale drafts). Keeps expo-secure-store strictly inside src/platform/auth. */

export const AFTER_SALE_DRAFT_KEY_PREFIX = "ido_as_draft_v1_";
export const AFTER_SALE_DRAFT_INDEX_KEY = "ido_as_draft_idx_v1";
export const ALIPAY_CONSENT_KEY = "ido_alipay_consent_v1";
export const MAX_ACTIVE_AFTER_SALE_DRAFT_KEYS = 16;
export const MAX_TOTAL_TRACKED_AFTER_SALE_DRAFT_KEYS = 32;

type SecureStoreApi = {
  readonly WHEN_UNLOCKED_THIS_DEVICE_ONLY?: unknown;
  getItemAsync?: (key: string, options?: Record<string, unknown>) => Promise<string | null>;
  setItemAsync?: (key: string, value: string, options?: Record<string, unknown>) => Promise<void>;
  deleteItemAsync?: (key: string, options?: Record<string, unknown>) => Promise<void>;
};

export interface AfterSaleDraftIndexRecord {
  readonly v: 1;
  readonly scopeDigest: string;
  readonly keys: readonly string[];
  readonly pendingDeleteKeys: readonly string[];
}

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
let coldCleanupQueue: Promise<void> = Promise.resolve();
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

/** Strict read for safety-critical drafts: returns `null` ONLY when a working store positively reports absence;
 *  throws `LocalPreferenceReadError` when the store/read method is unavailable or rejects. */
export async function readLocalPreferenceStrict(key: string): Promise<string | null> {
  const store = await resolveStore();
  if (!store?.getItemAsync) {
    throw new LocalPreferenceReadError(
      "LOCAL_PREFERENCE_STORE_UNAVAILABLE",
      "本机安全存储暂不可用，无法读取暂存售后草稿，请重试恢复后再提交。",
    );
  }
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

// Serialize native operations so a late write cannot outlive a later revocation.
let alipayConsentQueue: Promise<void> = Promise.resolve();
function enqueueConsent<T>(work: () => Promise<T>): Promise<T> {
  const result = alipayConsentQueue.then(work);
  alipayConsentQueue = result.then(() => undefined, () => undefined);
  return result;
}

export async function readRememberedAlipayConsent(scopeDigest: string, policyVersion: string): Promise<boolean> {
  if (!scopeDigest || !policyVersion) return false;
  const raw = await enqueueConsent(() => readLocalPreference(ALIPAY_CONSENT_KEY));
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as { v?: unknown; scopeDigest?: unknown; policyVersion?: unknown };
    return parsed?.v === 1 && parsed.scopeDigest === scopeDigest && parsed.policyVersion === policyVersion;
  } catch {
    return false;
  }
}

export async function writeRememberedAlipayConsent(scopeDigest: string, policyVersion: string): Promise<void> {
  if (!scopeDigest || !policyVersion) return;
  const generation = sessionScopeGeneration;
  await enqueueConsent(async () => {
    if (generation !== sessionScopeGeneration || (boundSessionScopeDigest !== undefined && boundSessionScopeDigest !== scopeDigest)) return;
    await writeLocalPreference(ALIPAY_CONSENT_KEY, JSON.stringify({ v: 1, scopeDigest, policyVersion }));
  });
}

export async function clearRememberedAlipayConsent(): Promise<void> {
  await enqueueConsent(() => deleteLocalPreference(ALIPAY_CONSENT_KEY));
}

async function clearStaleAlipayConsent(nextScopeDigest: string | null): Promise<void> {
  if (!nextScopeDigest) {
    await deleteLocalPreference(ALIPAY_CONSENT_KEY);
    return;
  }
  const raw = await readLocalPreference(ALIPAY_CONSENT_KEY);
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as { v?: unknown; scopeDigest?: unknown };
    if (parsed?.v !== 1 || parsed.scopeDigest !== nextScopeDigest) {
      await deleteLocalPreference(ALIPAY_CONSENT_KEY);
    }
  } catch {
    await deleteLocalPreference(ALIPAY_CONSENT_KEY);
  }
}

/** Confirmed deletion for indexed drafts: returns true ONLY when deletion succeeded and optional readback confirms key is gone. */
export async function deleteLocalPreferenceConfirmed(key: string): Promise<boolean> {
  const store = await resolveStore();
  if (!store?.deleteItemAsync) return false;
  const options = storeOptions(store);
  try {
    await store.deleteItemAsync(key, options);
  } catch {
    return false;
  }
  if (typeof store.getItemAsync === "function") {
    try {
      const remaining = await store.getItemAsync(key, options);
      if (remaining !== null) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function sanitizeDraftKeys(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string" || !entry.startsWith(AFTER_SALE_DRAFT_KEY_PREFIX) || seen.has(entry)) continue;
    seen.add(entry);
    out.push(entry);
  }
  return out;
}

export function parseAfterSaleDraftIndex(raw: string | null): AfterSaleDraftIndexRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AfterSaleDraftIndexRecord>;
    if (!parsed || parsed.v !== 1 || typeof parsed.scopeDigest !== "string" || !Array.isArray(parsed.keys)) return null;
    const pendingDeleteKeys = sanitizeDraftKeys(parsed.pendingDeleteKeys);
    const pendingSet = new Set(pendingDeleteKeys);
    const keys = sanitizeDraftKeys(parsed.keys).filter(k => !pendingSet.has(k));
    return { v: 1, scopeDigest: parsed.scopeDigest, keys, pendingDeleteKeys };
  } catch {
    return null;
  }
}

export function serializeAfterSaleDraftIndex(
  scopeDigest: string,
  activeKeys: readonly string[],
  pendingDeleteKeys: readonly string[],
): string {
  const cleanPending = sanitizeDraftKeys(pendingDeleteKeys);
  const pendingSet = new Set(cleanPending);
  const cleanActive = sanitizeDraftKeys(activeKeys).filter(k => !pendingSet.has(k));
  return JSON.stringify(
    cleanPending.length > 0
      ? { v: 1, scopeDigest, keys: cleanActive, pendingDeleteKeys: cleanPending }
      : { v: 1, scopeDigest, keys: cleanActive },
  );
}

/** Attempts confirmed deletion for every tracked draft key; returns all keys that could NOT be confirmed deleted without truncation. */
export async function drainAfterSaleDraftDeletions(keys: Iterable<string>): Promise<readonly string[]> {
  const targets = sanitizeDraftKeys([...keys]);
  const failed: string[] = [];
  for (const key of targets) {
    const deleted = await deleteLocalPreferenceConfirmed(key);
    if (!deleted) failed.push(key);
  }
  return failed;
}

/** Updates or deletes the draft index ONLY after payload deletions are confirmed; retains every failed key in pendingDeleteKeys. */
export async function reconcilePersistedDraftIndexAfterDeletions(
  scopeDigest: string,
  activeKeys: readonly string[],
  failedDeleteKeys: readonly string[],
  existingRaw?: string | null,
): Promise<void> {
  const cleanPending = sanitizeDraftKeys(failedDeleteKeys);
  const pendingSet = new Set(cleanPending);
  const cleanActive = sanitizeDraftKeys(activeKeys).filter(k => !pendingSet.has(k));
  if (cleanActive.length === 0 && cleanPending.length === 0) {
    if (existingRaw === null) return;
    await deleteLocalPreferenceConfirmed(AFTER_SALE_DRAFT_INDEX_KEY);
    return;
  }
  const serialized = serializeAfterSaleDraftIndex(scopeDigest, cleanActive, cleanPending);
  if (existingRaw === serialized) return;
  try {
    await writeLocalPreferenceStrict(AFTER_SALE_DRAFT_INDEX_KEY, serialized);
  } catch {
    await writeLocalPreference(AFTER_SALE_DRAFT_INDEX_KEY, serialized);
  }
}

function enqueueColdCleanup(work: () => Promise<void>): Promise<void> {
  const run = coldCleanupQueue.then(work, work);
  coldCleanupQueue = run.then(() => undefined, () => undefined);
  return run;
}

/** Purges persisted after-sale drafts from a signed-out or prior account even when AfterSalesScreen was never opened.
 *  Any payload whose deletion fails stays recorded in `pendingDeleteKeys` so future restarts/transitions retry until clean. */
export async function notifySessionDraftScopeChanged(nextScope: string | null): Promise<void> {
  const nextScopeDigest = nextScope ? computeSessionDraftScopeDigest(nextScope) : null;
  if (nextScopeDigest === null || boundSessionScopeDigest !== nextScopeDigest) {
    sessionScopeGeneration += 1;
  }
  boundSessionScopeDigest = nextScopeDigest;
  const consentCleanup = enqueueConsent(() => clearStaleAlipayConsent(nextScopeDigest));
  if (sessionDraftListeners.size > 0) {
    const tasks: Promise<void>[] = [consentCleanup];
    for (const listener of sessionDraftListeners) {
      // Invoke listeners synchronously so each listener enqueues into its FIFO queue in exact call order.
      try {
        tasks.push(Promise.resolve(listener(nextScopeDigest)).catch(() => undefined));
      } catch {
        // Isolate listener errors.
      }
    }
    await Promise.all(tasks);
    return;
  }
  const draftsCleanup = enqueueColdCleanup(async () => {
    let raw: string | null;
    try {
      raw = await readLocalPreferenceStrict(AFTER_SALE_DRAFT_INDEX_KEY);
    } catch {
      // Keep index intact for retry on transient read/adapter failure rather than orphaning entries.
      return;
    }
    const parsed = parseAfterSaleDraftIndex(raw);
    if (!parsed) {
      if (raw !== null) await deleteLocalPreferenceConfirmed(AFTER_SALE_DRAFT_INDEX_KEY);
      return;
    }
    const isDifferentOrSignedOut = nextScopeDigest === null || parsed.scopeDigest !== nextScopeDigest;
    const targets = [
      ...parsed.pendingDeleteKeys,
      ...(isDifferentOrSignedOut ? parsed.keys : []),
    ];
    if (targets.length === 0 && !isDifferentOrSignedOut) return;
    const remainingFailed = await drainAfterSaleDraftDeletions(targets);
    const remainingActive = isDifferentOrSignedOut
      ? []
      : parsed.keys.filter(k => !remainingFailed.includes(k));
    const nextIndexScope = remainingActive.length > 0 && nextScopeDigest ? nextScopeDigest : "";
    await reconcilePersistedDraftIndexAfterDeletions(nextIndexScope, remainingActive, remainingFailed, raw);
  });
  await Promise.all([draftsCleanup, consentCleanup]);
}
