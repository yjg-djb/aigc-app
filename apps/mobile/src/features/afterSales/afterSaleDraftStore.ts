import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

import {
  normalizeAfterSaleInput,
  type AfterSaleCreateInput,
  type AfterSaleStagedEvidence,
  type AfterSaleType,
} from "../../../../../clients/after-sales/contract.ts";
import {
  AFTER_SALE_DRAFT_INDEX_KEY,
  AFTER_SALE_DRAFT_KEY_PREFIX,
  computeSessionDraftScopeDigest,
  deleteLocalPreferenceConfirmed,
  drainAfterSaleDraftDeletions,
  getBoundSessionDraftScopeDigest,
  getSessionDraftGeneration,
  LocalPreferencePersistError,
  MAX_ACTIVE_AFTER_SALE_DRAFT_KEYS,
  MAX_TOTAL_TRACKED_AFTER_SALE_DRAFT_KEYS,
  parseAfterSaleDraftIndex,
  readLocalPreferenceStrict,
  reconcilePersistedDraftIndexAfterDeletions,
  registerSessionDraftScopeListener,
  resetSessionDraftScopeStateForTests,
  resolveSessionDraftScope,
  serializeAfterSaleDraftIndex,
  writeLocalPreferenceStrict,
  type AfterSaleDraftIndexRecord,
} from "../../platform/auth/localPreferenceStore.ts";
import type { AlbumFile } from "../../platform/media/materials/albumPicker.ts";

const DRAFT_KEY_PREFIX = AFTER_SALE_DRAFT_KEY_PREFIX;
const DRAFT_INDEX_KEY = AFTER_SALE_DRAFT_INDEX_KEY;
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_EVIDENCE_PHOTOS = 3;
const MAX_DISMISSED_IDS = 12;
const MAX_INDEX_ENTRIES = MAX_ACTIVE_AFTER_SALE_DRAFT_KEYS;
const VALID_TYPES = new Set<AfterSaleType>(["cancel_refund", "refund_only", "return_refund", "exchange", "reship"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SHA256_RE = /^[0-9a-f]{64}$/u;

export interface AfterSaleEvidenceDraftItem {
  readonly key: string;
  readonly name: string;
  readonly file: AlbumFile | null;
  readonly stagedId: string | null;
  readonly stagedFulfillmentId: string | null;
}

export interface AfterSalePendingSubmit {
  readonly idempotencyKey: string;
  readonly fingerprint: string;
  readonly input: AfterSaleCreateInput;
  readonly createdAt: number;
}

export interface AfterSaleFormDraft {
  readonly type: AfterSaleType | null;
  readonly reasonCode: string | null;
  readonly description: string;
  readonly evidenceItems: readonly AfterSaleEvidenceDraftItem[];
  readonly dismissedStagedIds: readonly string[];
  readonly pendingSubmit: AfterSalePendingSubmit | null;
  readonly updatedAt?: number;
  readonly expiresAt?: number;
}

interface PersistedDraftPayload {
  readonly v: 1;
  readonly scopeDigest: string;
  readonly fulfillmentId: string;
  readonly type: AfterSaleType | null;
  readonly reasonCode: string | null;
  readonly description: string;
  readonly stagedItems: readonly { readonly id: string; readonly name: string }[];
  readonly dismissedStagedIds: readonly string[];
  readonly pendingSubmit: AfterSalePendingSubmit | null;
  readonly updatedAt: number;
  readonly expiresAt: number;
}

const memoryDrafts = new Map<string, AfterSaleFormDraft>();
const trackedDiskKeys = new Set<string>();
let activeScopeDigest: string | null = null;
let localGeneration = 0;
let ioQueue: Promise<void> = Promise.resolve();

function digestHex(value: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(value)));
}

function scopeDigestOf(scope: string): string {
  return computeSessionDraftScopeDigest(scope);
}

function storageKey(scope: string, fulfillmentId: string): string {
  return `${DRAFT_KEY_PREFIX}${digestHex(`${scope}:${fulfillmentId}`).slice(0, 24)}`;
}

function memoryKey(scope: string, fulfillmentId: string): string {
  return `${scope}:${fulfillmentId}`;
}

export function getAfterSaleDraftSessionGeneration(): number {
  return getSessionDraftGeneration() + localGeneration;
}

export function resolveAfterSaleDraftScope(session: {
  readonly sessionBinding?: string | null;
  readonly account?: { readonly accountId?: string | null } | null;
}): string | null {
  return resolveSessionDraftScope(session);
}

