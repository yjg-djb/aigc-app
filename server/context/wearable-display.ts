import { createHash } from "node:crypto";
import { aiGenerationError } from "./ai-generation.ts";
import { privateResultId } from "./ai-private-result.ts";
import { tryOnSlotsConflict, tryOnSource, type TryOnSlot, type TryOnSource } from "./display-try-on.ts";

export const wearableSlots = ["top", "bottom", "outerwear", "one_piece", "outerwear_bottom", "hand", "ear", "neck"] as const;
export type WearableSlot = typeof wearableSlots[number];
export type WearableDetail = "hand" | "ear" | "neck";
export type WearableView = "overall" | WearableDetail;
export interface WearableSourceView {
  readonly source: TryOnSource; readonly id: string; readonly productKey: string;
  readonly productId: string | null; readonly variantId: string | null; readonly title: string;
  readonly slot: WearableSlot | null; readonly contentPath: string | null; readonly unavailableReason: string | null;
}
export interface WearableIntent {
  readonly mode: "wearable_v1";
  readonly projectId: string;
  readonly modelId: string;
  readonly items: readonly Readonly<{ source: TryOnSource; id: string; slot: WearableSlot }>[];
  readonly scene: string;
  readonly view: WearableView;
  /** For detail only: server must authorize this exact result and its immutable input snapshot. */
  readonly overallGenerationId: string | null;
}
const jewelry: readonly WearableDetail[] = ["hand", "ear", "neck"];
const invalid = () => aiGenerationError("展示素材需要刷新后重新选择", 400, "AI_WEARABLE_INPUT_INVALID");
const conflict = () => aiGenerationError("所选商品位置冲突", 409, "AI_WEARABLE_ITEM_CONFLICT");
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).length !== keys.length || Object.keys(value).some(key => !keys.includes(key))) throw invalid();
  return value as Record<string, unknown>;
}
function isDetail(slot: WearableSlot): slot is WearableDetail {
  return (jewelry as readonly string[]).includes(slot);
}
export function wearableSlotsConflict(a: WearableSlot, b: WearableSlot): boolean {
  if (isDetail(a) || isDetail(b)) return a === b;
  return tryOnSlotsConflict(a as TryOnSlot, b as TryOnSlot);
}
/** View selection is derived from the products, not from their free-form names. */
export function wearableViews(slots: readonly WearableSlot[]): Readonly<{ primary: WearableView; details: readonly WearableDetail[] }> {
  if (slots.length < 1 || slots.length > 6 || slots.some(slot => !wearableSlots.includes(slot))) throw invalid();
  if (slots.some((slot, i) => slots.slice(i + 1).some(other => wearableSlotsConflict(slot, other)))) throw conflict();
  if (slots.length === 1 && isDetail(slots[0]!)) return Object.freeze({ primary: slots[0]!, details: Object.freeze([]) });
  return Object.freeze({ primary: "overall", details: Object.freeze(jewelry.filter(slot => slots.includes(slot))) });
}
/** Parses intent only; source ownership, current product identity and parent provenance require server authorization. */
export function captureWearableIntent(value: unknown): WearableIntent {
  const raw = object(value, ["mode", "projectId", "modelId", "items", "scene", "view", "overallGenerationId"]);
  if (raw.mode !== "wearable_v1" || !Array.isArray(raw.items) || raw.items.length < 1 || raw.items.length > 6
    || typeof raw.scene !== "string" || !raw.scene.trim() || Array.from(raw.scene).length > 1000
    || typeof raw.view !== "string" || !["overall", ...jewelry].includes(raw.view)) throw invalid();
  const items = raw.items.map(value => {
    const item = object(value, ["source", "id", "slot"]);
    if (typeof item.slot !== "string" || !(wearableSlots as readonly string[]).includes(item.slot)) throw invalid();
    return Object.freeze({ source: tryOnSource(item.source), id: privateResultId(item.id), slot: item.slot as WearableSlot });
  });
  if (new Set(items.map(item => `${item.source}:${item.id}`)).size !== items.length) throw conflict();
  const views = wearableViews(items.map(item => item.slot));
  const view = raw.view as WearableView;
  const parent = raw.overallGenerationId === null ? null : privateResultId(raw.overallGenerationId);
  if (view === views.primary ? parent !== null : !views.details.includes(view as WearableDetail) || parent === null) throw invalid();
  return Object.freeze({ mode: "wearable_v1", projectId: privateResultId(raw.projectId), modelId: privateResultId(raw.modelId),
    items: Object.freeze(items), scene: raw.scene, view, overallGenerationId: parent });
}

/** Read from authoritative storage inside the admission transaction, never from a request body. */
export interface WearableOverallRecord {
  readonly userId: string;
  readonly generationId: string;
  readonly status: "completed" | "failed" | "processing";
  readonly reviewPassed: boolean;
  readonly resultSha256: string;
  readonly sourceSnapshotSha256: string;
  readonly intent: WearableIntent;
}
/** All fields must come from the server's authorized source and media resolvers. */
export interface ResolvedWearableSource {
  readonly source: TryOnSource;
  readonly id: string;
  readonly slot: WearableSlot;
  readonly productKey: string;
  readonly contentSha256: string;
  readonly snapshotSha256: string;
}
export function wearableSnapshotSha256(intent: WearableIntent, modelSha256: string, sources: readonly ResolvedWearableSource[]): string {
  const parsed = captureWearableIntent(intent);
  if (!/^[a-f0-9]{64}$/u.test(modelSha256) || sources.length !== parsed.items.length) throw invalid();
  const keys = new Set<string>();
  const safeSources = sources.map((source, index) => {
    const expected = parsed.items[index]!;
    if (source.source !== expected.source || source.id !== expected.id || source.slot !== expected.slot
      || !/^[a-f0-9]{64}$/u.test(source.contentSha256)
      || !/^[a-f0-9]{64}$/u.test(source.snapshotSha256)) throw invalid();
    const productKey = privateResultId(source.productKey);
    if (keys.has(productKey)) throw conflict();
    keys.add(productKey);
    return { source: expected.source, id: expected.id, slot: expected.slot, productKey,
      contentSha256: source.contentSha256, snapshotSha256: source.snapshotSha256 };
  });
  return createHash("sha256").update(JSON.stringify({ version: "wearable_snapshot_v1", modelId: parsed.modelId,
    modelSha256, items: safeSources })).digest("hex");
}
/** Both snapshot hashes must be computed from server-authorized person and product bytes. */
export function verifyWearableOverall(intent: WearableIntent, userId: string, parent: WearableOverallRecord, sourceSnapshotSha256: string): void {
  const fail = () => aiGenerationError("整体展示已变化，请重新生成后查看细节", 409, "AI_WEARABLE_ANCHOR_CHANGED");
  const expected = captureWearableIntent(intent), original = captureWearableIntent(parent.intent);
  if (expected.overallGenerationId === null || expected.view === "overall"
    || privateResultId(parent.userId) !== privateResultId(userId)
    || privateResultId(parent.generationId) !== expected.overallGenerationId
    || parent.status !== "completed" || parent.reviewPassed !== true || !/^[a-f0-9]{64}$/u.test(parent.resultSha256)
    || !/^[a-f0-9]{64}$/u.test(sourceSnapshotSha256) || parent.sourceSnapshotSha256 !== sourceSnapshotSha256
    || original.view !== "overall" || original.overallGenerationId !== null
    || original.projectId !== expected.projectId || original.modelId !== expected.modelId || original.scene !== expected.scene
    || JSON.stringify(original.items) !== JSON.stringify(expected.items)) throw fail();
}
