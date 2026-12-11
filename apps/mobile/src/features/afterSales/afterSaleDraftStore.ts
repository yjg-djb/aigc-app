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
  deleteLocalPreference,
  LocalPreferencePersistError,
  readLocalPreference,
  registerSessionDraftScopeListener,
  resolveSessionDraftScope,
  writeLocalPreference,
  writeLocalPreferenceStrict,
} from "../../platform/auth/localPreferenceStore.ts";
import type { AlbumFile } from "../../platform/media/materials/albumPicker.ts";

const DRAFT_KEY_PREFIX = AFTER_SALE_DRAFT_KEY_PREFIX;
const DRAFT_INDEX_KEY = AFTER_SALE_DRAFT_INDEX_KEY;
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_EVIDENCE_PHOTOS = 3;
const MAX_DISMISSED_IDS = 12;
const MAX_INDEX_ENTRIES = 16;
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

interface PersistedDraftIndex {
  readonly v: 1;
  readonly scopeDigest: string;
  readonly keys: readonly string[];
}

const memoryDrafts = new Map<string, AfterSaleFormDraft>();
const trackedDiskKeys = new Set<string>();
let activeScopeDigest: string | null = null;
let scopeGeneration = 0;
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

async function readIndex(): Promise<PersistedDraftIndex | null> {
  const raw = await readLocalPreference(DRAFT_INDEX_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedDraftIndex>;
    if (!parsed || parsed.v !== 1 || typeof parsed.scopeDigest !== "string" || !Array.isArray(parsed.keys)) return null;
    const keys = parsed.keys.filter((k): k is string => typeof k === "string" && k.startsWith(DRAFT_KEY_PREFIX)).slice(0, MAX_INDEX_ENTRIES);
    return { v: 1, scopeDigest: parsed.scopeDigest, keys };
  } catch {
    return null;
  }
}

async function reconcileDiskScope(expectedScopeDigest: string): Promise<PersistedDraftIndex> {
  const existing = await readIndex();
  if (!existing) return { v: 1, scopeDigest: expectedScopeDigest, keys: [] };
  if (existing.scopeDigest !== expectedScopeDigest) {
    for (const oldKey of existing.keys) {
      await deleteLocalPreference(oldKey);
      trackedDiskKeys.delete(oldKey);
    }
    const fresh: PersistedDraftIndex = { v: 1, scopeDigest: expectedScopeDigest, keys: [] };
    await writeLocalPreference(DRAFT_INDEX_KEY, JSON.stringify(fresh));
    return fresh;
  }
  return existing;
}

function ensureMemoryScope(scope: string): string {
  const digest = scopeDigestOf(scope);
  if (activeScopeDigest !== null && activeScopeDigest !== digest) {
    scopeGeneration += 1;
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
    scopeGeneration += 1;
    memoryDrafts.clear();
  }
  activeScopeDigest = nextScopeDigest;
  const cleanupGen = scopeGeneration;
  return enqueueIo(async () => {
    const idx = await readIndex();
    const diskMismatch = idx !== null && (nextScopeDigest === null || idx.scopeDigest !== nextScopeDigest);
    if (!changed && !diskMismatch) return;
    const keysToDelete = new Set<string>();
    if (diskMismatch) {
      for (const key of idx.keys) keysToDelete.add(key);
    }
    if (changed || diskMismatch) {
      for (const key of trackedDiskKeys) keysToDelete.add(key);
    }
    for (const key of keysToDelete) {
      await deleteLocalPreference(key);
      trackedDiskKeys.delete(key);
    }
    if (cleanupGen === scopeGeneration && (nextScopeDigest === null || diskMismatch)) {
      await deleteLocalPreference(DRAFT_INDEX_KEY);
    }
  });
}

registerSessionDraftScopeListener(handleSessionScopeChange);

export function readAfterSaleDraft(scope: string, fulfillmentId: string, now = Date.now()): AfterSaleFormDraft | null {
  ensureMemoryScope(scope);
  const cached = memoryDrafts.get(memoryKey(scope, fulfillmentId)) ?? null;
  if (cached?.expiresAt !== undefined && cached.expiresAt <= now) {
    memoryDrafts.delete(memoryKey(scope, fulfillmentId));
    return null;
  }
  return cached;
}

