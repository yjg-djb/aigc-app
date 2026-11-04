import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { normalizePublicAssetOrigin, normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";

/** Reservation-style crowdfunding (user-approved 2026-11-04): reserving never pays; the server owns every count and state. */
export type CampaignStatus = "live" | "succeeded" | "priced" | "failed";
export type CampaignFilter = "live" | "ending" | "succeeded";
export type CampaignOption = { readonly name: string; readonly values: readonly string[] };
export type Reservation = { readonly quantity: number; readonly selection: Readonly<Record<string, string>> };
export type Campaign = {
  readonly id: string; readonly status: CampaignStatus; readonly title: string; readonly description: string; readonly category: string;
  readonly coverUrl: string | null; readonly imageUrls: readonly string[];
  readonly targetQuantity: number; readonly reservedQuantity: number; readonly priceMin: number; readonly priceMax: number; readonly currency: string;
  readonly durationDays: number; readonly shipDays: number; readonly perUserLimit: number; readonly options: readonly CampaignOption[];
  readonly startsAt: string | null; readonly endsAt: string | null; readonly finalPrice: number | null; readonly productId: string | null; readonly priorityUntil: string | null;
  readonly store: { readonly id: string; readonly name: string; readonly logoUrl: string | null };
  readonly viewerReservation: Reservation | null;
};
export type CampaignPage = { readonly items: readonly Campaign[]; readonly nextCursor: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const STATUSES: readonly CampaignStatus[] = ["live", "succeeded", "priced", "failed"];
type Origin = ReturnType<typeof normalizePublicAssetOrigin>;
function invalid(path: string): never {
  throw new MobileApiError({ kind: "protocol", code: "INVALID_CROWDFUNDING_RESPONSE", message: "众筹信息暂时无法读取。", details: { path } });
}
function record(value: unknown, path: string): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : invalid(path);
}
function text(value: unknown, path: string): string { return typeof value === "string" ? value : invalid(path); }
function nullableText(value: unknown, path: string): string | null { return value === null ? null : text(value, path); }
function id(value: unknown, path: string): string { const parsed = text(value, path); return UUID.test(parsed) ? parsed.toLowerCase() : invalid(path); }
function count(value: unknown, path: string): number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid(path); }
function amount(value: unknown, path: string): number { return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : invalid(path); }
function reservation(value: unknown, path: string): Reservation | null {
  if (value === null || value === undefined) return null;
  const source = record(value, path), selection = record(source.selection, `${path}.selection`);
  if (Object.values(selection).some(item => typeof item !== "string")) invalid(`${path}.selection`);
  return { quantity: count(source.quantity, `${path}.quantity`), selection: selection as Record<string, string> };
}

export function decodeCampaign(value: unknown, path: string, origin: Origin): Campaign {
  const source = record(value, path), store = record(source.store, `${path}.store`);
  const status = source.status as CampaignStatus;
  if (!STATUSES.includes(status)) invalid(`${path}.status`);
  if (!Array.isArray(source.options) || !Array.isArray(source.image_urls)) invalid(`${path}.lists`);
  const options = source.options.map((option, index) => {
    const item = record(option, `${path}.options[${index}]`);
    if (!Array.isArray(item.values) || item.values.some(entry => typeof entry !== "string")) invalid(`${path}.options[${index}].values`);
    return { name: text(item.name, `${path}.options[${index}].name`), values: item.values as string[] };
  });
  const asset = (url: string | null) => normalizePublicAssetUrl(url, origin);
  return {
    id: id(source.id, `${path}.id`), status, title: text(source.title, `${path}.title`), description: text(source.description, `${path}.description`), category: text(source.category, `${path}.category`),
    coverUrl: asset(nullableText(source.cover_url, `${path}.cover_url`)), imageUrls: source.image_urls.map((url, index) => asset(text(url, `${path}.image_urls[${index}]`))).filter((url): url is string => url !== null),
    targetQuantity: count(source.target_quantity, `${path}.target_quantity`), reservedQuantity: count(source.reserved_quantity, `${path}.reserved_quantity`),
    priceMin: amount(source.price_min, `${path}.price_min`), priceMax: amount(source.price_max, `${path}.price_max`), currency: text(source.currency, `${path}.currency`),
    durationDays: count(source.duration_days, `${path}.duration_days`), shipDays: count(source.ship_days, `${path}.ship_days`), perUserLimit: count(source.per_user_limit, `${path}.per_user_limit`),
    options, startsAt: nullableText(source.starts_at, `${path}.starts_at`), endsAt: nullableText(source.ends_at, `${path}.ends_at`),
    finalPrice: source.final_price === null ? null : amount(source.final_price, `${path}.final_price`), productId: source.product_id === null ? null : id(source.product_id, `${path}.product_id`),
    priorityUntil: nullableText(source.priority_until, `${path}.priority_until`),
    store: { id: id(store.id, `${path}.store.id`), name: text(store.name, `${path}.store.name`), logoUrl: asset(nullableText(store.logo_url, `${path}.store.logo_url`)) },
    viewerReservation: reservation(source.viewer_reservation, `${path}.viewer_reservation`),
  };
}

