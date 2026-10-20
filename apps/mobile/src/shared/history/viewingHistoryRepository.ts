import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";

/** Approved UI item C (2026-10-20): the account's real viewing history, owned by the server. */
export type ViewingHistoryType = "product" | "content";
export type ViewingHistoryEntry = {
  readonly type: ViewingHistoryType; readonly id: string; readonly title: string; readonly imageUrl: string | null; readonly viewedAt: string;
};
export type ViewingHistoryPage = { readonly items: readonly ViewingHistoryEntry[]; readonly nextCursor: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const PAGE_LIMIT = 30;
function invalid(): never {
  throw new MobileApiError({ kind: "protocol", code: "VIEWING_HISTORY_RESPONSE_INVALID", message: "观看历史数据异常，请稍后重试。" });
}
function requireType(value: unknown): ViewingHistoryType { return value === "product" || value === "content" ? value : invalid(); }
function requireId(value: unknown): string { return typeof value === "string" && UUID.test(value) ? value : invalid(); }

function decodeEntry(value: unknown, origin: string | null): ViewingHistoryEntry {
  if (!value || typeof value !== "object") return invalid();
  const raw = value as Record<string, unknown>;
  if (typeof raw.title !== "string" || !raw.title.trim() || !(raw.image_url === null || typeof raw.image_url === "string")
    || typeof raw.viewed_at !== "string" || !Number.isFinite(Date.parse(raw.viewed_at))) return invalid();
  return { type: requireType(raw.type), id: requireId(raw.id), title: raw.title, imageUrl: normalizePublicAssetUrl(raw.image_url as string | null, origin), viewedAt: raw.viewed_at };
}

export function createViewingHistoryClient(client: Pick<MobileApiClient, "requestWithMetadata">, binding: string, fence: () => void, origin: string | null = null) {
  const options = () => ({ auth: "required" as const, expectedSessionBinding: binding, assertSessionBinding: fence });
  return {
    async record(type: ViewingHistoryType, id: string): Promise<boolean> {
      fence();
      const response = await client.requestWithMetadata<unknown>(`/api/me/viewing-history/${requireType(type)}/${requireId(id)}`,
        { ...options(), method: "PUT", replayPolicy: "never", timeoutMs: 5000 });
      fence();
      const raw = response.data as Record<string, unknown> | null;
      if (response.status !== 200 || !raw || raw.type !== type || raw.id !== id || typeof raw.recorded !== "boolean") return invalid();
      return raw.recorded;
    },
    async list(type: ViewingHistoryType | null, cursor: string | null): Promise<ViewingHistoryPage> {
      fence();
      const query = new URLSearchParams({ limit: String(PAGE_LIMIT) });
      if (type) query.set("type", type);
      if (cursor) query.set("cursor", cursor);
      const response = await client.requestWithMetadata<unknown>(`/api/me/viewing-history?${query.toString()}`, { ...options(), replayPolicy: "safe-read" });
      fence();
      const raw = response.data as Record<string, unknown> | null;
      if (response.status !== 200 || !raw || !Array.isArray(raw.items) || raw.items.length > PAGE_LIMIT
        || !(raw.next_cursor === null || typeof raw.next_cursor === "string" && raw.next_cursor.length > 0 && raw.next_cursor !== cursor)) return invalid();
      const items = raw.items.map(item => decodeEntry(item, origin));
      if (type && items.some(item => item.type !== type)) return invalid();
      if (new Set(items.map(item => `${item.type}:${item.id}`)).size !== items.length) return invalid();
      return { items, nextCursor: raw.next_cursor as string | null };
    },
    async clear(): Promise<number> {
      fence();
      const response = await client.requestWithMetadata<unknown>("/api/me/viewing-history", { ...options(), method: "DELETE", replayPolicy: "never" });
      fence();
      const raw = response.data as Record<string, unknown> | null;
      if (response.status !== 200 || !raw || !Number.isInteger(raw.cleared) || (raw.cleared as number) < 0) return invalid();
      return raw.cleared as number;
    },
  };
}
export type ViewingHistoryClient = ReturnType<typeof createViewingHistoryClient>;