export async function loadAfterSaleDraft(scope: string, fulfillmentId: string, now = Date.now()): Promise<AfterSaleFormDraft | null> {
  const digest = ensureMemoryScope(scope);
  await ioQueue;
  const cached = readAfterSaleDraft(scope, fulfillmentId, now);
  if (cached) return cached;
  const key = storageKey(scope, fulfillmentId);
  await reconcileDiskScope(digest);
  const raw = await readLocalPreference(key);
  if (!raw) return null;
  const decoded = deserializeDraft(raw, digest, fulfillmentId, now);
  if (decoded.expired || !decoded.draft) {
    if (decoded.expired) {
      await deleteLocalPreference(key);
      trackedDiskKeys.delete(key);
    }
    return null;
  }
  memoryDrafts.set(memoryKey(scope, fulfillmentId), decoded.draft);
  return decoded.draft;
}

/** Verifiable persistence required before firing a first-time create POST; throws on storage failure or scope switch. */
export function persistPendingAfterSaleSubmit(
  scope: string,
  fulfillmentId: string,
  draft: AfterSaleFormDraft,
  now = Date.now(),
): Promise<AfterSalePendingSubmit> {
  const digest = ensureMemoryScope(scope);
  const validatedPending = sanitizePendingSubmit(draft.pendingSubmit, fulfillmentId);
  if (!validatedPending) {
    return Promise.reject(new LocalPreferencePersistError("AFTER_SALE_PENDING_INVALID", "待确认申请内容无效，本次未提交。"));
  }
  const writeGen = scopeGeneration;
  const memKey = memoryKey(scope, fulfillmentId);
  const diskKey = storageKey(scope, fulfillmentId);
  const normalized: AfterSaleFormDraft = {
    ...draft,
    pendingSubmit: validatedPending,
    updatedAt: now,
    expiresAt: draft.expiresAt ?? now + DRAFT_TTL_MS,
  };
  const payload = serializeDraft(scope, fulfillmentId, normalized, now);
  const payloadJson = JSON.stringify(payload);
  return enqueueIoResult(async () => {
    if (writeGen !== scopeGeneration) {
      throw new LocalPreferencePersistError("LOCAL_PREFERENCE_SCOPE_CHANGED", "登录状态已变化，本次未提交，请重新确认。");
    }
    const idx = await reconcileDiskScope(digest);
    const nextKeys = [diskKey, ...idx.keys.filter(k => k !== diskKey)].slice(0, MAX_INDEX_ENTRIES);
    const evicted = idx.keys.filter(k => k !== diskKey && !nextKeys.includes(k));
    for (const staleKey of evicted) {
      await deleteLocalPreference(staleKey);
      trackedDiskKeys.delete(staleKey);
    }
    trackedDiskKeys.add(diskKey);
    await writeLocalPreferenceStrict(diskKey, payloadJson);
    if (writeGen !== scopeGeneration) {
      await deleteLocalPreference(diskKey);
      trackedDiskKeys.delete(diskKey);
      throw new LocalPreferencePersistError("LOCAL_PREFERENCE_SCOPE_CHANGED", "登录状态已变化，本次未提交，请重新确认。");
    }
    await writeLocalPreferenceStrict(DRAFT_INDEX_KEY, JSON.stringify({ v: 1, scopeDigest: digest, keys: nextKeys }));
    if (writeGen !== scopeGeneration) {
      await deleteLocalPreference(diskKey);
      trackedDiskKeys.delete(diskKey);
      await deleteLocalPreference(DRAFT_INDEX_KEY);
      throw new LocalPreferencePersistError("LOCAL_PREFERENCE_SCOPE_CHANGED", "登录状态已变化，本次未提交，请重新确认。");
    }
    memoryDrafts.set(memKey, normalized);
    return validatedPending;
  });
}

