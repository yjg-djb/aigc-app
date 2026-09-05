import { MobileApiError } from "../../platform/network/apiError.ts";
import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import type { AiDesignSessionPage, AiDesignSessionSummary } from "./aiTypes.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function invalid(): never { throw new MobileApiError({ kind: "protocol", code: "AI_DESIGN_PAGE_INVALID", message: "草稿列表无法核对，请重新读取。" }); }
function record(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) return invalid(); return value as Record<string, unknown>; }
function text(value: unknown, maximum: number): string { if (typeof value !== "string" || !value.trim() || value.length > maximum) return invalid(); return value; }
function timestamp(value: unknown): string {
  const result = text(value, 40), match = result.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d{1,6})?Z$/u);
  if (!match || !Number.isFinite(Date.parse(result)) || new Date(result).toISOString().slice(0, 19) !== match[1]) return invalid(); return result;
}
function cursor(value: unknown): string | null {
  if (value === null) return null;
  const result = text(value, 1000); if (!/^[A-Za-z0-9_-]+$/u.test(result)) return invalid(); return result;
}
export async function readDesignSessionPage(client: MobileApiClient, input: { readonly cursor?: string | null; readonly limit?: number; readonly signal?: AbortSignal } = {}): Promise<AiDesignSessionPage> {
  const limit = input.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new MobileApiError({ kind: "configuration", code: "AI_DESIGN_PAGE_LIMIT_INVALID", message: "草稿页大小无效。" });
  const after = input.cursor == null ? null : cursor(input.cursor), params = new URLSearchParams({ limit: String(limit) });
  if (after) params.set("cursor", after);
  const response = await client.requestWithMetadata<unknown>(`/api/ai/design/sessions?${params}`, { auth: "required", signal: input.signal });
  if (response.status !== 200 || !response.requestId) return invalid();
  const data = record(response.data);
  if (!Array.isArray(data.items) || data.items.length > limit) return invalid();
  const nextCursor = cursor(data.nextCursor), seen = new Set<string>();
  const items = data.items.map((value): AiDesignSessionSummary => {
    const row = record(value), id = text(row.id, 36).toLowerCase();
    if (!uuid.test(id) || seen.has(id) || !["active", "completed", "failed", "abandoned"].includes(String(row.status)) || !Number.isSafeInteger(row.version) || Number(row.version) < 1) return invalid();
    seen.add(id);
    return { id, title: text(row.title, 160), productType: text(row.productType, 120), status: row.status as AiDesignSessionSummary["status"], version: Number(row.version), createdAt: timestamp(row.createdAt), updatedAt: timestamp(row.updatedAt) };
  });
  if (nextCursor !== null && (items.length !== limit || nextCursor === after)) return invalid();
  return { items, nextCursor };
}
