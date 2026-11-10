import { createHash } from "node:crypto";
import { aiGenerationError } from "./ai-generation.ts";
import { privateResultId, type PrivateResultRecord } from "./ai-private-result.ts";

export const TRY_ON_SLOTS = ["top", "bottom", "outerwear", "one_piece", "outerwear_bottom"] as const;
export type TryOnSlot = typeof TRY_ON_SLOTS[number];
/** A two-piece reference retains one source identity, but occupies both garment positions. */
export function tryOnSlotsConflict(a: TryOnSlot, b: TryOnSlot): boolean {
  if (a === b) return true;
  const coverage = { top: ["top"], bottom: ["bottom"], outerwear: ["outerwear"],
    one_piece: ["top", "bottom"], outerwear_bottom: ["outerwear", "bottom"] } as const;
  return coverage[a].some(position => (coverage[b] as readonly string[]).includes(position));
}
export type TryOnSource = "work" | "favorite" | "cart";
/** Internal read proof, never accepted from the request body. */
export interface DisplaySourceProof { readonly source: TryOnSource; readonly id: string; readonly snapshotJson: string }
export function assertDisplaySourceProof(sources: readonly DisplaySourceProof[], proof?: readonly DisplaySourceProof[]): void {
  if (proof !== undefined && (sources.length !== proof.length || sources.some((source, index) =>
    source.source !== proof[index]?.source || source.id !== proof[index]?.id || source.snapshotJson !== proof[index]?.snapshotJson)))
    throw tryOnError("AI_TRY_ON_SOURCE_CHANGED", 409);
}
export interface TryOnItem { readonly source: TryOnSource; readonly id: string; readonly slot: TryOnSlot }
export interface TryOnIntent {
  readonly projectId: string; readonly mode: "try_on"; readonly modelId: string;
  readonly items: readonly TryOnItem[]; readonly scene: string;
}
export interface TryOnSourceView {
  readonly source: TryOnSource; readonly id: string; readonly garmentKey: string;
  readonly productId: string | null; readonly variantId: string | null; readonly title: string;
  readonly slot: TryOnSlot | null; readonly contentPath: string | null; readonly unavailableReason: string | null;
}
export interface TryOnResolvedSource extends TryOnSourceView {
  readonly slot: TryOnSlot; readonly snapshotJson: string;
  readonly asset: { readonly kind: "private_result"; readonly record: PrivateResultRecord }
    | { readonly kind: "catalog"; readonly url: string };
  readonly designBrief?: Readonly<Record<string, unknown>>;
}
/** Returned by TryOnSourceRepository.displayProfile; derived in display-product-profile.ts. */
export type DisplaySubject = "person" | "vehicle" | "object" | "unknown";
export type DisplayPlacement = "apparel" | "hand" | "ear" | "vehicle_body" | "vehicle_window" | "object" | "unknown";
export interface DisplayProductProfile {
  readonly version: 1;
  readonly source: TryOnSource;
  readonly id: string;
  /** A recommendation, not evidence that a model successfully generated the product. */
  readonly subject: DisplaySubject;
  readonly placement: DisplayPlacement;
  readonly selectionRoute: "try_on" | "single_work" | "unavailable";
  readonly garmentSlot: TryOnSlot | null;
}
export interface TryOnSourceRepository {
  list(userId: string, source: TryOnSource, after?: string): Promise<{ readonly items: readonly TryOnSourceView[]; readonly nextAfter: string | null }>;
  resolve(userId: string, item: TryOnItem): Promise<TryOnResolvedSource>;
  inspect(userId: string, source: TryOnSource, id: string): Promise<TryOnResolvedSource>;
  admitted(userId: string, generationId: string): Promise<readonly TryOnResolvedSource[]>;
  displayProfile?(userId: string, source: TryOnSource, id: string): Promise<DisplayProductProfile>;
}
/** The implementation reads only server-authorized bytes and signs a bounded private grant. */
export interface TryOnMediaReference {
  readonly url: string; readonly sha256: string; readonly contentType: "image/jpeg" | "image/png" | "image/webp"; readonly expiresAt: string;
}
export interface TryOnMediaPorts {
  materialize(userId: string, source: TryOnResolvedSource, signal?: AbortSignal): Promise<TryOnMediaReference>;
  resolveModel(userId: string, modelId: string, signal?: AbortSignal): Promise<TryOnMediaReference>;
}
const sourceErrorMessages: Readonly<Record<string, string>> = {
  AI_TRY_ON_SLOT_UNAVAILABLE: "该商品类型暂不支持展示，请选择支持试穿或穿戴的商品",
  AI_TRY_ON_IMAGE_UNAVAILABLE: "商品图片暂不可用，请刷新或重新选择",
  AI_TRY_ON_IMAGE_INVALID: "商品图片无法读取，请重新选择",
  AI_TRY_ON_IMAGE_ORIGIN_UNAVAILABLE: "商品图片暂不可读取，请重新选择",
  AI_TRY_ON_IMAGE_TOO_LARGE: "商品图片过大，请更换图片后重试",
  AI_TRY_ON_VARIANT_REQUIRED: "请先选择商品规格，再生成展示",
  AI_TRY_ON_SOURCE_UNAVAILABLE: "作品或商品已失效，或当前账号无权访问，请重新选择",
  AI_TRY_ON_SOURCE_CHANGED: "作品或商品已更新，请刷新后重新选择",
  AI_TRY_ON_SLOT_CHANGED: "商品的展示部位已更新，请刷新后重新选择",
  AI_TRY_ON_SOURCE_CHECK_TIMEOUT: "图片检查超时，请稍后重试",
  AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE: "暂时无法读取展示图片，请稍后重试",
};
export const tryOnError = (code = "AI_TRY_ON_INPUT_INVALID", statusCode = 400) =>
  aiGenerationError(sourceErrorMessages[code] ?? "试穿素材需要刷新后重新选择", statusCode, code);
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw tryOnError();
  return value as Record<string, unknown>;
}
export function tryOnSource(value: unknown): TryOnSource {
  if (value !== "work" && value !== "favorite" && value !== "cart") throw tryOnError(); return value;
}
export function captureTryOnIntent(value: unknown): TryOnIntent {
  const input = object(value, ["projectId", "mode", "modelId", "items", "scene"]);
  if (input.mode !== "try_on" || !Array.isArray(input.items) || input.items.length < 1 || input.items.length > 3
    || typeof input.scene !== "string" || !input.scene.trim() || Array.from(input.scene).length > 1000) throw tryOnError();
  const items = input.items.map(raw => {
    const item = object(raw, ["source", "id", "slot"]);
    if (!TRY_ON_SLOTS.includes(item.slot as TryOnSlot)) throw tryOnError();
    return Object.freeze({ source: tryOnSource(item.source), id: privateResultId(item.id), slot: item.slot as TryOnSlot });
  }).sort((a, b) => TRY_ON_SLOTS.indexOf(a.slot) - TRY_ON_SLOTS.indexOf(b.slot));
  const slots = new Set(items.map(item => item.slot));
  if (slots.size !== items.length || new Set(items.map(item => `${item.source}:${item.id}`)).size !== items.length
    || items.some((item, index) => items.slice(index + 1).some(other => tryOnSlotsConflict(item.slot, other.slot)))) throw tryOnError("AI_TRY_ON_GARMENT_CONFLICT");
  return Object.freeze({ projectId: privateResultId(input.projectId), mode: "try_on", modelId: privateResultId(input.modelId), items: Object.freeze(items), scene: input.scene });
}
export function isTryOnIntent(value: unknown): value is TryOnIntent {
  return Boolean(value && typeof value === "object" && "mode" in value && value.mode === "try_on");
}
/** Stable identity across a favorite and a cart entry for the exact same product/variant. */
export function tryOnGarmentKey(value: string): string {
  const hash = createHash("sha256").update(`ido-try-on-garment-v1:${value}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
export const tryOnSourcePath = (source: TryOnSource, id: string) => `/api/ai/try-on/sources/${tryOnSource(source)}/${privateResultId(id)}/content`;
/** Only explicit governed slot metadata or an unambiguous exact product type is accepted. */
export function tryOnSlot(explicit: unknown, type: unknown): TryOnSlot | null {
  if (explicit !== undefined && explicit !== null) return TRY_ON_SLOTS.includes(explicit as TryOnSlot) ? explicit as TryOnSlot : null;
  if (typeof type !== "string") return null;
  const normalized = type.trim().toLowerCase().replace(/[ _-]/gu, "")
    .replace(/^(?:(?:oversized|oversize|relaxed|loose|slim|fitted|cropped|longsleeve|shortsleeve|cotton|linen|mens|womens|宽松|修身|长袖|短袖|纯棉|棉质|亚麻|男款|女款|男士|女士))+/u, "");
  const aliases: Readonly<Record<TryOnSlot, readonly string[]>> = {
    top: ["top", "tshirt", "shirt", "blouse", "sweater", "hoodie", "sweatshirt", "上衣", "衬衫", "t恤", "卫衣", "毛衣", "内搭"],
    bottom: ["bottom", "pants", "trousers", "jeans", "shorts", "skirt", "裤子", "长裤", "牛仔裤", "短裤", "半身裙"],
    outerwear: ["outerwear", "jacket", "coat", "blazer", "外套", "夹克", "大衣", "风衣", "硬壳外套"],
    one_piece: ["onepiece", "dress", "jumpsuit", "连衣裙", "连体衣", "连体裤"],
    outerwear_bottom: ["skijacketandtrousersset", "滑雪夹克与长裤两件套"],
  };
  return TRY_ON_SLOTS.find(slot => aliases[slot].includes(normalized)) ?? null;
}
export function tryOnSlotFromClues(explicit: unknown, ...clues: readonly unknown[]): TryOnSlot | null {
  const text = clues.filter((value): value is string => typeof value === "string");
  if (text.some(value => /套装|连衣裤套装|\boutfit\b|\bset\b|\bsuit\b|[+＋]/iu.test(value)
    && tryOnSlot(undefined, value) !== "outerwear_bottom")) return null;
  const slots = new Set(clues.map(value => tryOnSlot(undefined, value)).filter((value): value is TryOnSlot => value !== null));
  if (explicit !== undefined && explicit !== null) { const slot = tryOnSlot(explicit, null); if (!slot) return null; slots.add(slot); }
  return slots.size === 1 ? [...slots][0]! : null;
}
export function captureTryOnMedia(value: TryOnMediaReference, now = Date.now()): TryOnMediaReference {
  const url = new URL(value.url);
  if (value.url.length > 8192 || url.protocol !== "https:" || url.username || url.password || url.hash
    || !/^[a-f0-9]{64}$/u.test(value.sha256) || !["image/jpeg", "image/png", "image/webp"].includes(value.contentType)
    || !Number.isFinite(Date.parse(value.expiresAt)) || Date.parse(value.expiresAt) <= now) throw tryOnError("AI_TRY_ON_MEDIA_UNAVAILABLE", 404);
  return Object.freeze({ ...value });
}
