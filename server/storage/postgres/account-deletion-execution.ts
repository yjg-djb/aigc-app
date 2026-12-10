import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { assertContentReceiptErasureReady } from "./content-mutation-receipt-schema.ts";
import { assertDisplayErasureCoverage, displayTasksPending, eraseDisplayData } from "./account-display-erasure.ts";
import { ACCOUNT_DELETION_EXECUTION, type DeletionBlocker, type DeletionClaim, type ErasureCounts } from "../../context/account-deletion-execution.ts";

export { ACCOUNT_DELETION_EXECUTION, type DeletionBlocker, type DeletionClaim, type ErasureCounts };

/** Executes consumer account deletion after the 7-day cooling-off period, the way common platforms do it:
 * the profile row stays as an anonymous key for records the law requires us to keep (orders, payments,
 * after-sales, settlement, AI billing and review evidence), personal and behavioural data is deleted,
 * works are withdrawn and private results are revoked so their existing cleanup removes the files.
 * The display extension uses reviewed, narrowly scoped database functions; ordinary data keeps the
 * accepted transitions. File absence is recorded separately by the existing durable cleanup workers.
 */
/** Deleted in order. Each is plain personal or behavioural data with an ON DELETE CASCADE/no-guard FK to profiles. */
export const ACCOUNT_DELETION_TABLES: readonly { readonly table: string; readonly owner: readonly string[] }[] = Object.freeze([
  { table: "public.addresses", owner: ["user_id"] },
  { table: "public.account_preferences", owner: ["user_id"] },
  { table: "public.notification_preferences", owner: ["user_id"] },
  { table: "public.notifications", owner: ["user_id"] },
  { table: "public.account_data_export_jobs", owner: ["user_id"] },
  { table: "public.account_action_idempotency", owner: ["user_id"] },
  { table: "public.cart_items", owner: ["user_id"] },
  { table: "public.commerce_cart_states", owner: ["user_id"] },
  { table: "public.product_favorites", owner: ["user_id"] },
  { table: "public.content_follows", owner: ["follower_id", "creator_id"] },
  { table: "public.content_reactions", owner: ["user_id"] },
  { table: "public.content_comments", owner: ["user_id"] },
  { table: "public.content_share_events", owner: ["user_id"] },
  { table: "public.content_interaction_events", owner: ["user_id", "target_user_id"] },
  { table: "public.content_recommendation_sessions", owner: ["viewer_id"] },
  { table: "public.content_recommendation_dismissals", owner: ["user_id"] },
  { table: "public.viewing_history", owner: ["user_id"] },
  { table: "public.creative_user_profiles", owner: ["user_id"] },
]);

/** Anything that must be finished or handed over first. Checked when the request is made and again when it is due. */
export async function accountDeletionBlockers(tx: QueryExecutor, userId: string): Promise<DeletionBlocker[]> {
  // The live schema (head 0138, enforced at startup) has both objects; the base-schema account suite has neither.
  const present = (await tx.query<{ admins: boolean; domain: boolean }>(`select to_regclass('public.platform_admin_role_assignments') is not null admins,
    exists(select 1 from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='account_domain') domain`)).rows[0];
  const row = (await tx.query<Record<DeletionBlocker, boolean>>(`select
    ${present?.domain ? "exists(select 1 from profiles where id=$1::uuid and account_domain<>'consumer')" : "false"} non_consumer_account,
    (exists(select 1 from account_roles where user_id=$1::uuid and active and role='admin')
      ${present?.admins ? "or exists(select 1 from platform_admin_role_assignments where user_id=$1::uuid)" : ""}) privileged_role,
    exists(select 1 from stores where owner_id=$1::uuid and status in ('active','approved')) store_owner,
    exists(select 1 from orders where user_id=$1::uuid and (status in ('pending_payment','paid','processing','shipped') or payment_status='refunding')) open_order,
    exists(select 1 from after_sale_requests where user_id=$1::uuid and status not in ('refund_confirmed','resolved','rejected','withdrawn')) open_after_sale,
    exists(select 1 from payment_refunds f join orders o on o.id=f.order_id where o.user_id=$1::uuid and f.status in ('pending','processing')) open_refund`,
    [userId])).rows[0];
  if (!row) throw Error("ACCOUNT_DELETION_BLOCKERS_UNAVAILABLE");
  return (Object.keys(row) as DeletionBlocker[]).filter(key => row[key] === true);
}