export function createCrowdfundingRepository(client: MobileApiClient, options: { readonly publicAssetOrigin?: string } = {}) {
  const origin = normalizePublicAssetOrigin(options.publicAssetOrigin);
  return {
    async list(filter: CampaignFilter, cursor: string | null = null, limit = 20): Promise<CampaignPage> {
      if (!["live", "ending", "succeeded"].includes(filter) || !Number.isInteger(limit) || limit < 1 || limit > 50 || (cursor !== null && (!cursor || cursor.length > 4096))) {
        throw new MobileApiError({ kind: "configuration", code: "INVALID_CROWDFUNDING_QUERY", message: "众筹查询参数无效。" });
      }
      const query = new URLSearchParams({ filter, limit: String(limit) });
      if (cursor) query.set("cursor", cursor);
      const response = await client.requestWithMetadata<unknown>(`/api/crowdfunding?${query}`, { auth: "optional" });
      if (response.status !== 200) invalid("status");
      const body = record(response.data, "list");
      if (body.filter !== filter || !Array.isArray(body.items) || body.items.length > limit) invalid("items");
      const nextCursor = body.next_cursor === null ? null : text(body.next_cursor, "next_cursor");
      if (nextCursor !== null && (!nextCursor || nextCursor === cursor)) invalid("next_cursor");
      return { items: body.items.map((item, index) => decodeCampaign(item, `items[${index}]`, origin)), nextCursor };
    },
    async detail(campaignId: string): Promise<Campaign> {
      const response = await client.requestWithMetadata<unknown>(`/api/crowdfunding/${encodeURIComponent(campaignId)}`, { auth: "optional" });
      if (response.status !== 200) invalid("status");
      const campaign = decodeCampaign(response.data, "campaign", origin);
      if (campaign.id !== campaignId.toLowerCase()) invalid("campaign.id");
      return campaign;
    },
    /** States the wanted reservation (or none); the server answers with the new total. Callers reread the detail after. */
    async reserve(campaignId: string, wanted: Reservation | null): Promise<{ readonly reservedQuantity: number; readonly reservation: Reservation | null }> {
      const response = await client.requestWithMetadata<unknown>(`/api/crowdfunding/${encodeURIComponent(campaignId)}/reservation`, {
        method: "PUT", auth: "required", body: wanted ? { active: true, quantity: wanted.quantity, selection: wanted.selection } : { active: false } });
      if (response.status !== 200) invalid("status");
      const body = record(response.data, "reservation");
      if (body.campaign_id !== campaignId.toLowerCase()) invalid("reservation.campaign_id");
      return { reservedQuantity: count(body.reserved_quantity, "reserved_quantity"), reservation: reservation(body.reservation, "reservation.reservation") };
    },
  };
}
