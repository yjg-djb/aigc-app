import { synchronizeWebConsumer } from "./web-consumer-identity.ts";
import { publicWorkTitle } from "../../context/content-community.ts";
import { ensureAiCreditAccount } from "./ai-credit-account.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import type { IdentityPrincipal } from "../../context/account.ts";
import { lockIdentityProfile } from "./identity-profile-sync.ts";
import { synchronizeIdentityRole } from "./identity-role-sync.ts";
import type { ViewingHistoryCursor, ViewingHistoryItem, ViewingHistoryRepository, ViewingResourceType } from "../../context/viewing-history.ts";
import { productHasSellableVariantPredicate, productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";
import { VIEWING_HISTORY_MAX_ROWS, VIEWING_HISTORY_RETENTION_DAYS } from "./viewing-history-schema.ts";

/** Same public visibility as the market and the store page. */
const visibleProducts = `
  select product.id,product.name,product.cover_url,product.base_price,product.currency from products product join stores store on store.id=product.store_id
  where product.status='active' and product.brand_rights_current and product.ip_rights_current
    and store.status='active' and store.qualification_expires_at>statement_timestamp()
    ${productPolicyAuthorityPredicate}
    ${productHasSellableVariantPredicate}`;
/** Same public visibility as the content feed. */
const visibleContent = `
  select creation.id,creation.public_title title,creation.public_body,creation.cover_asset_ref,
    coalesce(nullif(author.display_name,''),'IDO 创作者') author_name
  from creation_projects creation left join profiles author on author.id=creation.user_id
  where creation.publication_status='published' and creation.moderation_status='active'
    and creation.visibility='public' and creation.published_at is not null`;

/** The same request-time profile sync as the other account repositories. */
async function ensureActor(tx: QueryExecutor, principal: IdentityPrincipal): Promise<void> {
  if (await synchronizeWebConsumer(tx, principal)) return;
  await lockIdentityProfile(tx, principal);
  await tx.query(`insert into profiles(id,identity_issuer,identity_subject,email,display_name,avatar_url) values($1::uuid,$2,$3,$4,$5,$6)
    on conflict(id) do update set identity_issuer=excluded.identity_issuer,identity_subject=excluded.identity_subject,email=excluded.email,updated_at=now()`,
  [principal.accountId, principal.issuer, principal.subject, principal.email, principal.displayName, principal.avatarUrl]);
  await synchronizeIdentityRole(tx, principal.accountId, principal.role);
  await ensureAiCreditAccount(tx,principal.accountId);
}

// The governed product-ID view is shared with draft linking. Public content is resolved through
// the feed's viewer-aware read to preserve moderation, blocks and hidden-work preferences.
const restrictedProducts = `select p.id,p.name,p.cover_url,p.base_price,p.currency
  from ido_consumer_writes.linkable_product_ids eligible join public.products p on p.id=eligible.id`;
function contentById(idSql: string, restricted: boolean): string {
  return restricted
    ? `select c.id,c.public_title title,c.public_body,c.cover_asset_ref,
         coalesce(nullif(c.author_name,''),'IDO 创作者') author_name
         from public.read_visible_creations(${idSql},null,null,false,1) c where c.published_at is not null`
    : `select c.* from (${visibleContent}) c where c.id=${idSql}`;
}

type Row = { type: ViewingResourceType; id: string; title: string; public_body: string | null; image_url: string | null; viewed_at: string;
  price: string | number | null; currency: string | null; author_name: string | null };

export function createPostgresViewingHistoryRepository(database: Database): ViewingHistoryRepository {
  const restricted = process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1";
  const products = restricted ? restrictedProducts : visibleProducts;
  function withUser<T>(userId: string, write: boolean, action: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    return database.run(async tx => {
      await tx.query("select set_config('app.account_id',$1,true)", [userId]);
      // Serialize cap enforcement and clear against concurrent actions for the same viewer.
      if (write) await tx.query("select pg_advisory_xact_lock(hashtextextended('viewing-history:'||$1::text,0))", [userId]);
      return action(tx);
    });
  }
  return {
    ensurePrincipal(principal) { return database.run(tx => ensureActor(tx, principal)); },

    async record(userId, type, resourceId) {
      return withUser(userId, true, async tx => {
        const visible = (await tx.query<{ id: string }>(
          type === "product" ? `select visible.id from (${products}) visible where visible.id=$1::uuid`
            : `select visible.id from (${contentById("$1::uuid", restricted)}) visible`, [resourceId])).rows[0];
        if (!visible) return false;
        await tx.query(`insert into viewing_history(user_id,resource_type,resource_id,viewed_at)
          values($1::uuid,$2,$3::uuid,statement_timestamp())
          on conflict(user_id,resource_type,resource_id) do update set viewed_at=excluded.viewed_at`, [userId, type, resourceId]);
        await tx.query(`delete from viewing_history where user_id=$1::uuid and (viewed_at < statement_timestamp()-make_interval(days=>$2)
          or (resource_type,resource_id) in (select resource_type,resource_id from viewing_history where user_id=$1::uuid
            order by viewed_at desc,resource_type desc,resource_id desc offset $3))`, [userId, VIEWING_HISTORY_RETENTION_DAYS, VIEWING_HISTORY_MAX_ROWS]);
        return true;
      });
    },

    async list(userId, type, cursor: ViewingHistoryCursor | null, limit) {
      const parameters: unknown[] = [userId, VIEWING_HISTORY_RETENTION_DAYS, type];
      let cursorSql = "";
      if (cursor) {
        parameters.push(cursor.at, cursor.type, cursor.id);
        cursorSql = "and (history.viewed_at,history.resource_type,history.resource_id) < ($4::timestamptz,$5,$6::uuid)";
      }
      parameters.push(limit + 1);
      const rows = (await withUser(userId, false, tx => tx.query<Row>(`
        select history.resource_type type,history.resource_id::text id,coalesce(product.name,content.title) title,
          content.public_body,coalesce(product.cover_url,content.cover_asset_ref) image_url,
          product.base_price price,product.currency currency,content.author_name author_name,
          to_char(history.viewed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') viewed_at
        from viewing_history history
        left join (${products}) product on history.resource_type='product' and product.id=history.resource_id
        left join lateral (${contentById("history.resource_id", restricted)}) content on history.resource_type='content'
        where history.user_id=$1::uuid and history.viewed_at >= statement_timestamp()-make_interval(days=>$2)
          and ($3::text is null or history.resource_type=$3) and (product.id is not null or content.id is not null) ${cursorSql}
        order by history.viewed_at desc,history.resource_type desc,history.resource_id desc limit $${parameters.length}`, parameters))).rows;
      const page = rows.slice(0, limit), last = page.at(-1);
      return { items: page.map(({public_body,...row}): ViewingHistoryItem => ({ ...row,
          title: row.type === "content" ? publicWorkTitle(row.title, public_body) : row.title,
          price: row.price === null ? null : Number(row.price) })),
        next: rows.length > limit && last ? { at: last.viewed_at, type: last.type, id: last.id } : null };
    },

    async clear(userId) {
      return (await withUser(userId, true, tx => tx.query("delete from viewing_history where user_id=$1::uuid", [userId]))).rowCount;
    },

    async remove(userId, type, resourceId) {
      return (await withUser(userId, true, tx => tx.query("delete from viewing_history where user_id=$1::uuid and resource_type=$2 and resource_id=$3::uuid",
        [userId, type, resourceId]))).rowCount > 0;
    },
  };
}
