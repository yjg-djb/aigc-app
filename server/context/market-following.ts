import { createHash } from "node:crypto";
import { contentError, requireContentUuid } from "./content-community.ts";

/** Market "关注": products from the stores whose owner the caller follows, or the products the caller saved. */
export type MarketFollowingSource = "stores" | "favorites";
export interface MarketFollowingCursor { readonly at: string; readonly id: string }
export interface MarketFollowingQuery { readonly source: MarketFollowingSource; readonly cursor: MarketFollowingCursor | null; readonly limit: number }
/** A product is "new" for this long after it went on sale. */
export const MARKET_FOLLOWING_NEW_DAYS = 7;
export const MARKET_FOLLOWING_SUGGESTIONS = 6;

function scope(userId: string, source: MarketFollowingSource): string {
  return createHash("sha256").update(JSON.stringify(["market-following-v1", userId, source])).digest("hex");
}
function timestamp(value: unknown): string {
  if (typeof value !== "string" || value.length > 80 || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.]\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/u.test(value) || !Number.isFinite(Date.parse(value))) throw new Error("invalid cursor timestamp");
  return value;
}

export function normalizeMarketFollowingQuery(input: { readonly source?: unknown; readonly cursor?: unknown; readonly limit?: unknown }, userId: string): MarketFollowingQuery {
  const source = input.source == null || input.source === "" ? "stores" : input.source;
  if (source !== "stores" && source !== "favorites") throw contentError("关注商品来源无效", 400, "MARKET_FOLLOWING_SOURCE_INVALID");
  const rawLimit = input.limit == null || input.limit === "" ? "20" : String(input.limit);
  if (!/^[0-9]+$/u.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 50) throw contentError("分页数量需为 1 至 50 的整数", 400, "MARKET_FOLLOWING_LIMIT_INVALID");
  let cursor: MarketFollowingCursor | null = null;
  if (input.cursor != null && input.cursor !== "") {
    try {
      if (typeof input.cursor !== "string" || input.cursor.length > 1000 || !/^[A-Za-z0-9_-]+$/u.test(input.cursor)) throw new Error("invalid cursor");
      const parsed = JSON.parse(Buffer.from(input.cursor, "base64url").toString("utf8")) as Record<string, unknown>;
      if (parsed.v !== 1 || parsed.scope !== scope(userId, source)) throw new Error("wrong cursor scope");
      cursor = { at: timestamp(parsed.at), id: requireContentUuid(parsed.id) };
    } catch { throw contentError("关注分页游标无效或不属于当前账号", 400, "MARKET_FOLLOWING_CURSOR_INVALID"); }
  }
  return { source, cursor, limit: Number(rawLimit) };
}

export function encodeMarketFollowingCursor(at: string, id: string, userId: string, source: MarketFollowingSource): string {
  return Buffer.from(JSON.stringify({ v: 1, at: timestamp(at), id: requireContentUuid(id), scope: scope(userId, source) }), "utf8").toString("base64url");
}
