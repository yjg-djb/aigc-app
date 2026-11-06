import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";

/** Executes consumer account deletion after the 7-day cooling-off period, the way common platforms do it:
 * the profile row stays as an anonymous key for records the law requires us to keep (orders, payments,
 * after-sales, settlement, AI billing and review evidence), personal and behavioural data is deleted,
 * works are withdrawn and private results are revoked so their existing cleanup removes the files.
 * No schema change and no guard trigger is touched: every statement is an ordinary UPDATE/DELETE that the
 * existing guards already allow (the same transitions a user can make on their own data).
 */
export const ACCOUNT_DELETION_EXECUTION = Object.freeze({ intervalMs: 5 * 60_000, lock: "account-deletion-executor-v1", anonymousName: "已注销用户" });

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
  { table: "public.content_creation_events", owner: ["user_id"] },
  { table: "public.content_recommendation_sessions", owner: ["viewer_id"] },
  { table: "public.content_recommendation_dismissals", owner: ["user_id"] },
  { table: "public.viewing_history", owner: ["user_id"] },
  { table: "public.creative_user_profiles", owner: ["user_id"] },
]);

export type DeletionBlocker = "non_consumer_account" | "privileged_role" | "store_owner" | "open_order" | "open_after_sale" | "open_refund";
export type DeletionClaim =
  | { kind: "none" }
  | { kind: "busy" }
  | { kind: "blocked"; requestId: string; userId: string; blockers: readonly DeletionBlocker[] }
  | { kind: "execute"; requestId: string; userId: string; identityIssuer: string | null; identitySubject: string | null };

/** This executor has no reviewed deletion path for the display candidate's immutable snapshots.
 * Stop before identity removal or completion until the active erasure implementation covers them. */
async function assertDisplayErasureCoverage(tx: QueryExecutor): Promise<void> {
  const result = await tx.query<{ unsupported: boolean }>(`select (
    to_regclass('public.ai_wearable_items') is not null
    or to_regclass('public.ai_wearable_source_grants') is not null
    or to_regprocedure('public.vehicle_product_source_authorized(uuid,jsonb,text)') is not null
  ) unsupported`);
  if (result.rows[0]?.unsupported !== false) throw Error("ACCOUNT_DELETION_DISPLAY_COVERAGE_REQUIRED");
}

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
    await assertDisplayErasureCoverage(tx);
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
      await tx.query("update account_deletion_requests set status='executing',version=version+1,updated_at=now() where id=$1", [requestId]);
      await tx.query("update profiles set account_status='deletion_executing',updated_at=now() where id=$1", [userId]);
      await event(tx, userId, "deletion.executing", { request_id: requestId });
    }
    return { kind: "execute", requestId, userId, identityIssuer: row.identity_issuer, identitySubject: row.identity_subject } as const;
  });
}

export type ErasureCounts = Readonly<Record<string, number>>;

/** Called only after the login identity is gone. One transaction; repeatable after a failure. */
export async function eraseAccountData(database: Database, requestId: string, userId: string): Promise<ErasureCounts> {
  return database.run(async tx => {
    await tx.query("set local lock_timeout='5s'");
    await tx.query("set local statement_timeout='60s'");
    await assertDisplayErasureCoverage(tx);
    const current = (await tx.query("select 1 from account_deletion_requests r join profiles p on p.id=r.user_id where r.id=$1 and r.user_id=$2::uuid and r.status='executing' and p.account_status='deletion_executing' for update of r,p",
      [requestId, userId])).rows;
    if (current.length !== 1) throw Error("ACCOUNT_DELETION_STATE_CHANGED");
    const counts: Record<string, number> = {};
    // Same transitions a user makes when deleting their own work or saved result; existing cleanup removes the files.
    counts.privateResultsRevoked = (await tx.query("update ai_private_results set state='revoked' where user_id=$1::uuid and state='active'", [userId])).rowCount;
    counts.worksWithdrawn = (await tx.query(`update creation_projects set publication_status='deleted',visibility='private',publication_version=publication_version+1,
      published_at=null,deleted_at=coalesce(deleted_at,now()),updated_at=now() where user_id=$1::uuid and publication_status<>'deleted'`, [userId])).rowCount;
    counts.materialsRevoked = (await tx.query("update creative_materials set state='revoked' where owner_id=$1::uuid and state<>'revoked'", [userId])).rowCount;
    for (const { table, owner } of ACCOUNT_DELETION_TABLES) {
      // Fixed identifiers from the reviewed list above; only the account id is a parameter.
      counts[table] = (await tx.query(`delete from ${table} where ${owner.map(column => `${column}=$1::uuid`).join(" or ")}`, [userId])).rowCount;
    }
    await tx.query(`update profiles set display_name=$2,bio=null,avatar_url=null,email=null,identity_issuer=null,identity_subject=null,
      account_status='deleted',profile_version=profile_version+1,updated_at=now() where id=$1::uuid`, [userId, ACCOUNT_DELETION_EXECUTION.anonymousName]);
    await tx.query("update account_deletion_requests set status='completed',version=version+1,updated_at=now() where id=$1", [requestId]);
    await event(tx, userId, "deletion.completed", { request_id: requestId, counts });
    return Object.freeze(counts);
  });
}

/** A failed attempt moves to the back of the queue so one stuck account cannot starve the others. */
export async function deferAccountDeletion(database: Database, requestId: string): Promise<void> {
  await database.query("update account_deletion_requests set updated_at=now() where id=$1 and status in ('scheduled','executing')", [requestId]);
}