export function computeAfterSaleSubmitFingerprint(input: AfterSaleCreateInput): string {
  const normalized = normalizeAfterSaleInput(input);
  return digestHex(JSON.stringify(normalized));
}

function canonicalCreateInput(input: AfterSaleCreateInput): AfterSaleCreateInput {
  const normalized = normalizeAfterSaleInput(input);
  return {
    fulfillmentId: normalized.fulfillmentId,
    requestType: normalized.requestType,
    reason: normalized.reason,
    reasonCode: normalized.reasonCode,
    ...(normalized.stagedEvidenceIds !== undefined ? { stagedEvidenceIds: [...normalized.stagedEvidenceIds] } : {}),
  };
}

export function buildPendingAfterSaleSubmit(
  idempotencyKey: string,
  input: AfterSaleCreateInput,
  now = Date.now(),
): AfterSalePendingSubmit {
  const normalizedKey = idempotencyKey.trim().toLowerCase();
  if (!UUID_RE.test(normalizedKey)) {
    throw new LocalPreferencePersistError("AFTER_SALE_PENDING_INVALID", "幂等标识无效，本次未提交。");
  }
  const canonical = canonicalCreateInput(input);
  return {
    idempotencyKey: normalizedKey,
    fingerprint: computeAfterSaleSubmitFingerprint(canonical),
    input: canonical,
    createdAt: now,
  };
}

function hasMeaningfulContent(draft: AfterSaleFormDraft): boolean {
  return draft.type !== null
    || draft.reasonCode !== null
    || draft.description.trim().length > 0
    || draft.evidenceItems.length > 0
    || draft.dismissedStagedIds.length > 0
    || draft.pendingSubmit !== null;
}

function sanitizeUuidList(raw: unknown, max: number): readonly string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const id = entry.trim().toLowerCase();
    if (!UUID_RE.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

function sanitizePendingSubmit(raw: unknown, expectedFulfillmentId: string): AfterSalePendingSubmit | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const idempotencyKey = typeof obj.idempotencyKey === "string" ? obj.idempotencyKey.trim().toLowerCase() : "";
  const fingerprint = typeof obj.fingerprint === "string" ? obj.fingerprint.trim().toLowerCase() : "";
  const createdAt = typeof obj.createdAt === "number" && Number.isFinite(obj.createdAt) ? obj.createdAt : 0;
  if (!UUID_RE.test(idempotencyKey) || !SHA256_RE.test(fingerprint) || createdAt <= 0) return null;
  if (!obj.input || typeof obj.input !== "object" || Array.isArray(obj.input)) return null;
  try {
    const canonical = canonicalCreateInput(obj.input as AfterSaleCreateInput);
    if (canonical.fulfillmentId !== expectedFulfillmentId.trim().toLowerCase()) return null;
    if (computeAfterSaleSubmitFingerprint(canonical) !== fingerprint) return null;
    return { idempotencyKey, fingerprint, input: canonical, createdAt };
  } catch {
    return null;
  }
}

function serializeDraft(scope: string, fulfillmentId: string, draft: AfterSaleFormDraft, now: number): PersistedDraftPayload {
  const stagedItems: { id: string; name: string }[] = [];
  const seenStaged = new Set<string>();
  for (const item of draft.evidenceItems) {
    if (!item.stagedId || item.stagedFulfillmentId !== fulfillmentId) continue;
    const id = item.stagedId.trim().toLowerCase();
    if (!UUID_RE.test(id) || seenStaged.has(id)) continue;
    seenStaged.add(id);
    stagedItems.push({ id, name: item.name.slice(0, 64) || "photo.jpg" });
    if (stagedItems.length >= MAX_EVIDENCE_PHOTOS) break;
  }
  const expiresAt = typeof draft.expiresAt === "number" && Number.isFinite(draft.expiresAt)
    ? draft.expiresAt
    : now + DRAFT_TTL_MS;
  return {
    v: 1,
    scopeDigest: scopeDigestOf(scope),
    fulfillmentId,
    type: draft.type && VALID_TYPES.has(draft.type) ? draft.type : null,
    reasonCode: typeof draft.reasonCode === "string" && draft.reasonCode.trim() ? draft.reasonCode.trim().slice(0, 64) : null,
    description: draft.description.slice(0, 300),
    stagedItems,
    dismissedStagedIds: sanitizeUuidList(draft.dismissedStagedIds, MAX_DISMISSED_IDS),
    pendingSubmit: sanitizePendingSubmit(draft.pendingSubmit, fulfillmentId),
    updatedAt: now,
    expiresAt,
  };
}

