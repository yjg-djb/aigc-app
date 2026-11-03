import { createHash } from "node:crypto";
import { contentError, requireContentUuid, type ContentKeysetCursor, type PublicContentEntityType, type PublicContentEntityTab, type PublicContentEntityQuery, type PublicContentEntitySort } from "./content-community.ts";
export type { PublicContentEntityType, PublicContentEntityTab, PublicContentEntityQuery, PublicContentEntityPage, PublicContentEntityProfile, PublicContentEntitySort } from "./content-community.ts";

const SORTS = new Set<PublicContentEntitySort>(["newest", "popular", "price_asc", "price_desc"]);
export const PUBLIC_ENTITY_SEARCH_MAX = 40;
/** At most this many sorted/searched results are paged through (a store page, not a catalog search). */
export const PUBLIC_ENTITY_OFFSET_MAX = 500;

export function requirePublicContentEntityType(value: unknown): PublicContentEntityType {
  if (value !== "creator" && value !== "store") throw contentError("主页类型无效", 400, "CONTENT_ENTITY_TYPE_INVALID");
  return value;
}
function scope(viewer: string | null, type: PublicContentEntityType, id: string, tab: PublicContentEntityTab): string {
  return createHash("sha256").update(JSON.stringify(["public-entity-v1", viewer, type, id, tab])).digest("hex");
}
function orderedScope(viewer: string | null, type: PublicContentEntityType, id: string, sort: PublicContentEntitySort, q: string | null): string {
  return createHash("sha256").update(JSON.stringify(["public-entity-ordered-v1", viewer, type, id, sort, q])).digest("hex");
}
function timestamp(value: unknown): string {
  if (typeof value !== "string" || value.length > 80 || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.]\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/u.test(value) || !Number.isFinite(Date.parse(value))) throw new Error("invalid cursor timestamp");
  return value;
}
export function normalizePublicContentEntityQuery(input: { readonly tab?: unknown; readonly limit?: unknown; readonly cursor?: unknown; readonly sort?: unknown; readonly q?: unknown }, viewer: string | null, type: PublicContentEntityType, id: string): PublicContentEntityQuery {
  const tab = input.tab == null || input.tab === "" ? "content" : input.tab;
  if (tab !== "content" && tab !== "product") throw contentError("主页内容类型无效", 400, "CONTENT_ENTITY_TAB_INVALID");
  const sort = (input.sort == null || input.sort === "" ? "newest" : input.sort) as PublicContentEntitySort;
  if (!SORTS.has(sort) || (tab !== "product" && sort !== "newest")) throw contentError("主页排序方式无效", 400, "CONTENT_ENTITY_SORT_INVALID");
  const q = typeof input.q === "string" ? input.q.normalize("NFKC").trim().replace(/\s+/gu, " ") : input.q == null ? "" : null;
  if (q === null || q.length > PUBLIC_ENTITY_SEARCH_MAX || (q && tab !== "product")) throw contentError(`店内搜索需为 ${PUBLIC_ENTITY_SEARCH_MAX} 字以内的商品关键词`, 400, "CONTENT_ENTITY_SEARCH_INVALID");
  const rawLimit = input.limit == null || input.limit === "" ? "20" : String(input.limit);
  if (!/^[0-9]+$/u.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 50) throw contentError("分页数量需为 1 至 50 的整数", 400, "CONTENT_ENTITY_LIMIT_INVALID");
  const search = q || null;
  if (sort !== "newest" || search) return { tab, limit: Number(rawLimit), cursor: null, sort, q: search, offset: orderedOffset(input.cursor, viewer, type, id, sort, search) };
  let cursor: ContentKeysetCursor | null = null;
  if (input.cursor != null && input.cursor !== "") {
    try {
      if (typeof input.cursor !== "string" || input.cursor.length > 1000 || !/^[A-Za-z0-9_-]+$/u.test(input.cursor)) throw new Error("invalid cursor");
      const parsed = JSON.parse(Buffer.from(input.cursor, "base64url").toString("utf8")) as Record<string, unknown>;
      if (parsed.v !== 1 || parsed.scope !== scope(viewer, type, id, tab)) throw new Error("wrong cursor scope");
      cursor = { at: timestamp(parsed.at), id: requireContentUuid(parsed.id) };
    } catch { throw contentError("主页分页游标无效或不属于当前主页", 400, "CONTENT_ENTITY_CURSOR_INVALID"); }
  }
  return { tab, limit: Number(rawLimit), cursor, sort, q: null, offset: 0 };
}
function orderedOffset(value: unknown, viewer: string | null, type: PublicContentEntityType, id: string, sort: PublicContentEntitySort, q: string | null): number {
  if (value == null || value === "") return 0;
  try {
    if (typeof value !== "string" || value.length > 1000 || !/^[A-Za-z0-9_-]+$/u.test(value)) throw new Error("invalid cursor");
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    if (parsed.v !== 2 || parsed.scope !== orderedScope(viewer, type, id, sort, q) || !Number.isInteger(parsed.offset)
      || (parsed.offset as number) < 1 || (parsed.offset as number) > PUBLIC_ENTITY_OFFSET_MAX) throw new Error("wrong cursor");
    return parsed.offset as number;
  } catch { throw contentError("主页分页游标无效或不属于当前主页", 400, "CONTENT_ENTITY_CURSOR_INVALID"); }
}
export function encodePublicContentEntityOffsetCursor(offset: number, viewer: string | null, type: PublicContentEntityType, id: string, sort: PublicContentEntitySort, q: string | null): string | null {
  if (!Number.isInteger(offset) || offset < 1 || offset > PUBLIC_ENTITY_OFFSET_MAX) return null;  // Past the cap the list simply ends.
  return Buffer.from(JSON.stringify({ v: 2, offset, scope: orderedScope(viewer, type, id, sort, q) }), "utf8").toString("base64url");
}
export function encodePublicContentEntityCursor(at: string, itemId: string, viewer: string | null, type: PublicContentEntityType, id: string, tab: PublicContentEntityTab): string {
  return Buffer.from(JSON.stringify({ v: 1, at: timestamp(at), id: requireContentUuid(itemId), scope: scope(viewer, type, id, tab) }), "utf8").toString("base64url");
}
