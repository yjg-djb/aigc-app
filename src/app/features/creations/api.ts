import { apiRequest, apiRequestWithMetadata } from "../../services/httpClient";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type CreationSummary<T> = { readonly id: string; readonly payload: T; readonly updated_at: string };
export type CreationPage<T> = { readonly items: readonly CreationSummary<T>[]; readonly nextCursor: string | null };

function record(value: unknown): Readonly<Record<string, unknown>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("作品服务返回了无效数据");
  return value as Readonly<Record<string, unknown>>;
}

function cursor(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const result = String(value);
  if (!result || result.length > 1000 || !/^[A-Za-z0-9_-]+$/u.test(result)) throw new Error("作品分页回执无效");
  return result;
}

function summary<T>(value: unknown): CreationSummary<T> {
  const source = record(value), id = String(source.id ?? "").toLowerCase(), updatedAt = String(source.updated_at ?? "");
  if (!UUID.test(id)) throw new Error("作品标识回执无效");
  if (!Number.isFinite(new Date(updatedAt).getTime())) throw new Error("作品更新时间回执无效");
  return { id, payload: record(source.payload) as T, updated_at: updatedAt };
}

export async function saveCreation<T>(payload: T, key: string): Promise<CreationSummary<T>> {
  const response = await apiRequestWithMetadata<unknown>("/api/creations", { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ payload, idempotency_key: key }) });
  if (response.idempotencyKey !== key || response.idempotencyReplayed === null) throw new Error("作品保存缺少可验证的幂等回执，请使用同一草稿重试");
  const receipt = summary<T>(response.data), authority = summary<T>(await apiRequest<unknown>(`/api/creations/${encodeURIComponent(receipt.id)}`));
  if (authority.id !== receipt.id) throw new Error("作品保存后的权威重读不一致，请使用同一草稿重试");
  return authority;
}

export async function listCreationPage<T>(nextCursor: string | null = null, limit = 20): Promise<CreationPage<T>> {
  const query = new URLSearchParams({ limit: String(limit) });
  if (nextCursor) query.set("cursor", nextCursor);
  const source = record(await apiRequest<unknown>(`/api/creations?${query.toString()}`));
  if (!Array.isArray(source.items)) throw new Error("作品列表回执无效");
  return { items: source.items.map(item => summary<T>(item)), nextCursor: cursor(source.next_cursor) };
}