function deserializeDraft(raw: string, expectedScopeDigest: string, expectedFulfillmentId: string, now: number): { readonly expired: boolean; readonly draft: AfterSaleFormDraft | null } {
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedDraftPayload>;
    if (!parsed || typeof parsed !== "object" || parsed.v !== 1) return { expired: false, draft: null };
    if (parsed.scopeDigest !== expectedScopeDigest || parsed.fulfillmentId !== expectedFulfillmentId) return { expired: false, draft: null };
    const expiresAt = typeof parsed.expiresAt === "number" && Number.isFinite(parsed.expiresAt) ? parsed.expiresAt : 0;
    if (expiresAt <= now) return { expired: true, draft: null };
    const type = typeof parsed.type === "string" && VALID_TYPES.has(parsed.type as AfterSaleType) ? (parsed.type as AfterSaleType) : null;
    const reasonCode = typeof parsed.reasonCode === "string" && parsed.reasonCode.trim() ? parsed.reasonCode.trim().slice(0, 64) : null;
    const description = typeof parsed.description === "string" ? parsed.description.slice(0, 300) : "";
    const dismissedStagedIds = sanitizeUuidList(parsed.dismissedStagedIds, MAX_DISMISSED_IDS);
    const dismissedSet = new Set(dismissedStagedIds);
    const evidenceItems: AfterSaleEvidenceDraftItem[] = [];
    if (Array.isArray(parsed.stagedItems)) {
      const seen = new Set<string>();
      for (const entry of parsed.stagedItems) {
        if (!entry || typeof entry !== "object") continue;
        const id = typeof (entry as { id?: unknown }).id === "string" ? (entry as { id: string }).id.trim().toLowerCase() : "";
        const name = typeof (entry as { name?: unknown }).name === "string" ? (entry as { name: string }).name.slice(0, 64) : "photo.jpg";
        if (!UUID_RE.test(id) || seen.has(id) || dismissedSet.has(id)) continue;
        seen.add(id);
        evidenceItems.push({
          key: `staged:${id}`,
          name: name || "photo.jpg",
          file: null,
          stagedId: id,
          stagedFulfillmentId: expectedFulfillmentId,
        });
        if (evidenceItems.length >= MAX_EVIDENCE_PHOTOS) break;
      }
    }
    const pendingSubmit = sanitizePendingSubmit(parsed.pendingSubmit, expectedFulfillmentId);
    const draft: AfterSaleFormDraft = {
      type,
      reasonCode,
      description,
      evidenceItems,
      dismissedStagedIds,
      pendingSubmit,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : now,
      expiresAt,
    };
    return { expired: false, draft: hasMeaningfulContent(draft) ? draft : null };
  } catch {
    return { expired: false, draft: null };
  }
}

async function readIndexStrictWithRaw(): Promise<{ readonly raw: string | null; readonly record: AfterSaleDraftIndexRecord | null }> {
  const raw = await readLocalPreferenceStrict(DRAFT_INDEX_KEY);
  return { raw, record: parseAfterSaleDraftIndex(raw) };
}

function isScopeAuthorized(digest: string, expectedGeneration?: number): boolean {
  if (expectedGeneration !== undefined && expectedGeneration !== getAfterSaleDraftSessionGeneration()) {
    return false;
  }
  const bound = getBoundSessionDraftScopeDigest();
  if (bound !== undefined && bound !== digest) {
    return false;
  }
  return true;
}

/** Reconciles the on-disk index for `expectedScopeDigest`, draining any prior-scope keys and pending deletes
 *  while preserving any key whose deletion failed so it stays discoverable and never resurfaces as an active draft.
 *  Must only be invoked from inside `ioQueue`. */
