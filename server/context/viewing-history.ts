import { Buffer } from "node:buffer";
import type { IdentityPrincipal } from "./account.ts";

/** Approved UI item C (2026-10-20): the account's real viewing history. */
export type ViewingResourceType = "product" | "content";
export interface ViewingHistoryItem {
  readonly type: ViewingResourceType;
  readonly id: string;
  readonly title: string;
  readonly image_url: string | null;
  readonly viewed_at: string;
  /** Products: the current public price; content: null. */
  readonly price: number | null;
  readonly currency: string | null;
  /** Content: the author's public name; products: null. */
  readonly author_name: string | null;
}
export interface ViewingHistoryCursor { readonly at: string; readonly type: ViewingResourceType; readonly id: string }
export interface ViewingHistoryPage { readonly items: readonly ViewingHistoryItem[]; readonly next: ViewingHistoryCursor | null }

export interface ViewingHistoryRepository {
  ensurePrincipal(principal: IdentityPrincipal): Promise<void>;
  /** false when the resource is not publicly visible (nothing is recorded then). */
  record(userId: string, type: ViewingResourceType, resourceId: string): Promise<boolean>;
  list(userId: string, type: ViewingResourceType | null, cursor: ViewingHistoryCursor | null, limit: number): Promise<ViewingHistoryPage>;
  clear(userId: string): Promise<number>;
  /** Removes one entry of this account; false when there was none. */
  remove(userId: string, type: ViewingResourceType, resourceId: string): Promise<boolean>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u;

export function viewingHistoryError(message: string, statusCode: number, code: string): Error {
  return Object.assign(new Error(message), { statusCode, code, expose: true });
}

export function requireViewingType(value: unknown): ViewingResourceType {
  if (value === "product" || value === "content") return value;
  throw viewingHistoryError("浏览记录类型无效", 400, "VIEWING_HISTORY_TYPE_INVALID");
}

export function optionalViewingType(value: unknown): ViewingResourceType | null {
  return value === null || value === undefined || value === "" ? null : requireViewingType(value);
}

export function requireViewingResourceId(value: unknown): string {
  const id = String(value ?? "").trim().toLowerCase();
  if (!UUID.test(id)) throw viewingHistoryError("浏览记录标识无效", 400, "VIEWING_HISTORY_RESOURCE_INVALID");
  return id;
}

export function normalizeViewingHistoryLimit(value: unknown): number {
  if (value === null || value === undefined || value === "") return 30;
  const text = String(value);
  const limit = Number(text);
  if (!/^\d{1,2}$/u.test(text) || limit < 1 || limit > 50) throw viewingHistoryError("浏览记录分页数量必须是 1 到 50", 400, "VIEWING_HISTORY_LIMIT_INVALID");
  return limit;
}

/** Cursors are bound to the account and the type filter that produced them. */
export function encodeViewingHistoryCursor(cursor: ViewingHistoryCursor, userId: string, filter: ViewingResourceType | null): string {
  return Buffer.from(JSON.stringify({ v: 1, owner: userId, filter, ...cursor })).toString("base64url");
}

export function decodeViewingHistoryCursor(value: unknown, userId: string, filter: ViewingResourceType | null): ViewingHistoryCursor | null {
  if (value === null || value === undefined || value === "") return null;
  const invalid = () => viewingHistoryError("浏览记录分页游标无效", 400, "VIEWING_HISTORY_CURSOR_INVALID");
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(Buffer.from(String(value), "base64url").toString("utf8")) as Record<string, unknown>; } catch { throw invalid(); }
  if (!parsed || parsed.v !== 1 || parsed.owner !== userId || (parsed.filter ?? null) !== filter
    || typeof parsed.at !== "string" || !TIMESTAMP.test(parsed.at) || typeof parsed.id !== "string" || !UUID.test(parsed.id)
    || (parsed.type !== "product" && parsed.type !== "content")) throw invalid();
  return { at: parsed.at, type: parsed.type, id: parsed.id };
}
