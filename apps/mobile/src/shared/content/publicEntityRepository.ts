import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { normalizePublicAssetOrigin, normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";
import { decodeSearchResult } from "../catalog/publicCatalogDecoder.ts";
import { PUBLIC_ENTITY_SEARCH_MAX, type PublicEntityPage, type PublicEntityRead, type PublicEntitySort, type PublicEntityTab, type PublicEntityType } from "./publicEntityTypes.ts";

const SORTS: readonly PublicEntitySort[] = ["popular", "newest", "price_asc", "price_desc"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function invalid(path: string): never {
  throw new MobileApiError({ kind: "protocol", code: "INVALID_PUBLIC_ENTITY_RESPONSE", message: "主页数据暂时无法读取。", details: { path } });
}
function record(value: unknown, path: string): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : invalid(path);
}
function text(value: unknown, path: string): string { return typeof value === "string" ? value : invalid(path); }
function id(value: unknown, path: string): string { const parsed = text(value, path); return UUID.test(parsed) ? parsed.toLowerCase() : invalid(path); }
function nullableId(value: unknown, path: string): string | null { return value === null ? null : id(value, path); }
function count(value: unknown, path: string): number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid(path); }
function bool(value: unknown, path: string): boolean { return typeof value === "boolean" ? value : invalid(path); }

export function decodePublicEntityPage(value: unknown, type: PublicEntityType, entityId: string, tab: PublicEntityTab, limit: number, cursor: string | null): PublicEntityPage {
  const source = record(value, "entity");
  const profile = record(source.profile, "profile");
  const counts = record(profile.counts, "profile.counts");
  const viewer = record(profile.viewer, "profile.viewer");
  if (profile.type !== type || id(profile.id, "profile.id") !== entityId) invalid("profile.target");
  const creatorId = nullableId(profile.creator_id, "profile.creator_id");
  const storeId = nullableId(profile.store_id, "profile.store_id");
  if ((type === "creator" && creatorId !== entityId) || (type === "store" && storeId !== entityId)) invalid("profile.owner");
  const following = bool(viewer.following, "profile.viewer.following");
  const followers = counts.followers === null ? null : count(counts.followers, "profile.counts.followers");
  if (creatorId === null && (following || followers !== null)) invalid("profile.following");
  const title = text(profile.title, "profile.title");
  if (!title.trim()) invalid("profile.title");
  if (!Array.isArray(source.items) || source.items.length > limit) invalid("items");
  const items = source.items.map((item, index) => decodeSearchResult(item, `items[${index}]`));
  const seen = new Set<string>();
  for (const item of items) {
    const targetId = id(item.target.resourceId, "items.target.id");
    if (item.type !== tab || item.target.type !== tab || (item.contentId != null && item.contentId !== targetId) || seen.has(targetId)) invalid("items.target");
    seen.add(targetId);
  }
  const nextCursor = source.next_cursor === null ? null : text(source.next_cursor, "next_cursor");
  if (nextCursor !== null && (!nextCursor || nextCursor.length > 4096 || nextCursor === cursor)) invalid("next_cursor");
  return {
    profile: { type, id: entityId, title, subtitle: text(profile.subtitle, "profile.subtitle"),
      imageUrl: profile.image_url === null ? null : text(profile.image_url, "profile.image_url"), badge: text(profile.badge, "profile.badge"),
      creatorId, storeId, counts: { works: count(counts.works, "profile.counts.works"), followers, products: count(counts.products, "profile.counts.products") }, viewer: { following } },
    items, nextCursor,
  };
}

export function createPublicEntityRepository(client: MobileApiClient, options: { readonly publicAssetOrigin?: string } = {}) {
  const origin = normalizePublicAssetOrigin(options.publicAssetOrigin);
  return {
    async getPage(type: PublicEntityType, entityIdInput: string, tab: PublicEntityTab, input: { readonly limit?: number; readonly cursor?: string | null; readonly sort?: PublicEntitySort; readonly q?: string } = {}): Promise<PublicEntityRead> {
      const entityId = entityIdInput.trim().toLowerCase();
      const limit = input.limit ?? 20;
      const cursor = input.cursor ?? null;
      const sort = input.sort ?? null, q = input.q?.trim() || null;
      if (!UUID.test(entityId) || !["creator", "store"].includes(type) || !["content", "product"].includes(tab) || !Number.isInteger(limit) || limit < 1 || limit > 50 || (cursor !== null && (typeof cursor !== "string" || !cursor || cursor.length > 4096))
        || (sort !== null && (tab !== "product" || !SORTS.includes(sort))) || (q !== null && (tab !== "product" || q.length > PUBLIC_ENTITY_SEARCH_MAX))) {
        throw new MobileApiError({ kind: "configuration", code: "INVALID_PUBLIC_ENTITY_QUERY", message: "主页查询参数无效。" });
      }
      const query = new URLSearchParams({ tab, limit: String(limit) });
      if (cursor) query.set("cursor", cursor);
      if (sort) query.set("sort", sort);
      if (q) query.set("q", q);
      const response = await client.requestWithMetadata<unknown>(`/api/content/entities/${type}/${encodeURIComponent(entityId)}?${query}`, { auth: "optional" });
      if (response.status !== 200 || !response.requestId) invalid("metadata");
      const page = decodePublicEntityPage(response.data, type, entityId, tab, limit, cursor);
      return { value: { ...page, profile: { ...page.profile, imageUrl: normalizePublicAssetUrl(page.profile.imageUrl, origin) },
        items: page.items.map(item => ({ ...item, imageUrl: normalizePublicAssetUrl(item.imageUrl, origin) })) },
      requestId: response.requestId, clientRequestId: response.clientRequestId, traceId: response.traceId };
    },
  };
}

export function mergePublicEntityPages(current: PublicEntityPage, next: PublicEntityPage, requestedCursor: string, maximum = 100): PublicEntityPage & { readonly capped: boolean } {
  const before = current.profile; const after = next.profile;
  const seen = new Set(current.items.map(item => item.target.resourceId));
  if (before.type !== after.type || before.id !== after.id || before.creatorId !== after.creatorId || before.storeId !== after.storeId || next.nextCursor === requestedCursor || next.items.some(item => seen.has(item.target.resourceId))) invalid("continuation");
  const items = [...current.items, ...next.items];
  const capped = items.length > maximum || (items.length === maximum && next.nextCursor !== null);
  return { ...next, items: items.slice(0, maximum), nextCursor: capped ? null : next.nextCursor, capped };
}