async function reconcileDiskScopeStrict(expectedScopeDigest: string, expectedGeneration?: number): Promise<AfterSaleDraftIndexRecord | null> {
  if (!isScopeAuthorized(expectedScopeDigest, expectedGeneration)) return null;
  const { raw, record: existing } = await readIndexStrictWithRaw();
  if (!isScopeAuthorized(expectedScopeDigest, expectedGeneration)) return null;
  if (!existing) {
    if (raw !== null) await deleteLocalPreferenceConfirmed(DRAFT_INDEX_KEY);
    return { v: 1, scopeDigest: expectedScopeDigest, keys: [], pendingDeleteKeys: [] };
  }

  const scopeMismatch = existing.scopeDigest !== expectedScopeDigest;
  const toDelete = [
    ...existing.pendingDeleteKeys,
    ...(scopeMismatch ? existing.keys : []),
  ];
  if (toDelete.length === 0 && !scopeMismatch) return existing;

  const remainingFailed = await drainAfterSaleDraftDeletions(toDelete);
  for (const key of toDelete) {
    if (!remainingFailed.includes(key)) trackedDiskKeys.delete(key);
  }
  if (!isScopeAuthorized(expectedScopeDigest, expectedGeneration)) return null;
  const activeKeys = scopeMismatch
    ? []
    : existing.keys.filter(k => !remainingFailed.includes(k));
  const nextScope = activeKeys.length > 0 ? expectedScopeDigest : "";
  await reconcilePersistedDraftIndexAfterDeletions(nextScope, activeKeys, remainingFailed, raw);
  return {
    v: 1,
    scopeDigest: expectedScopeDigest,
    keys: activeKeys,
    pendingDeleteKeys: remainingFailed,
  };
}

function ensureAuthorizedMemoryScope(scope: string, expectedGeneration?: number): string | null {
  const digest = scopeDigestOf(scope);
  if (!isScopeAuthorized(digest, expectedGeneration)) return null;
  if (activeScopeDigest !== null && activeScopeDigest !== digest) {
    localGeneration += 1;
    memoryDrafts.clear();
  }
  activeScopeDigest = digest;
  return digest;
}

function enqueueIoResult<T>(work: () => Promise<T>): Promise<T> {
  const run = ioQueue.then(work, work);
  ioQueue = run.then(() => undefined, () => undefined);
  return run;
}

function enqueueIo(work: () => Promise<void>): Promise<void> {
  return enqueueIoResult(work);
}

function handleSessionScopeChange(nextScopeDigest: string | null): Promise<void> {
  const changed = nextScopeDigest === null || (activeScopeDigest !== null && activeScopeDigest !== nextScopeDigest);
  if (changed) {
    memoryDrafts.clear();
  }
  activeScopeDigest = nextScopeDigest;
  return enqueueIo(async () => {
    let raw: string | null = null;
    let idx: AfterSaleDraftIndexRecord | null = null;
    let indexReadable = true;
    try {
      const read = await readIndexStrictWithRaw();
      raw = read.raw;
      idx = read.record;
    } catch {
      indexReadable = false;
    }
    const scopeMismatch = idx !== null && (nextScopeDigest === null || idx.scopeDigest !== nextScopeDigest);
    const hasPendingDeletes = (idx?.pendingDeleteKeys.length ?? 0) > 0;
    const hasCorruptIndex = idx === null && raw !== null;
    if (!changed && !scopeMismatch && !hasPendingDeletes && !hasCorruptIndex) return;

    const keysToDelete = new Set<string>();
    if (idx) {
      for (const key of idx.pendingDeleteKeys) keysToDelete.add(key);
      if (scopeMismatch) {
        for (const key of idx.keys) keysToDelete.add(key);
      }
    }
    if (changed || scopeMismatch) {
      for (const key of trackedDiskKeys) keysToDelete.add(key);
    }

    const remainingFailed = await drainAfterSaleDraftDeletions(keysToDelete);
    for (const key of keysToDelete) {
      if (!remainingFailed.includes(key)) trackedDiskKeys.delete(key);
    }
    // Never discard an unreadable index; because handleSessionScopeChange executes strictly FIFO inside ioQueue
    // before any subsequent scope transition or write, always commit the reconciled/tombstoned index here.
    if (!indexReadable) return;
    const retainedActive = (!scopeMismatch && idx && nextScopeDigest !== null)
      ? idx.keys.filter(k => !remainingFailed.includes(k))
      : [];
    const nextIndexScope = retainedActive.length > 0 && nextScopeDigest ? nextScopeDigest : "";
    await reconcilePersistedDraftIndexAfterDeletions(nextIndexScope, retainedActive, remainingFailed, raw);
  });
}

registerSessionDraftScopeListener(handleSessionScopeChange);