export function writeAfterSaleDraft(scope: string, fulfillmentId: string, draft: AfterSaleFormDraft, now = Date.now()): Promise<void> {
  const digest = ensureMemoryScope(scope);
  const writeGen = scopeGeneration;
  const memKey = memoryKey(scope, fulfillmentId);
  const diskKey = storageKey(scope, fulfillmentId);
  if (!hasMeaningfulContent(draft)) {
    memoryDrafts.delete(memKey);
    return enqueueIo(async () => {
      if (writeGen !== scopeGeneration) return;
      const idx = await reconcileDiskScope(digest);
      await deleteLocalPreference(diskKey);
      trackedDiskKeys.delete(diskKey);
      const nextKeys = idx.keys.filter(k => k !== diskKey);
      if (nextKeys.length !== idx.keys.length) {
        if (nextKeys.length === 0) await deleteLocalPreference(DRAFT_INDEX_KEY);
        else await writeLocalPreference(DRAFT_INDEX_KEY, JSON.stringify({ v: 1, scopeDigest: digest, keys: nextKeys }));
      }
    });
  }
  const normalized: AfterSaleFormDraft = {
    ...draft,
    updatedAt: now,
    expiresAt: draft.expiresAt ?? now + DRAFT_TTL_MS,
  };
  memoryDrafts.set(memKey, normalized);
  const payload = serializeDraft(scope, fulfillmentId, normalized, now);
  return enqueueIo(async () => {
    if (writeGen !== scopeGeneration) return;
    const idx = await reconcileDiskScope(digest);
    if (writeGen !== scopeGeneration) return;
    const nextKeys = [diskKey, ...idx.keys.filter(k => k !== diskKey)].slice(0, MAX_INDEX_ENTRIES);
    const evicted = idx.keys.filter(k => k !== diskKey && !nextKeys.includes(k));
    for (const staleKey of evicted) {
      await deleteLocalPreference(staleKey);
      trackedDiskKeys.delete(staleKey);
    }
    trackedDiskKeys.add(diskKey);
    await writeLocalPreference(diskKey, JSON.stringify(payload));
    if (writeGen !== scopeGeneration) {
      await deleteLocalPreference(diskKey);
      trackedDiskKeys.delete(diskKey);
      return;
    }
    await writeLocalPreference(DRAFT_INDEX_KEY, JSON.stringify({ v: 1, scopeDigest: digest, keys: nextKeys }));
  });
}

export function clearAfterSaleDraft(scope: string, fulfillmentId: string): Promise<void> {
  const digest = ensureMemoryScope(scope);
  const writeGen = scopeGeneration;
  const memKey = memoryKey(scope, fulfillmentId);
  const diskKey = storageKey(scope, fulfillmentId);
  memoryDrafts.delete(memKey);
  return enqueueIo(async () => {
    if (writeGen !== scopeGeneration) return;
    const idx = await reconcileDiskScope(digest);
    await deleteLocalPreference(diskKey);
    trackedDiskKeys.delete(diskKey);
    const nextKeys = idx.keys.filter(k => k !== diskKey);
    if (nextKeys.length === 0) await deleteLocalPreference(DRAFT_INDEX_KEY);
    else await writeLocalPreference(DRAFT_INDEX_KEY, JSON.stringify({ v: 1, scopeDigest: digest, keys: nextKeys }));
  });
}

export function clearAllAfterSaleDrafts(includeDisk = false): Promise<void> {
  scopeGeneration += 1;
  memoryDrafts.clear();
  activeScopeDigest = null;
  if (!includeDisk) return Promise.resolve();
  return enqueueIo(async () => {
    const idx = await readIndex();
    const keysToDelete = new Set<string>(trackedDiskKeys);
    if (idx) {
      for (const key of idx.keys) keysToDelete.add(key);
    }
    for (const key of keysToDelete) {
      await deleteLocalPreference(key);
      trackedDiskKeys.delete(key);
    }
    await deleteLocalPreference(DRAFT_INDEX_KEY);
  });
}

/** Simulates a cold process restart in tests without wiping persisted device storage. */
export function resetInMemoryAfterSaleDraftCacheForTests(): void {
  scopeGeneration += 1;
  memoryDrafts.clear();
  trackedDiskKeys.clear();
  activeScopeDigest = null;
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
