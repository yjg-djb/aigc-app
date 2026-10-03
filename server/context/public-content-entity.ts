import { createHash } from "node:crypto";
import { contentError, requireContentUuid, type ContentKeysetCursor, type PublicContentEntityType, type PublicContentEntityTab, type PublicContentEntityQuery } from "./content-community.ts";
export type { PublicContentEntityType, PublicContentEntityTab, PublicContentEntityQuery, PublicContentEntityPage, PublicContentEntityProfile } from "./content-community.ts";

export function requirePublicContentEntityType(value: unknown): PublicContentEntityType {
  if (value !== "creator" && value !== "store") throw contentError("主页类型无效", 400, "CONTENT_ENTITY_TYPE_INVALID");
  return value;
}
function scope(viewer: string | null, type: PublicContentEntityType, id: string, tab: PublicContentEntityTab): string {
  return createHash("sha256").update(JSON.stringify(["public-entity-v1", viewer, type, id, tab])).digest("hex");
}
function timestamp(value: unknown): string {
  if (typeof value !== "string" || value.length > 80 || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.]\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/u.test(value) || !Number.isFinite(Date.parse(value))) throw new Error("invalid cursor timestamp");
  return value;
}
export function normalizePublicContentEntityQuery(input: { readonly tab?: unknown; readonly limit?: unknown; readonly cursor?: unknown }, viewer: string | null, type: PublicContentEntityType, id: string): PublicContentEntityQuery {
  const tab = input.tab == null || input.tab === "" ? "content" : input.tab;
  if (tab !== "content" && tab !== "product") throw contentError("主页内容类型无效", 400, "CONTENT_ENTITY_TAB_INVALID");
  const rawLimit = input.limit == null || input.limit === "" ? "20" : String(input.limit);
  if (!/^[0-9]+$/u.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 50) throw contentError("分页数量需为 1 至 50 的整数", 400, "CONTENT_ENTITY_LIMIT_INVALID");
  let cursor: ContentKeysetCursor | null = null;
  if (input.cursor != null && input.cursor !== "") {
    try {
      if (typeof input.cursor !== "string" || input.cursor.length > 1000 || !/^[A-Za-z0-9_-]+$/u.test(input.cursor)) throw new Error("invalid cursor");
      const parsed = JSON.parse(Buffer.from(input.cursor, "base64url").toString("utf8")) as Record<string, unknown>;
      if (parsed.v !== 1 || parsed.scope !== scope(viewer, type, id, tab)) throw new Error("wrong cursor scope");
      cursor = { at: timestamp(parsed.at), id: requireContentUuid(parsed.id) };
    } catch { throw contentError("主页分页游标无效或不属于当前主页", 400, "CONTENT_ENTITY_CURSOR_INVALID"); }
  }
  return { tab, limit: Number(rawLimit), cursor };
}
export function encodePublicContentEntityCursor(at: string, itemId: string, viewer: string | null, type: PublicContentEntityType, id: string, tab: PublicContentEntityTab): string {
  return Buffer.from(JSON.stringify({ v: 1, at: timestamp(at), id: requireContentUuid(itemId), scope: scope(viewer, type, id, tab) }), "utf8").toString("base64url");
}
