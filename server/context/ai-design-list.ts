import { aiGenerationError, generationFingerprint, requireAiUuid, type AiDesignListCursor, type AiDesignListQuery, type AiDesignSessionSummary } from "./ai-generation.ts";

function timestamp(value: unknown): string {
  const text = String(value ?? ""), match = text.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/u);
  if (!match || !Number.isFinite(Date.parse(text)) || new Date(text).toISOString().slice(0, 19) !== match[1]) throw new Error("invalid-time");
  return `${match[1]}.${(match[2] ?? "").padEnd(6, "0")}Z`;
}
export function encodeDesignListCursor(at: unknown, key: unknown, userId: string): string {
  return Buffer.from(JSON.stringify({ v: 1, at: timestamp(at), key: requireAiUuid(key, "创建请求"), scope: generationFingerprint({ userId, resource: "design-creations" }) })).toString("base64url");
}
export function normalizeDesignListQuery(input: { readonly cursor: unknown; readonly limit: unknown }, userIdValue: string): AiDesignListQuery {
  const userId = requireAiUuid(userIdValue, "账号"), limit = input.limit == null ? 20 : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw aiGenerationError("草稿页大小必须为 1 至 50", 400, "AI_DESIGN_PAGE_LIMIT_INVALID");
  let cursor: AiDesignListCursor | null = null;
  if (input.cursor != null && input.cursor !== "") {
    try {
      if (typeof input.cursor !== "string" || input.cursor.length > 1000 || !/^[A-Za-z0-9_-]+$/u.test(input.cursor)) throw new Error("invalid");
      const raw = Buffer.from(input.cursor, "base64url"); if (raw.toString("base64url") !== input.cursor) throw new Error("invalid");
      const value: unknown = JSON.parse(raw.toString("utf8"));
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid");
      const parsed = value as Record<string, unknown>;
      if (Object.keys(parsed).sort().join(",") !== "at,key,scope,v" || parsed.v !== 1 || parsed.scope !== generationFingerprint({ userId, resource: "design-creations" })) throw new Error("invalid");
      cursor = { at: timestamp(parsed.at), key: requireAiUuid(parsed.key, "创建请求") };
    } catch { throw aiGenerationError("草稿分页记录无效，请重新读取列表", 400, "AI_DESIGN_CURSOR_INVALID"); }
  }
  return { userId, limit, cursor };
}
export function designSummary(value: { readonly id: unknown; readonly title: unknown; readonly productType: unknown; readonly status: unknown; readonly version: unknown; readonly createdAt: unknown; readonly updatedAt: unknown }): AiDesignSessionSummary {
  if (typeof value.title !== "string" || !value.title.trim() || value.title.length > 160 || typeof value.productType !== "string" || !value.productType.trim() || value.productType.length > 120
    || !["active", "completed", "failed", "abandoned"].includes(String(value.status)) || !Number.isSafeInteger(Number(value.version)) || Number(value.version) < 1) {
    throw aiGenerationError("草稿摘要无法核对，请稍后重新读取", 409, "AI_DESIGN_SUMMARY_INVALID");
  }
  return { id: requireAiUuid(value.id, "草稿"), title: value.title, productType: value.productType, status: value.status as AiDesignSessionSummary["status"], version: Number(value.version),
    createdAt: timestamp(value.createdAt), updatedAt: timestamp(value.updatedAt) };
}