export function readAfterSaleDraft(scope: string, fulfillmentId: string, now = Date.now()): AfterSaleFormDraft | null {
  const digest = ensureAuthorizedMemoryScope(scope);
  if (!digest) return null;
  const cached = memoryDrafts.get(memoryKey(scope, fulfillmentId)) ?? null;
  if (cached?.expiresAt !== undefined && cached.expiresAt <= now) {
    memoryDrafts.delete(memoryKey(scope, fulfillmentId));
    return null;
  }
  return cached;
}

/** Loads persisted draft strictly inside the single FIFO `ioQueue`:
 *  - Serializes index reconciliation, expiry deletion, and index writeback against concurrent writes/submits/cleanups;
 *  - Returns `null` only when a healthy store confirms absence (or key is not an active indexed draft);
 *  - Throws `LocalPreferenceReadError` on missing adapter or transient device read failure without modifying disk. */
export function loadAfterSaleDraft(scope: string, fulfillmentId: string, now = Date.now()): Promise<AfterSaleFormDraft | null> {
  const digest = ensureAuthorizedMemoryScope(scope);
  if (!digest) return Promise.resolve(null);
  const readGen = getAfterSaleDraftSessionGeneration();
  return enqueueIoResult(async () => {
    if (!isScopeAuthorized(digest, readGen)) return null;
    const cached = readAfterSaleDraft(scope, fulfillmentId, now);
    if (cached) return cached;
    const key = storageKey(scope, fulfillmentId);
    const idx = await reconcileDiskScopeStrict(digest, readGen);
    if (!idx || !isScopeAuthorized(digest, readGen)) return null;
    // Only keys registered as active in the current scope's index may be loaded; tombstoned or unindexed keys never resurface.
    if (idx.pendingDeleteKeys.includes(key) || !idx.keys.includes(key)) return null;
    const raw = await readLocalPreferenceStrict(key);
    if (!isScopeAuthorized(digest, readGen)) return null;
    if (!raw) return null;
    const decoded = deserializeDraft(raw, digest, fulfillmentId, now);
    if (decoded.expired || !decoded.draft) {
      if (decoded.expired && isScopeAuthorized(digest, readGen)) {
        const deleted = await deleteLocalPreferenceConfirmed(key);
        const remainingActive = idx.keys.filter(k => k !== key);
        if (deleted) {
          trackedDiskKeys.delete(key);
          await reconcilePersistedDraftIndexAfterDeletions(
            remainingActive.length > 0 ? digest : "",
            remainingActive,
            idx.pendingDeleteKeys,
          );
        } else {
          await reconcilePersistedDraftIndexAfterDeletions(
            remainingActive.length > 0 ? digest : "",
            remainingActive,
            [...idx.pendingDeleteKeys, key],
          );
        }
      }
      return null;
    }
    memoryDrafts.set(memoryKey(scope, fulfillmentId), decoded.draft);
    return decoded.draft;
  });
}

type DraftIndexAdmissionResult =
  | { readonly ok: true; readonly nextKeys: readonly string[]; readonly nextPendingDeletes: readonly string[] }
  | { readonly ok: false; readonly code: "LOCAL_PREFERENCE_PENDING_DELETE_BLOCKED" | "LOCAL_PREFERENCE_INDEX_FULL"; readonly message: string };

/** Shared admission check for both submit-persistence and autosave:
 *  1) Never re-activate a tombstoned key whose prior logged-out/cleared payload failed to delete (prevents zombie resurrection on crash/write error);
 *  2) Enforce bounded total capacity (active + pendingDelete <= MAX_TOTAL_TRACKED_AFTER_SALE_DRAFT_KEYS) BEFORE writing any new payload so every
 *     persisted payload can always fit in pendingDeleteKeys without overflowing or losing cleanup records. */