function subjectHash(userId: string) { return createHash("sha256").update(userId).digest("hex"); }
async function event(tx: QueryExecutor, userId: string, type: string, summary: unknown) {
  await tx.query("insert into account_security_events(user_id,subject_hash,event_type,summary) values($1,$2,$3,$4::jsonb)",
    [userId, subjectHash(userId), type, JSON.stringify(summary)]);
}

const BLOCKER_TEXT: Record<DeletionBlocker, string> = {
  non_consumer_account: "商家或平台管理账号需联系平台处理", privileged_role: "账号仍有管理权限", store_owner: "账号名下仍有店铺",
  open_order: "仍有未完成的订单", open_after_sale: "仍有处理中的售后", open_refund: "仍有处理中的退款",
};

/** One due request per call, under a transaction-scoped advisory lock (one executor across API processes). */
export async function claimDueAccountDeletion(database: Database): Promise<DeletionClaim> {
  return database.run(async tx => {
    await tx.query("set local lock_timeout='3s'");
    await tx.query("set local statement_timeout='30s'");
    const displayCovered = await assertDisplayErasureCoverage(tx);
    const lock = await tx.query<{ acquired: boolean }>("select pg_try_advisory_xact_lock(hashtextextended($1,0)) acquired", [ACCOUNT_DELETION_EXECUTION.lock]);
    if (!lock.rows[0]?.acquired) return { kind: "busy" } as const;
    const row = (await tx.query<{ id: string; user_id: string; status: string; identity_issuer: string | null; identity_subject: string | null }>(`
      select r.id,r.user_id,r.status,p.identity_issuer,p.identity_subject from account_deletion_requests r join profiles p on p.id=r.user_id
      where (r.status='scheduled' and r.scheduled_for<=now() and p.account_status='deletion_scheduled')
         or (r.status='executing' and p.account_status='deletion_executing')
      order by r.updated_at,r.id limit 1 for update of r,p skip locked`)).rows[0];
    if (!row) return { kind: "none" } as const;
    const requestId = String(row.id), userId = String(row.user_id);
    if (row.status === "scheduled") {
      const blockers = await accountDeletionBlockers(tx, userId);
      if (blockers.length) {
        // Same end state as a user cancellation; the account stays usable and the user is told why.
        await tx.query("update account_deletion_requests set status='cancelled',version=version+1,cancelled_at=now(),updated_at=now() where id=$1", [requestId]);
        await tx.query("update profiles set account_status='active',updated_at=now() where id=$1 and account_status='deletion_scheduled'", [userId]);
        await event(tx, userId, "deletion.blocked", { request_id: requestId, blockers });
        await tx.query("insert into notifications(user_id,type,title,body,data,source_event_key) values($1,'account_deletion','账号注销未完成',$2,$3::jsonb,$4) on conflict do nothing",
          [userId, `${blockers.map(b => BLOCKER_TEXT[b]).join("、")}，注销申请已自动撤销。处理完成后可以重新申请。`, JSON.stringify({ request_id: requestId }), `account-deletion-blocked:${requestId}`]);
        return { kind: "blocked", requestId, userId, blockers } as const;
      }
    }
    if (displayCovered && await displayTasksPending(tx, userId)) {
      await tx.query("update account_deletion_requests set updated_at=clock_timestamp() where id=$1", [requestId]);
      return { kind: "deferred", requestId, reason: "display_tasks_pending" } as const;
    }
    await assertContentReceiptErasureReady(tx);
    if (row.status === "scheduled") {
      await tx.query("update account_deletion_requests set status='executing',version=version+1,updated_at=now() where id=$1", [requestId]);
      await tx.query("update profiles set account_status='deletion_executing',updated_at=now() where id=$1", [userId]);
      await event(tx, userId, "deletion.executing", { request_id: requestId });
    }
    return { kind: "execute", requestId, userId, identityIssuer: row.identity_issuer, identitySubject: row.identity_subject } as const;
  });
}

