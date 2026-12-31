import { createHash } from "node:crypto";
import { parseProductPhotoPath, type ProductPhotoAddress } from "./product-assets.ts";
import type { CommunitySettings, CrowdfundingRules } from "./community-settings.ts";

/** Reservation-style crowdfunding, phase 1 (user-approved 2026-11-04): a store proposes a product that is not yet made;
 * people reserve without paying; at the target it goes into production, otherwise it ends. No money moves here. */
export type CampaignStatus = "draft" | "reviewing" | "rejected" | "live" | "succeeded" | "failed" | "priced" | "cancelled";
export const PUBLIC_CAMPAIGN_STATUSES: readonly CampaignStatus[] = ["live", "succeeded", "priced"];
export interface CampaignOption { readonly name: string; readonly values: readonly string[] }
export interface CampaignDraft {
  readonly title: string; readonly description: string; readonly category: string;
  readonly cover_url: string | null; readonly image_urls: readonly string[];
  readonly target_quantity: number; readonly price_min: number; readonly price_max: number;
  readonly duration_days: number; readonly ship_days: number; readonly per_user_limit: number;
  readonly options: readonly CampaignOption[];
}
export interface ReservationInput { readonly active: boolean; readonly quantity: number; readonly selection: Readonly<Record<string, string>> }
export interface CampaignCursor { readonly at: string; readonly id: string }