async function prepareDraftIndexForWrite(
  digest: string,
  diskKey: string,
  idx: AfterSaleDraftIndexRecord,
  writeGen: number,
): Promise<DraftIndexAdmissionResult | null> {
  if (idx.pendingDeleteKeys.includes(diskKey)) {
    return {
      ok: false,
      code: "LOCAL_PREFERENCE_PENDING_DELETE_BLOCKED",
      message: "旧草稿记录尚未完成清理，本次未提交，请稍后重试。",
    };
  }
  const alreadyActive = idx.keys.includes(diskKey);
  if (!alreadyActive && idx.keys.length + idx.pendingDeleteKeys.length >= MAX_TOTAL_TRACKED_AFTER_SALE_DRAFT_KEYS) {
    return {
      ok: false,
      code: "LOCAL_PREFERENCE_INDEX_FULL",
      message: "本机待清理的旧售后草稿记录过多，暂无法新建草稿，请稍后重试。",
    };
  }
  const nextKeys = [diskKey, ...idx.keys.filter(k => k !== diskKey)].slice(0, MAX_INDEX_ENTRIES);
  const evicted = idx.keys.filter(k => k !== diskKey && !nextKeys.includes(k));
  const failedEvictions = evicted.length > 0 ? await drainAfterSaleDraftDeletions(evicted) : [];
  for (const staleKey of evicted) {
    if (!failedEvictions.includes(staleKey)) trackedDiskKeys.delete(staleKey);
  }
  if (!isScopeAuthorized(digest, writeGen)) return null;
  const nextPendingDeletes = [...idx.pendingDeleteKeys, ...failedEvictions];
  if (!alreadyActive && nextKeys.length + nextPendingDeletes.length > MAX_TOTAL_TRACKED_AFTER_SALE_DRAFT_KEYS) {
    const keptActive = idx.keys.filter(k => !evicted.includes(k));
    await reconcilePersistedDraftIndexAfterDeletions(
      keptActive.length > 0 ? digest : "",
      keptActive,
      nextPendingDeletes,
    );
    return {
      ok: false,
      code: "LOCAL_PREFERENCE_INDEX_FULL",
      message: "本机待清理的旧售后草稿记录过多，暂无法新建草稿，请稍后重试。",
    };
  }
  return { ok: true, nextKeys, nextPendingDeletes };
}

/** Verifiable write-ahead persistence required before firing a first-time create POST:
 *  1) Reject if `diskKey` is still tombstoned or total tracked capacity is full;
 *  2) Register diskKey in DRAFT_INDEX_KEY first (strict + readback) while preserving all undrained pendingDeleteKeys;
 *  3) Write payload to diskKey (strict + readback);
 *  4) Enforce active session generation & bound scope throughout. */
export function persistPendingAfterSaleSubmit(
  scope: string,
  fulfillmentId: string,
  draft: AfterSaleFormDraft,
  now = Date.now(),
  expectedGeneration?: number,
): Promise<AfterSalePendingSubmit> {
  const digest = ensureAuthorizedMemoryScope(scope, expectedGeneration);
  if (!digest) {
    return Promise.reject(new LocalPreferencePersistError("LOCAL_PREFERENCE_SCOPE_CHANGED", "登录状态已变化，本次未提交，请重新确认。"));
  }
  const validatedPending = sanitizePendingSubmit(draft.pendingSubmit, fulfillmentId);
  if (!validatedPending) {
    return Promise.reject(new LocalPreferencePersistError("AFTER_SALE_PENDING_INVALID", "待确认申请内容无效，本次未提交。"));
  }
  const writeGen = expectedGeneration ?? getAfterSaleDraftSessionGeneration();
  const memKey = memoryKey(scope, fulfillmentId);
  const diskKey = storageKey(scope, fulfillmentId);
  const normalized: AfterSaleFormDraft = {
    ...draft,
    pendingSubmit: validatedPending,
    updatedAt: now,
    expiresAt: draft.expiresAt ?? now + DRAFT_TTL_MS,
  };
  const payloadJson = JSON.stringify(serializeDraft(scope, fulfillmentId, normalized, now));
  return enqueueIoResult(async () => {
    const idx = await reconcileDiskScopeStrict(digest, writeGen);
    if (!idx || !isScopeAuthorized(digest, writeGen)) {
      throw new LocalPreferencePersistError("LOCAL_PREFERENCE_SCOPE_CHANGED", "登录状态已变化，本次未提交，请重新确认。");
    }
    const admission = await prepareDraftIndexForWrite(digest, diskKey, idx, writeGen);
    if (!admission || !isScopeAuthorized(digest, writeGen)) {
      throw new LocalPreferencePersistError("LOCAL_PREFERENCE_SCOPE_CHANGED", "登录状态已变化，本次未提交，请重新确认。");
    }
    if (!admission.ok) {
      throw new LocalPreferencePersistError(admission.code, admission.message);
    }
    // Step 1 (Write-Ahead Index): register key in index BEFORE writing payload bytes, preserving all undrained deletes!
    trackedDiskKeys.add(diskKey);
    await writeLocalPreferenceStrict(DRAFT_INDEX_KEY, serializeAfterSaleDraftIndex(digest, admission.nextKeys, admission.nextPendingDeletes));
    if (!isScopeAuthorized(digest, writeGen)) {
      if (await deleteLocalPreferenceConfirmed(diskKey)) trackedDiskKeys.delete(diskKey);
      throw new LocalPreferencePersistError("LOCAL_PREFERENCE_SCOPE_CHANGED", "登录状态已变化，本次未提交，请重新确认。");
    }
    // Step 2 (Payload): write and verify payload only after index registration succeeded!
    await writeLocalPreferenceStrict(diskKey, payloadJson);
    if (!isScopeAuthorized(digest, writeGen)) {
      if (await deleteLocalPreferenceConfirmed(diskKey)) trackedDiskKeys.delete(diskKey);
      throw new LocalPreferencePersistError("LOCAL_PREFERENCE_SCOPE_CHANGED", "登录状态已变化，本次未提交，请重新确认。");
    }
    memoryDrafts.set(memKey, normalized);
    return validatedPending;
  });
}

