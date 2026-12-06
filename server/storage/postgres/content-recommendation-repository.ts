import { publicCreation, withOnSaleRelatedProducts } from "./content-community-repository.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { contentError } from "../../context/content-community.ts";
import { parseRecommendationCursor, rankRecommendations, recommendationCursor, type RecommendationCandidate, type RecommendationSignal } from "../../context/content-recommendation.ts";

type Row = Record<string, unknown>;
interface Preferences { personalized: boolean; analytics: boolean }

async function bindViewer(tx: QueryExecutor, viewer: string | null): Promise<Preferences> {
  await tx.query("select set_config('app.account_id',$1,true)", [viewer ?? ""]);
  const { rows } = await tx.query<Preferences>("select personalized,analytics from public.rec_context()");
  if (!rows[0]) throw contentError("账号不可用", 403, "CONTENT_ACCOUNT_INACTIVE");
  return rows[0];
}

async function candidates(tx: QueryExecutor): Promise<RecommendationCandidate[]> {
  const result = await tx.query<{candidate: Row}>("select candidate from public.rec_candidates() candidate");
  return result.rows.map(({candidate: r}) => ({
    id: String(r.id), authorId: String(r.user_id), products: r.related_product_ids as string[],
    categories: r.categories as string[], publishedAt: new Date(String(r.published_at)).toISOString(),
    version: Number(r.publication_version), views: Number(r.views), engaged: Number(r.engaged),
    likes: Number(r.likes), saves: Number(r.saves), shares: Number(r.shares),
    seen: r.seen === true, following: r.following === true,
  }));
}

export function createContentRecommendationRepository(database: Database) {
  return {
    async list(viewer: string | null, cursor: unknown, limit: number) {
      const decoded = parseRecommendationCursor(cursor);
      return database.run(async tx => {
        const pref = await bindViewer(tx, viewer);
        let session: string | null = null;
        if (decoded || !viewer) {
          const result = await tx.query<{id: string | null}>("select public.rec_snapshot($1::uuid) id", [decoded?.session ?? null]);
          session = result.rows[0]?.id ?? null;
          if (decoded && !session) throw contentError("推荐已更新，请刷新", 409, "CONTENT_RECOMMENDATION_REFRESH_REQUIRED");
        }
        if (!session) {
          const pool = await candidates(tx);
          const interests = pref.personalized
            ? (await tx.query<{category:string; weight:number}>("select category,weight from public.rec_interests()")).rows
            : [];
          const weights = Object.fromEntries(interests.map(row => [row.category, row.weight]));
          const ranked = rankRecommendations(pool, weights, Date.now(), pref.personalized);
          const result = await tx.query<{id: string | null}>("select public.rec_create($1::jsonb) id",
            [JSON.stringify(ranked.map(({id, version}) => ({id, version})))]);
          session = result.rows[0]?.id ?? null;
          if (!session) throw contentError("刷新过于频繁", 429, "CONTENT_RECOMMENDATION_RATE_LIMITED");
        }
        const result = await tx.query<{work: Row}>("select work from public.rec_page($1::uuid,$2,$3) work",
          [session, decoded?.position ?? 0, limit]);
        const rows = result.rows.map(({work}) => work);
        const page = rows.slice(0, limit);
        return {
          items: (await withOnSaleRelatedProducts(tx, page)).map(row => ({
            ...publicCreation(row), recommendation: { session_id: session, tracking: !!viewer && pref.analytics && pref.personalized },
          })),
          nextCursor: rows.length > limit ? recommendationCursor(session, Number(page.at(-1)!.position)) : null,
        };
      });
    },

    async record(viewer: string, signal: RecommendationSignal) {
      return database.run(async tx => {
        const pref = await bindViewer(tx, viewer);
        if (!pref.analytics || !pref.personalized) return {recorded: false, reason: "consent-disabled"};
        const {rows} = await tx.query<{ok:boolean}>("select public.rec_record($1::uuid,$2::uuid,$3,$4) ok",
          [signal.sessionId, signal.contentId, signal.watchMs, signal.productOpened]);
        if (!rows[0]?.ok) throw contentError("推荐反馈已过期", 409, "CONTENT_RECOMMENDATION_EVENT_EXPIRED");
        return {recorded: true};
      });
    },

    async dismiss(viewer: string, id: string) {
      return database.run(async tx => {
        await bindViewer(tx, viewer);
        const {rows} = await tx.query<{ok:boolean}>("select public.rec_dismiss($1::uuid) ok", [id]);
        if (!rows[0]?.ok) throw contentError("作品已不可用", 404, "PUBLIC_CONTENT_NOT_FOUND");
        return {dismissed: true, content_id: id};
      });
    },
  };
}