export function crowdfundingError(message: string, statusCode = 400, code = "CROWDFUNDING_INPUT_INVALID"): Error {
  return Object.assign(new Error(message), { statusCode, code, expose: true });
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
export function requireCampaignId(value: unknown): string {
  const id = String(value ?? "").trim().toLowerCase();
  if (!UUID.test(id)) throw crowdfundingError("众筹标识无效", 400, "CROWDFUNDING_ID_INVALID");
  return id;
}
function record(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw crowdfundingError(`${label}格式无效`);
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, min: number, max: number): string {
  const result = typeof value === "string" ? value.normalize("NFKC").trim() : "";
  if ([...result].length < min || [...result].length > max) throw crowdfundingError(`${label}需为 ${min} 至 ${max} 字`);
  return result;
}
function whole(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw crowdfundingError(`${label}需为 ${min} 至 ${max} 的整数`);
  return value;
}
function money(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 1_000_000 || Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) throw crowdfundingError(`${label}需为大于 0 的金额，最多两位小数`);
  return Math.round(value * 100) / 100;
}
/** Accept the exact upload service address, not an arbitrary host with a familiar-looking path. */
export function campaignImageAddress(url: string, publicPhotoBaseUrl?: string): ProductPhotoAddress | null {
  if (url.length > 500 || /[\s"'<>\\]/u.test(url)) return null;
  let path = url;
  if (!url.startsWith("/")) {
    const base = publicPhotoBaseUrl?.replace(/\/+$/u, "");
    if (!base) return null;
    try {
      const parsed = new URL(base);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash
        || parsed.href.replace(/\/+$/u, "") !== base) return null;
    } catch { return null; }
    if (!url.startsWith(`${base}/api/store-product-photos/`)) return null;
    path = url.slice(base.length);
  }
  // Do not URL-normalize input: traversal, encoded paths, queries and fragments must be rejected, not repaired.
  return parseProductPhotoPath(path);
}
function imageUrl(value: unknown, label: string, publicPhotoBaseUrl?: string): string {
  const url = typeof value === "string" ? value.trim() : "";
  if (!campaignImageAddress(url, publicPhotoBaseUrl)) throw crowdfundingError(`${label}地址无效，请通过“＋ 图片”重新上传本店图片`);
  // Preserve the public prefix so the saved cover also displays correctly in the console and APP.
  return url;
}

/** Shape only; the platform's current ranges are checked when the store submits (checkAgainstRules). */
export function normalizeCampaignDraft(input: unknown, publicPhotoBaseUrl?: string): CampaignDraft {
  const source = record(input, "众筹内容");
  const images = Array.isArray(source.image_urls) ? source.image_urls : source.image_urls == null ? [] : null;
  if (!images || images.length > 6) throw crowdfundingError("图片最多 6 张");
  const options = Array.isArray(source.options) ? source.options : source.options == null ? [] : null;
  if (!options || options.length > 2) throw crowdfundingError("可选规格最多两类（如颜色、尺码）");
  const normalizedOptions = options.map((option, index) => {
    const item = record(option, `规格 ${index + 1}`), name = text(item.name, "规格名称", 1, 8);
    if (!Array.isArray(item.values) || item.values.length < 1 || item.values.length > 12) throw crowdfundingError(`${name}需有 1 至 12 个选项`);
    const values = item.values.map(value => text(value, `${name}选项`, 1, 12));
    if (new Set(values).size !== values.length) throw crowdfundingError(`${name}选项重复`);
    return { name, values };
  });
  if (new Set(normalizedOptions.map(option => option.name)).size !== normalizedOptions.length) throw crowdfundingError("规格名称重复");
  const price_min = money(source.price_min, "预计最低价"), price_max = money(source.price_max, "预计最高价");
  if (price_max < price_min) throw crowdfundingError("预计最高价不能低于最低价");
  return {
    title: text(source.title, "项目名称", 2, 40), description: text(source.description, "项目介绍", 10, 2000), category: text(source.category, "品类", 1, 20),
    cover_url: source.cover_url == null || source.cover_url === "" ? null : imageUrl(source.cover_url, "封面", publicPhotoBaseUrl),
    image_urls: images.map((url, index) => imageUrl(url, `图片 ${index + 1}`, publicPhotoBaseUrl)),
    target_quantity: whole(source.target_quantity, "目标件数", 1, 100000), price_min, price_max,
    duration_days: whole(source.duration_days, "众筹时长", 1, 90), ship_days: whole(source.ship_days, "达成后发货天数", 1, 180),
    per_user_limit: whole(source.per_user_limit, "每人最多预约", 1, 100), options: normalizedOptions,
  };
}

/** The platform ranges at submission; the same rules are snapshotted onto the campaign when it goes live. */
export function checkAgainstRules(draft: CampaignDraft, rules: CrowdfundingRules): void {
  const fail = (message: string) => { throw crowdfundingError(message, 422, "CROWDFUNDING_RULES_UNMET"); };
  if (draft.duration_days < rules.minDurationDays || draft.duration_days > rules.maxDurationDays) fail(`众筹时长需为 ${rules.minDurationDays} 至 ${rules.maxDurationDays} 天`);
  if (draft.target_quantity < rules.minTargetQuantity || draft.target_quantity > rules.maxTargetQuantity) fail(`目标件数需为 ${rules.minTargetQuantity} 至 ${rules.maxTargetQuantity} 件`);
  if (draft.price_max > Math.round(draft.price_min * rules.maxPriceSpread * 100) / 100) fail(`预计最高价不能超过最低价的 ${rules.maxPriceSpread} 倍`);
  if (draft.per_user_limit > rules.maxPerUser) fail(`每人最多预约不能超过平台上限 ${rules.maxPerUser} 件`);
  if (!draft.cover_url) fail("请上传封面图片");
}

export function normalizeReservation(input: unknown, options: readonly CampaignOption[], perUserLimit: number): ReservationInput {
  const source = record(input, "预约");
  if (source.active === false) return { active: false, quantity: 0, selection: {} };
  if (source.active !== true) throw crowdfundingError("预约状态无效");
  const quantity = whole(source.quantity, "预约件数", 1, perUserLimit);
  const selection = record(source.selection ?? {}, "规格");
  if (Object.keys(selection).some(name => !options.some(option => option.name === name))) throw crowdfundingError("包含不存在的规格", 422, "CROWDFUNDING_SELECTION_INVALID");
  const chosen: Record<string, string> = {};
  for (const option of options) {
    const value = selection[option.name];
    if (typeof value !== "string" || !option.values.includes(value)) throw crowdfundingError(`请选择${option.name}`, 422, "CROWDFUNDING_SELECTION_INVALID");
    chosen[option.name] = value;
  }
  return { active: true, quantity, selection: chosen };
}

export function normalizeFinalPrice(body: unknown, priceMax: number): { readonly productId: string; readonly expectedVersion: number } {
  const source = record(body, "定价");
  const productId = String(source.product_id ?? "").trim().toLowerCase();
  if (!UUID.test(productId)) throw crowdfundingError("请选择作为正式商品的店铺商品", 400, "CROWDFUNDING_PRODUCT_REQUIRED");
  const expectedVersion = whole(source.expected_version, "版本", 1, 1_000_000);
  if (!(priceMax > 0)) throw crowdfundingError("众筹价格上限无效", 409, "CROWDFUNDING_STATE_INVALID");
  return { productId, expectedVersion };
}

export function requireExpectedVersion(body: unknown): number {
  const source = record(body ?? {}, "请求");
  return whole(source.expected_version, "版本", 1, 1_000_000);
}

export function normalizeReview(body: unknown): { readonly action: "approve" | "reject"; readonly note: string; readonly expectedVersion: number } {
  const source = record(body, "审核");
  const action = source.action === "approve" || source.action === "reject" ? source.action : null;
  if (!action) throw crowdfundingError("审核动作无效");
  const note = typeof source.note === "string" ? source.note.normalize("NFKC").trim() : "";
  if (note.length > 300 || (action === "reject" && note.length < 2)) throw crowdfundingError("驳回需填写 2 至 300 字的原因，店铺可见", 400, "CROWDFUNDING_REVIEW_NOTE_REQUIRED");
  return { action, note, expectedVersion: requireExpectedVersion(body) };
}

export type AdminCampaignFilter = "reviewing" | "live" | "ended" | "all";
export function normalizeAdminQueueFilter(value: unknown): AdminCampaignFilter {
  const filter = value == null || value === "" ? "reviewing" : value;
  if (filter !== "reviewing" && filter !== "live" && filter !== "ended" && filter !== "all") {
    throw crowdfundingError("众筹状态筛选无效", 400, "CROWDFUNDING_FILTER_INVALID");
  }
  return filter;
}

export function normalizePlatformCancel(body: unknown): { readonly reason: string; readonly expectedVersion: number } {
  const source = record(body, "下架");
  const reason = typeof source.reason === "string" ? source.reason.normalize("NFKC").trim() : "";
  if (reason.length < 2 || reason.length > 300) {
    throw crowdfundingError("下架需填写 2 至 300 字的原因，店铺可见", 400, "CROWDFUNDING_CANCEL_REASON_REQUIRED");
  }
  return { reason, expectedVersion: requireExpectedVersion(body) };
}

export function normalizeCampaignLimit(value: unknown): number {
  const raw = value == null || value === "" ? "20" : String(value);
  if (!/^[0-9]+$/u.test(raw) || Number(raw) < 1 || Number(raw) > 50) throw crowdfundingError("分页数量需为 1 至 50 的整数", 400, "CROWDFUNDING_LIMIT_INVALID");
  return Number(raw);
}
export type PublicCampaignFilter = "live" | "ending" | "succeeded";
export function normalizePublicFilter(value: unknown): PublicCampaignFilter {
  const filter = value == null || value === "" ? "live" : value;
  if (filter !== "live" && filter !== "ending" && filter !== "succeeded") throw crowdfundingError("众筹筛选无效", 400, "CROWDFUNDING_FILTER_INVALID");
  return filter;
}
function scope(kind: string, viewer: string | null): string { return createHash("sha256").update(JSON.stringify(["crowdfunding-v1", kind, viewer])).digest("hex"); }
export function encodeCampaignCursor(at: string, id: string, kind: string, viewer: string | null): string {
  return Buffer.from(JSON.stringify({ v: 1, at, id, scope: scope(kind, viewer) }), "utf8").toString("base64url");
}
export function decodeCampaignCursor(value: unknown, kind: string, viewer: string | null): CampaignCursor | null {
  if (value == null || value === "") return null;
  try {
    if (typeof value !== "string" || value.length > 1000 || !/^[A-Za-z0-9_-]+$/u.test(value)) throw new Error("cursor");
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    if (parsed.v !== 1 || parsed.scope !== scope(kind, viewer) || typeof parsed.at !== "string" || parsed.at.length > 80 || !Number.isFinite(Date.parse(parsed.at))) throw new Error("scope");
    return { at: parsed.at, id: requireCampaignId(parsed.id) };
  } catch { throw crowdfundingError("众筹分页游标无效", 400, "CROWDFUNDING_CURSOR_INVALID"); }
}

export interface CrowdfundingRepository {
  readSettings(): Promise<import("./community-settings.ts").CommunitySettingsRecord>;
  saveSettings(actorId: string, settings: CommunitySettings, expectedVersion: number, reason: string): Promise<import("./community-settings.ts").CommunitySettingsRecord>;
  findOwnedStore(userId: string): Promise<{ readonly id: string; readonly name: string } | null>;
  /** A store photo used by any of the store's campaigns stays publicly readable. */
  campaignPhotoInUse(storeId: string, photoPath: string): Promise<boolean>;
  createDraft(storeId: string, draft: CampaignDraft, key: string): Promise<{ readonly item: Readonly<Record<string, unknown>>; readonly replayed: boolean }>;
  updateDraft(storeId: string, id: string, draft: CampaignDraft, expectedVersion: number): Promise<Readonly<Record<string, unknown>>>;
  submit(storeId: string, id: string, expectedVersion: number, settings: CommunitySettings, actorId: string): Promise<Readonly<Record<string, unknown>>>;
  withdraw(storeId: string, id: string, expectedVersion: number, actorId: string): Promise<Readonly<Record<string, unknown>>>;
  endEarly(storeId: string, id: string, expectedVersion: number, actorId: string): Promise<Readonly<Record<string, unknown>>>;
  price(storeId: string, id: string, productId: string, expectedVersion: number, actorId: string): Promise<Readonly<Record<string, unknown>>>;
  listStoreCampaigns(storeId: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  storeCampaign(storeId: string, id: string): Promise<Readonly<Record<string, unknown>> | null>;
  listReviewQueue(filter?: AdminCampaignFilter): Promise<readonly Readonly<Record<string, unknown>>[]>;
  review(actorId: string, id: string, action: "approve" | "reject", note: string, expectedVersion: number, settings: CommunitySettings): Promise<Readonly<Record<string, unknown>>>;
  platformCancel(actorId: string, id: string, reason: string, expectedVersion: number): Promise<Readonly<Record<string, unknown>>>;
  listPublic(viewerId: string | null, filter: PublicCampaignFilter, cursor: CampaignCursor | null, limit: number): Promise<{ readonly items: readonly Readonly<Record<string, unknown>>[]; readonly next: CampaignCursor | null }>;
  publicCampaign(viewerId: string | null, id: string): Promise<Readonly<Record<string, unknown>> | null>;
  reserve(userId: string, id: string, input: ReservationInput, principal?: import("./account.ts").IdentityPrincipal): Promise<Readonly<Record<string, unknown>>>;
  listReservations(userId: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  settle(now?: Date): Promise<{ readonly succeeded: number; readonly failed: number }>;
  publicCreatorQualified?(userId: string): Promise<boolean>;
  creatorQualified(userId: string, rules: import("./community-settings.ts").CreatorRules): Promise<boolean>;
}