async function deleteSingleDraftKeyAndUpdateIndex(
  digest: string,
  diskKey: string,
  idx: AfterSaleDraftIndexRecord,
  writeGen: number,
): Promise<void> {
  const keyWasTracked = idx.keys.includes(diskKey) || idx.pendingDeleteKeys.includes(diskKey) || trackedDiskKeys.has(diskKey);
  if (!keyWasTracked) {
    let existingPayload: string | null;
    try {
      existingPayload = await readLocalPreferenceStrict(diskKey);
    } catch {
      existingPayload = "unknown";
    }
    if (existingPayload === null) return;
  }
  const deleted = await deleteLocalPreferenceConfirmed(diskKey);
  if (deleted) trackedDiskKeys.delete(diskKey);
  if (!isScopeAuthorized(digest, writeGen)) return;
  const remainingActive = idx.keys.filter(k => k !== diskKey);
  const nextPendingDeletes = deleted
    ? idx.pendingDeleteKeys.filter(k => k !== diskKey)
    : [...idx.pendingDeleteKeys, diskKey];
  await reconcilePersistedDraftIndexAfterDeletions(
    remainingActive.length > 0 ? digest : "",
    remainingActive,
    nextPendingDeletes,
  );
}

export function writeAfterSaleDraft(
  scope: string,
  fulfillmentId: string,
  draft: AfterSaleFormDraft,
  now = Date.now(),
  expectedGeneration?: number,
): Promise<void> {
  const digest = ensureAuthorizedMemoryScope(scope, expectedGeneration);
  if (!digest) return Promise.resolve();
  const writeGen = expectedGeneration ?? getAfterSaleDraftSessionGeneration();
  const memKey = memoryKey(scope, fulfillmentId);
  const diskKey = storageKey(scope, fulfillmentId);
  if (!hasMeaningfulContent(draft)) {
    memoryDrafts.delete(memKey);
    return enqueueIo(async () => {
      let idx: AfterSaleDraftIndexRecord | null;
      try {
        idx = await reconcileDiskScopeStrict(digest, writeGen);
      } catch {
        return;
      }
      if (!idx || !isScopeAuthorized(digest, writeGen)) return;
      await deleteSingleDraftKeyAndUpdateIndex(digest, diskKey, idx, writeGen);
    });
  }
  const normalized: AfterSaleFormDraft = {
    ...draft,
    updatedAt: now,
    expiresAt: draft.expiresAt ?? now + DRAFT_TTL_MS,
  };
  memoryDrafts.set(memKey, normalized);
  const payloadJson = JSON.stringify(serializeDraft(scope, fulfillmentId, normalized, now));
  return enqueueIo(async () => {
    let idx: AfterSaleDraftIndexRecord | null;
    try {
      idx = await reconcileDiskScopeStrict(digest, writeGen);
    } catch {
      return;
    }
    if (!idx || !isScopeAuthorized(digest, writeGen)) return;
    const admission = await prepareDraftIndexForWrite(digest, diskKey, idx, writeGen);
    if (!admission || !isScopeAuthorized(digest, writeGen)) return;
    if (!admission.ok) {
      if (memoryDrafts.get(memKey) === normalized) memoryDrafts.delete(memKey);
      return;
    }
    trackedDiskKeys.add(diskKey);
    // Write-ahead index registration: never write payload if index registration fails!
    try {
      await writeLocalPreferenceStrict(DRAFT_INDEX_KEY, serializeAfterSaleDraftIndex(digest, admission.nextKeys, admission.nextPendingDeletes));
    } catch {
      return;
    }
    if (!isScopeAuthorized(digest, writeGen)) return;
    try {
      await writeLocalPreferenceStrict(diskKey, payloadJson);
    } catch {
      return;
    }
    if (!isScopeAuthorized(digest, writeGen)) {
      if (await deleteLocalPreferenceConfirmed(diskKey)) trackedDiskKeys.delete(diskKey);
    }
  });
}

