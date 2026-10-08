import { contentError, requireContentUuid } from "./content-community.ts";

export const RECOMMENDATION_VERSION = "rules-v1";
export const RECOMMENDATION_WINDOW = 100;
export interface RecommendationCandidate {
  readonly id: string; readonly authorId: string; readonly products: readonly string[];
  readonly categories: readonly string[]; readonly publishedAt: string; readonly version: number;
  readonly views: number; readonly engaged: number; readonly likes: number; readonly saves: number;
  readonly shares: number; readonly seen: boolean; readonly following: boolean;
}
export interface RecommendationInterest { readonly [category: string]: number; }
/** Initial, versioned rules. Counts are bounded unique-account signals, not raw plays. */
export function rankRecommendations(candidates: readonly RecommendationCandidate[], interests: RecommendationInterest,
  now: number, personalized: boolean, limit = RECOMMENDATION_WINDOW): RecommendationCandidate[] {
  const remaining = [...new Map(candidates.map(c => [c.id, c])).values()];
  const result: RecommendationCandidate[] = [];
  const score = (c: RecommendationCandidate) => {
    const ageHours = Math.max(0, (now - Date.parse(c.publishedAt)) / 3_600_000);
    const freshness = 3 / (1 + ageHours / 72);
    const quality = (Math.min(c.engaged, c.views) + Math.min(c.likes, c.views) + 2 * Math.min(c.saves, c.views)
      + Math.min(c.shares, c.views)) / (c.views + 20);
    const interest = personalized ? Math.min(4, c.categories.reduce((n, category) => n + (interests[category] ?? 0), 0)) + (c.following ? 1 : 0) : 0;
    return freshness + quality * 2 + interest - (personalized && c.seen ? 6 : 0);
  };
  while (remaining.length && result.length < limit) {
    const previous = result.at(-1);
    const diverse = remaining.filter(c => !previous || c.authorId !== previous.authorId && !c.products.some(id => previous.products.includes(id)));
    let pool = diverse.length ? diverse : remaining;
    // One in five slots gives low-exposure work a chance, without bypassing eligibility.
    if (result.length % 5 === 4) {
      const exploration = pool.filter(c => c.views < 20 && (!personalized || !c.seen));
      if (exploration.length) pool = exploration;
    }
    pool.sort((a, b) => score(b) - score(a) || b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id));
    const chosen = pool[0]!; result.push(chosen); remaining.splice(remaining.indexOf(chosen), 1);
  }
  return result;
}
export function recommendationCursor(session: string, position: number): string { return `r1.${session}.${position}`; }
export function parseRecommendationCursor(value: unknown): { session: string; position: number } | null {
  if (value == null || value === "") return null;
  const parts = String(value).split(".");
  if (parts.length !== 3 || parts[0] !== "r1" || !/^\d{1,3}$/.test(parts[2]!)) throw contentError("推荐已更新，请刷新", 409, "CONTENT_RECOMMENDATION_REFRESH_REQUIRED");
  const position = Number(parts[2]);
  if (position < 1 || position > RECOMMENDATION_WINDOW) throw contentError("推荐分页无效", 400, "CONTENT_RECOMMENDATION_CURSOR_INVALID");
  return { session: requireContentUuid(parts[1], "推荐会话"), position };
}
export interface RecommendationSignal {
  readonly sessionId: string; readonly contentId: string; readonly watchMs: number;
  readonly productOpened: boolean;
}
export function normalizeRecommendationSignal(value: unknown): RecommendationSignal {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw contentError("推荐反馈格式无效");
  const item = value as Record<string, unknown>;
  if (!Number.isSafeInteger(item.watch_ms) || Number(item.watch_ms) < 0 || Number(item.watch_ms) > 120_000
    || typeof item.product_opened !== "boolean") throw contentError("推荐反馈数值无效");
  return { sessionId: requireContentUuid(item.session_id), contentId: requireContentUuid(item.content_id), watchMs: Number(item.watch_ms), productOpened: item.product_opened };
}

export interface ContentRecommendationRepository {
 list(viewer: string | null, cursor: unknown, limit: number): Promise<{ items: readonly Readonly<Record<string, unknown>>[]; nextCursor: string | null }>;
 record(viewer: string, signal: RecommendationSignal): Promise<{ recorded: boolean; reason?: string }>;
 dismiss(viewer: string, id: string): Promise<{ dismissed: boolean; content_id: string }>;
}