/** Called only after the login identity is gone. One transaction; repeatable after a failure. */
export async function eraseAccountData(database: Database, requestId: string, userId: string): Promise<ErasureCounts> {
  return database.run(async tx => {
    await tx.query("set local lock_timeout='5s'");
    await tx.query("set local statement_timeout='60s'");
    const displayCovered = await assertDisplayErasureCoverage(tx);
    const current = (await tx.query("select 1 from account_deletion_requests r join profiles p on p.id=r.user_id where r.id=$1 and r.user_id=$2::uuid and r.status='executing' and p.account_status='deletion_executing' for update of r,p",
      [requestId, userId])).rows;
    if (current.length !== 1) throw Error("ACCOUNT_DELETION_STATE_CHANGED");
    await assertContentReceiptErasureReady(tx);
    const counts: Record<string, number> = displayCovered ? await eraseDisplayData(tx, requestId, userId) : {};
    // Same transitions a user makes when deleting their own work or saved result; existing cleanup removes the files.
    counts.privateResultsRevoked = (await tx.query("update ai_private_results set state='revoked' where user_id=$1::uuid and state='active'", [userId])).rowCount;
    counts.worksWithdrawn = (await tx.query(`update creation_projects set publication_status='deleted',visibility='private',publication_version=publication_version+1,
      published_at=null,deleted_at=coalesce(deleted_at,now()),updated_at=now() where user_id=$1::uuid and publication_status<>'deleted'`, [userId])).rowCount;
    // Keep project IDs for moderation/appeals. Remove authored content even from previously withdrawn work.
    counts.workContentCleared = (await tx.query(`update public.creation_projects set title=null,public_title='',public_body='',payload='{}'::jsonb,
      cover_asset_ref=null,video_asset_ref=null where user_id=$1::uuid and (title is not null or public_title<>'' or
      public_body<>'' or payload<>'{}'::jsonb or cover_asset_ref is not null or video_asset_ref is not null)`, [userId])).rowCount;
    // These rows link a project to a media URL. The object cleanup worker uses the separate
    // material owner and object key, so an identical URL on another project remains untouched.
    counts.workAssetLinksCleared = (await tx.query(`delete from public.creation_assets a using public.creation_projects c
      where a.project_id=c.id and c.user_id=$1::uuid`, [userId])).rowCount;
    counts.materialsRevoked = (await tx.query("update creative_materials set state='revoked' where owner_id=$1::uuid and state<>'revoked'", [userId])).rowCount;
    for (const { table, owner } of ACCOUNT_DELETION_TABLES) {
      // Fixed identifiers from the reviewed list above; only the account id is a parameter.
      counts[table] = (await tx.query(`delete from ${table} where ${owner.map(column => `${column}=$1::uuid`).join(" or ")}`, [userId])).rowCount;
    }
    const reviewsLinked = (await tx.query<{ present: boolean }>(
      "select to_regclass('public.order_item_reviews') is not null present",
    )).rows[0]?.present === true;
    if (reviewsLinked) {
      // Anonymize public product review author snapshots strictly via review_id + order ownership,
      // preserving already-anonymous buyer reviews, body/rating, and internal order_item_reviews linkage.
      counts.productReviewsAnonymized = (await tx.query(
        `update public.product_reviews pr
         set reviewer_name = $2
         from public.order_item_reviews oir
         join public.orders o on o.id = oir.order_id
         where pr.id = oir.review_id
           and (oir.user_id = $1::uuid or o.user_id = $1::uuid)
           and pr.reviewer_name <> $2
           and pr.reviewer_name <> '匿名买家'`,
        [userId, ACCOUNT_DELETION_EXECUTION.anonymousName],
      )).rowCount;
    }
    const blocksLinked = (await tx.query<{ blocked: boolean; hidden: boolean }>(
      "select to_regclass('public.content_blocked_authors') is not null blocked, to_regclass('public.content_hidden_creations') is not null hidden",
    )).rows[0];
    if (blocksLinked?.blocked) {
      counts["public.content_blocked_authors"] = (await tx.query(
        "delete from public.content_blocked_authors where user_id=$1::uuid or author_id=$1::uuid",
        [userId],
      )).rowCount;
    }
    if (blocksLinked?.hidden) {
      counts["public.content_hidden_creations"] = (await tx.query(
        "delete from public.content_hidden_creations where user_id=$1::uuid",
        [userId],
      )).rowCount;
    }
    const overlayTables = (await tx.query<{
      staged_evidence: boolean;
      identity_verifications: boolean;
      trust_files: boolean;
      creator_certs: boolean;
      risk_controls: boolean;
      link_auths: boolean;
    }>(`
      select
        to_regclass('public.after_sale_staged_evidence') is not null staged_evidence,
        to_regclass('public.user_identity_verifications') is not null identity_verifications,
        to_regclass('public.trust_private_files') is not null trust_files,
        to_regclass('public.creator_certifications') is not null creator_certs,
        to_regclass('public.user_risk_controls') is not null risk_controls,
        to_regclass('public.store_product_link_authorizations') is not null link_auths
    `)).rows[0];
    if (overlayTables?.staged_evidence) {
      counts["public.after_sale_staged_evidence"] = (await tx.query(
        "delete from public.after_sale_staged_evidence where owner_id=$1::uuid",
        [userId],
      )).rowCount;
    }
    if (overlayTables?.identity_verifications) {
      // Remove personal verification records (redacted compliance summaries remain in platform_admin_audit_events).
      counts["public.user_identity_verifications"] = (await tx.query(
        "delete from public.user_identity_verifications where user_id=$1::uuid",
        [userId],
      )).rowCount;
    }
    if (overlayTables?.trust_files) {
      // Immediately erase raw personal ID document images upon account deletion.
      counts["public.trust_private_files"] = (await tx.query(
        "delete from public.trust_private_files where owner_id=$1::uuid and purpose in ('id_front','id_back')",
        [userId],
      )).rowCount;
    }
    if (overlayTables?.creator_certs) {
      counts["public.creator_certifications"] = (await tx.query(
        "delete from public.creator_certifications where user_id=$1::uuid",
        [userId],
      )).rowCount;
    }
    if (overlayTables?.risk_controls) {
      counts["public.user_risk_controls"] = (await tx.query(
        "delete from public.user_risk_controls where user_id=$1::uuid",
        [userId],
      )).rowCount;
    }
    if (overlayTables?.link_auths) {
      counts["public.store_product_link_authorizations"] = (await tx.query(
        "delete from public.store_product_link_authorizations where creator_user_id=$1::uuid",
        [userId],
      )).rowCount;
    }
    await tx.query(`update profiles set display_name=$2,bio=null,avatar_url=null,email=null,identity_issuer=null,identity_subject=null,
      account_status='deleted',profile_version=profile_version+1,updated_at=now() where id=$1::uuid`, [userId, ACCOUNT_DELETION_EXECUTION.anonymousName]);
    await tx.query("update account_deletion_requests set status='completed',version=version+1,updated_at=now() where id=$1", [requestId]);
    // Only FK cascades from the original consumer events can erase content receipts. The guard
    // also requires this request and the final states above; all changes roll back together.
    await tx.query("select set_config('app.content_erasure_request',$1,true)", [requestId]);
    counts["public.content_creation_events"] = (await tx.query("delete from public.content_creation_events where user_id=$1::uuid", [userId])).rowCount;
    counts.consumerPublicationEventsCleared = (await tx.query(`delete from public.content_publication_events e
      using public.creation_projects c where e.creation_id=c.id and c.user_id=$1::uuid
      and e.actor_id=$1::uuid and e.actor_role='consumer' and e.action in ('draft_update','publish','delete')`, [userId])).rowCount;
    await event(tx, userId, "deletion.completed", { request_id: requestId, counts });
    return Object.freeze(counts);
  });
}

/** A failed attempt moves to the back of the queue so one stuck account cannot starve the others. */
export async function deferAccountDeletion(database: Database, requestId: string): Promise<void> {
  await database.query("update account_deletion_requests set updated_at=now() where id=$1 and status in ('scheduled','executing')", [requestId]);
}