export function clearAfterSaleDraft(scope: string, fulfillmentId: string, expectedGeneration?: number): Promise<void> {
  const digest = ensureAuthorizedMemoryScope(scope, expectedGeneration);
  if (!digest) return Promise.resolve();
  const writeGen = expectedGeneration ?? getAfterSaleDraftSessionGeneration();
  const memKey = memoryKey(scope, fulfillmentId);
  const diskKey = storageKey(scope, fulfillmentId);
  memoryDrafts.delete(memKey);
  return enqueueIo(async () => {
    let idx: AfterSaleDraftIndexRecord | null;
    try {
      idx = await reconcileDiskScopeStrict(digest, writeGen);
    } catch {
      return;
    }
    if (!idx || !isScopeAuthorized(digest, writeGen)) return;
    await deleteSingleDraftKeyAndUpdateIndex(digest, diskKey, idx, writeGen);
  });
}

export function clearAllAfterSaleDrafts(includeDisk = false): Promise<void> {
  localGeneration += 1;
  memoryDrafts.clear();
  activeScopeDigest = null;
  resetSessionDraftScopeStateForTests();
  if (!includeDisk) return Promise.resolve();
  return enqueueIo(async () => {
    let raw: string | null = null;
    let idx: AfterSaleDraftIndexRecord | null;
    try {
      const read = await readIndexStrictWithRaw();
      raw = read.raw;
      idx = read.record;
    } catch {
      idx = null;
    }
    const keysToDelete = new Set<string>(trackedDiskKeys);
    if (idx) {
      for (const key of idx.keys) keysToDelete.add(key);
      for (const key of idx.pendingDeleteKeys) keysToDelete.add(key);
    }
    const remainingFailed = await drainAfterSaleDraftDeletions(keysToDelete);
    for (const key of keysToDelete) {
      if (!remainingFailed.includes(key)) trackedDiskKeys.delete(key);
    }
    await reconcilePersistedDraftIndexAfterDeletions("", [], remainingFailed, raw);
  });
}

/** Simulates a cold process restart in tests without wiping persisted device storage. */
export function resetInMemoryAfterSaleDraftCacheForTests(): void {
  localGeneration += 1;
  memoryDrafts.clear();
  trackedDiskKeys.clear();
  activeScopeDigest = null;
  resetSessionDraftScopeStateForTests();
}

export function flushAfterSaleDraftWrites(): Promise<void> {
  return ioQueue;
}

export function reconcileRecoveredStagedEvidence(
  current: readonly AfterSaleEvidenceDraftItem[],
  remote: readonly AfterSaleStagedEvidence[],
  fulfillmentId: string,
  dismissed: readonly string[],
): readonly AfterSaleEvidenceDraftItem[] {
  if (current.length === 0 && remote.length === 0) return current;
  const remoteById = new Map(remote.map(item => [item.id, item] as const));
  const dismissedSet = new Set(dismissed);
  const next: AfterSaleEvidenceDraftItem[] = [];
  const seenRemote = new Set<string>();
  for (const entry of current) {
    if (entry.stagedId && entry.stagedFulfillmentId === fulfillmentId) {
      if (dismissedSet.has(entry.stagedId)) continue;
      if (remoteById.has(entry.stagedId)) {
        seenRemote.add(entry.stagedId);
        next.push(entry);
      } else if (entry.file) {
        next.push({ ...entry, stagedId: null, stagedFulfillmentId: null });
      }
    } else if (entry.file) {
      next.push(entry);
    }
  }
  const recovered: AfterSaleEvidenceDraftItem[] = [];
  for (const item of remote) {
    if (dismissedSet.has(item.id) || seenRemote.has(item.id)) continue;
    recovered.push({
      key: `staged:${item.id}`,
      name: item.file_name,
      file: null,
      stagedId: item.id,
      stagedFulfillmentId: fulfillmentId,
    });
  }
  return [...recovered, ...next].slice(0, MAX_EVIDENCE_PHOTOS);
}
