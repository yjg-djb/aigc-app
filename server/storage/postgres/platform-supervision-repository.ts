import { experiencePolicyActive, readExperienceAvailability } from "./ai-experience-runtime.ts";
import { experienceRuntimeInstalled } from "./ai-experience-runtime-schema.ts";
import { ensureAiCreditAccount } from "./ai-credit-account.ts";
import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { governanceError } from "../../context/platform-governance.ts";
import type { PlatformSupervisionRepository, SupervisionMutation } from "../../context/platform-supervision.ts";
type Row = Record<string, unknown>;
const numeric = (value: unknown) => Number(value || 0);
const iso = (value: unknown) => value ? new Date(String(value)).toISOString() : null;
// ai_month: AI generations this Asia/Shanghai calendar month; order_count: every order the user placed. List rows only.
function userView(row: Row) { return { id: String(row.id), display_name: String(row.display_name || ""), account_status: String(row.account_status), created_at: iso(row.created_at), management_version: numeric(row.management_version), ...(row.ai_month === undefined ? {} : { ai_month: numeric(row.ai_month), order_count: numeric(row.order_count) }) }; }
function quotaView(row: Row) { return { available_credits: numeric(row.available_credits), reserved_credits: numeric(row.reserved_credits), lifetime_charged_credits: numeric(row.lifetime_charged_credits), daily_limit: numeric(row.daily_limit), active_limit: numeric(row.active_limit), quota_version: numeric(row.quota_version), cycle_ends_at: iso(row.cycle_ends_at), daily_used: numeric(row.daily_used), active_count: numeric(row.active_count), plan_key: String(row.plan_key || "") }; }
async function detail(tx: QueryExecutor, id: string) {
  await ensureAiCreditAccount(tx, id);
  const user = (await tx.query<Row>("select id,display_name,account_status,created_at,management_version from profiles where id=$1 and coalesce(to_jsonb(profiles)->>'account_domain','consumer')='consumer'", [id])).rows[0];
  if (!user) throw governanceError("用户不存在", 404);
  const credit = (await tx.query<Row>(`select c.*,(select count(*) from ai_generation_jobs j where j.user_id=c.user_id and j.created_at>=date_trunc('day',now())) daily_used,(select count(*) from ai_generation_jobs j where j.user_id=c.user_id and j.status in('queued','processing','cancel_requested')) active_count from ai_credit_accounts c where user_id=$1`, [id])).rows[0];
  const roles = (await tx.query<Row>("select role,status,expires_at from platform_admin_role_assignments where user_id=$1 order by role", [id])).rows;
  const deletion = (await tx.query<Row>("select id,status,scheduled_for from account_deletion_requests where user_id=$1 order by requested_at desc limit 1", [id])).rows[0] || null;
  const experience = credit && !["deletion_executing", "deleted"].includes(String(user.account_status)) ? await readExperienceAvailability(tx, id, "product") : null;
  return { user: userView(user), quota: credit ? quotaView(credit) : null, ...(experience ? { experience } : {}), platform_roles: roles, deletion, checked_at: new Date().toISOString() };
}
export function createPostgresPlatformSupervisionRepository(database: Database, restricted = false): PlatformSupervisionRepository {
  const publicationsTable = restricted ? "ido_management_ops.publication_review_items" : "creation_projects";
  return {
    async contentSettings() { const settings = (await database.query("select require_publication_review,version,updated_at from platform_content_settings where singleton=true")).rows[0]; if(!settings) throw governanceError("平台发布审核配置缺失",503); return settings; },
    updateContentSettings(actor, requireReview, version, reason, key) { return database.run(async tx => {
      const fingerprint=createHash("sha256").update(JSON.stringify({requireReview,version,reason})).digest("hex"),eventKey=`content-settings:${actor}:${key}`;
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[eventKey]);
      const prior=(await tx.query<Row>("select metadata from platform_admin_audit_events where source_event_key=$1",[eventKey])).rows[0];
      if(prior){const metadata=prior.metadata as Row;if(metadata.fingerprint!==fingerprint)throw governanceError("审核配置幂等冲突",409);return metadata.snapshot;}
      const before=(await tx.query<Row>("select * from platform_content_settings where singleton=true for update")).rows[0];
      if(!before||numeric(before.version)!==version)throw governanceError("审核配置已变化，请刷新",409,"SUPERVISION_VERSION_CONFLICT");
      const snapshot=(await tx.query("update platform_content_settings set require_publication_review=$1,version=version+1,updated_at=now() where singleton=true returning require_publication_review,version,updated_at",[requireReview])).rows[0];
      await tx.query("insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata) values($1,'platform.content.configure','content.review_policy','content_settings','global',$2,$3,$4::jsonb,$5::jsonb,$6::jsonb)",[actor,eventKey,reason,JSON.stringify(before),JSON.stringify(snapshot),JSON.stringify({fingerprint,snapshot})]);return snapshot;
    }); },
    async assertAccess(id) {
      let allowed: boolean;
      if (process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1") {
        allowed = await database.run(async tx => {
          await tx.query("select set_config('app.account_id',$1,true)", [id]);
          const result = await tx.query<{ allowed: boolean }>("select ido_consumer_identity.login_allowed() allowed");
          return result.rows[0]?.allowed === true;
        });
      } else {
        const row = (await database.query<{account_status:string;account_domain:string}>(
          "select account_status,coalesce(to_jsonb(profiles)->>'account_domain','consumer') account_domain from profiles where id=$1", [id],
        )).rows[0];
        allowed = !row || (row.account_domain === "consumer" && !["suspended","deletion_executing","deleted"].includes(row.account_status));
      }
      if (!allowed) throw governanceError("用户账号已停用、注销或不属于用户账号体系",403,"ACCOUNT_ACCESS_DISABLED");
    },
    async users(query) { const result = await database.query<Row>(`select id,display_name,account_status,created_at,management_version,(select count(*) from ai_generation_jobs g where g.user_id=profiles.id and g.created_at>=(date_trunc('month',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai')) ai_month,(select count(*) from orders o where o.user_id=profiles.id) order_count from profiles where coalesce(to_jsonb(profiles)->>'account_domain','consumer')='consumer' and ($1='' or id::text=$1 or display_name ilike '%'||replace(replace(replace($1,'\\','\\\\'),'%','\\%'),'_','\\_')||'%' or (replace($1,'-','') ~* '^[0-9a-f]{6,32}$' and strpos(replace(id::text,'-',''),lower(replace($1,'-','')))=1)) and ($2::uuid is null or id<$2::uuid) order by id desc limit $3`, [query.query, query.cursor, query.limit + 1]); const items = result.rows.slice(0, query.limit).map(userView); return { items, has_more: result.rows.length > query.limit, next_cursor: result.rows.length > query.limit ? items.at(-1)?.id : null }; },
    user(id) { return database.run(tx => detail(tx, id)); },
    async publications(query) {
      if (query.status === "appeals") {
        const result = await database.query<Row>(
          `select c.id,c.user_id,
             ${restricted ? "c.author_name" : "coalesce(to_jsonb(c)->>'author_name',(select display_name from profiles p where p.id=c.user_id))"} author_name,
             c.public_title,c.public_body,c.cover_asset_ref,c.video_asset_ref,
             c.publication_status,c.moderation_status,c.publication_version,c.publication_policy_decision,
             to_jsonb(c)->>'publication_review_note' publication_review_note,
             to_jsonb(c)->>'content_kind' content_kind,
             coalesce(to_jsonb(c)->'related_product_ids','[]'::jsonb) related_product_ids,
             to_jsonb(c)->>'publication_reviewed_at' publication_reviewed_at,
             c.updated_at,
             a.id appeal_id,a.reason appeal_reason,to_jsonb(a)->>'created_at' appeal_created_at
           from content_publication_appeals a join ${publicationsTable} c on c.id=a.creation_id
           where a.status='pending'
             and ($1='' or strpos(lower(coalesce(c.public_title,'')),lower($1))>0 or strpos(lower(coalesce(a.reason,'')),lower($1))>0)
             and ($2::uuid is null or a.id<$2::uuid)
           order by a.id desc limit $3`,
          [query.query, query.cursor, query.limit + 1],
        );
        const items = result.rows.slice(0, query.limit);
        return { items, has_more: result.rows.length > query.limit, next_cursor: result.rows.length > query.limit ? items.at(-1)?.appeal_id : null };
      }
      const result = await database.query<Row>(
        `select id,user_id,
           ${restricted ? "creation_projects.author_name" : "coalesce(to_jsonb(creation_projects)->>'author_name',(select display_name from profiles p where p.id=creation_projects.user_id))"} author_name,
           public_title,public_body,cover_asset_ref,video_asset_ref,
           publication_status,moderation_status,publication_version,publication_policy_decision,
           to_jsonb(creation_projects)->>'publication_review_note' publication_review_note,
           to_jsonb(creation_projects)->>'content_kind' content_kind,
           coalesce(to_jsonb(creation_projects)->'related_product_ids','[]'::jsonb) related_product_ids,
           to_jsonb(creation_projects)->>'publication_reviewed_at' publication_reviewed_at,
           updated_at
         from ${publicationsTable} creation_projects
         where publication_status<>'draft'
           and ($1='all' or ($1='withdrawn' and publication_status in ('withdrawn','deleted')) or publication_status=$1)
           and ($2='' or strpos(lower(coalesce(public_title,'')),lower($2))>0 or strpos(lower(coalesce(public_body,'')),lower($2))>0)
           and ($3::uuid is null or id<$3::uuid)
         order by id desc limit $4`,
        [query.status, query.query, query.cursor, query.limit + 1],
      );
      const items = result.rows.slice(0, query.limit);
      return { items, has_more: result.rows.length > query.limit, next_cursor: result.rows.length > query.limit ? items.at(-1)?.id : null };
    },
    mutate(actor, target, input: SupervisionMutation) { return database.run(async tx => {
      const fingerprint = createHash("sha256").update(JSON.stringify({ target, input })).digest("hex"), eventKey = `platform-user:${actor}:${input.key}`;
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [eventKey]);
      const prior = (await tx.query<Row>("select metadata from platform_admin_audit_events where source_event_key=$1", [eventKey])).rows[0];
      if (prior) { const metadata = prior.metadata as Row; if (metadata.fingerprint !== fingerprint) throw governanceError("幂等键已用于其他操作", 409, "SUPERVISION_IDEMPOTENCY_CONFLICT"); return { replayed: true, snapshot: metadata.snapshot }; }
      await ensureAiCreditAccount(tx, target);
      // Match AI admission's credit-before-profile lock order; profile key remains stable.
      const credit = (await tx.query<Row>("select * from ai_credit_accounts where user_id=$1 for update", [target])).rows[0];
      const user = (await tx.query<Row>("select * from profiles where id=$1 and coalesce(to_jsonb(profiles)->>'account_domain','consumer')='consumer' for no key update", [target])).rows[0];
      if (!user) throw governanceError("用户不存在", 404);
      let before: unknown;
      if (input.action === "quota") {
        if (user.account_status !== "active") throw governanceError("只能调整正常账号的 AI 额度", 409);
        if (!credit) throw governanceError("AI 额度资料暂不可用，请刷新后重试", 503, "AI_CREDIT_ACCOUNT_UNAVAILABLE");
        if (numeric(credit.quota_version) !== input.version) throw governanceError("额度规则已变化，请刷新", 409, "SUPERVISION_VERSION_CONFLICT");
        if (numeric(credit.available_credits) + input.creditDelta < 0 || numeric(credit.available_credits) + input.creditDelta > 1_000_000) throw governanceError("可用积分调整结果超出范围，不能扣减已预留积分", 409);
        if (input.dailyLimit !== numeric(credit.daily_limit) && await experienceRuntimeInstalled(tx)) {
          // Policy publication owns this row too. A stale legacy form cannot silently
          // save a daily limit which no longer controls free generation admissions.
          await tx.query("select singleton from ai_experience_policy.state where singleton=true for share");
          if (await experiencePolicyActive(tx)) throw governanceError("当前已启用创作与展示共用的每日免费次数，旧每日上限不再生效。请刷新后到“创作与展示规则”调整。", 409, "SUPERVISION_LEGACY_DAILY_LIMIT_INACTIVE");
        }
        before = quotaView(credit);
        await tx.query("update ai_credit_accounts set daily_limit=$2,active_limit=$3,available_credits=available_credits+$4,cycle_ends_at=$5,quota_version=quota_version+1,updated_at=now() where user_id=$1", [target, input.dailyLimit, input.activeLimit, input.creditDelta, input.expiresAt]);
      } else {
        if (numeric(user.management_version) !== input.version) throw governanceError("账号状态已变化，请刷新", 409, "SUPERVISION_VERSION_CONFLICT");
        if (user.account_status !== (input.action === "suspend" ? "active" : "suspended")) throw governanceError("当前账号状态不能执行此操作，注销流程不能由此恢复", 409);
        const privileged = await tx.query("select 1 from platform_admin_role_assignments where user_id=$1 and status='active' and (expires_at is null or expires_at>now()) union all select 1 from account_roles where user_id=$1 and role='admin' and active", [target]);
        if (privileged.rows.length) throw governanceError("管理账号须先通过角色治理处理，不能在普通用户管理中停用", 409, "PRIVILEGED_ACCOUNT_PROTECTED");
        before = userView(user);
        await tx.query("update profiles set account_status=$2,management_version=management_version+1,updated_at=now() where id=$1", [target, input.action === "suspend" ? "suspended" : "active"]);
      }
      const snapshot = await detail(tx, target);
      await tx.query(`insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata) values($1,$2,$3,'user_account',$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb)`, [actor, input.action === "quota" ? "platform.ai.manage" : "platform.users.manage", `user.${input.action}`, target, eventKey, input.reason, JSON.stringify(before), JSON.stringify(input.action === "quota" ? snapshot.quota : snapshot.user), JSON.stringify({ fingerprint, snapshot })]);
      return { replayed: false, snapshot };
    }); },
  };
}
