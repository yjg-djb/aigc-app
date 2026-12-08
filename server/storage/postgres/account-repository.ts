import { restrictedDeletionAdmission } from "./web-deletion-admission.ts";
import { restrictedConsumerWrites } from "./web-consumer-write-paths.ts";
import { synchronizeWebConsumer } from "./web-consumer-identity.ts";
import { ensureAiCreditAccount } from "./ai-credit-account.ts";
import { lockIdentityProfile } from "./identity-profile-sync.ts";
import { createHash } from "node:crypto";

import type { Database, QueryExecutor } from "../../core/database.ts";
import { synchronizeIdentityRole } from "./identity-role-sync.ts";
import { accountDeletionBlockers } from "./account-deletion-execution.ts";
import {
  accountError,
  assertAccountDeletionCancellable,
  assertAccountDeletionRequestable,
  assertAccountEditableStatus,
  type AccountDataExport,
  type AccountDeletionRequest,
  type AccountPreferences,
  type AccountProfile,
  type AccountRepository,
} from "../../context/account.ts";

interface ProfileRow {
  readonly display_name: string;
  readonly bio: string | null;
  readonly avatar_url: string | null;
  readonly profile_version: string | number;
  readonly account_status: AccountProfile["account_status"];
  readonly updated_at: Date | string;
}

interface PreferenceRow extends Omit<AccountPreferences,"version" | "updated_at"> {
  readonly version: string | number;
  readonly updated_at: Date | string;
}

interface ExportRow {
  readonly id: string;
  readonly status: AccountDataExport["status"];
  readonly requested_at: Date | string;
  readonly completed_at: Date | string | null;
  readonly expires_at: Date | string | null;
  readonly size_bytes: string | number | null;
  readonly error_code: string | null;
}

interface DeletionRow {
  readonly id: string;
  readonly status: AccountDeletionRequest["status"];
  readonly version: string | number;
  readonly requested_at: Date | string;
  readonly scheduled_for: Date | string;
  readonly cancelled_at: Date | string | null;
}

interface IdempotencyRow {
  readonly request_fingerprint: string;
  readonly response_payload: unknown;
}

function iso(value: Date | string | null): string | null {
  return value ? new Date(value).toISOString() : null;
}

function mapProfile(row: ProfileRow): AccountProfile {
  return {
    display_name:row.display_name,
    bio:row.bio,
    avatar_url:row.avatar_url,
    version:Number(row.profile_version),
    account_status:row.account_status,
    updated_at:iso(row.updated_at),
  };
}

function mapPreferences(row: PreferenceRow): AccountPreferences {
  return {
    auto_save_creations:row.auto_save_creations,
    publish_public_by_default:row.publish_public_by_default,
    personalized_recommendations:row.personalized_recommendations,
    analytics_consent:row.analytics_consent,
    discoverable_profile:row.discoverable_profile,
    version:Number(row.version),
    updated_at:iso(row.updated_at),
  };
}

function mapExport(row: ExportRow): AccountDataExport {
  return {
    id:row.id,
    status:row.status,
    format:"json",
    requested_at:iso(row.requested_at) || new Date(0).toISOString(),
    completed_at:iso(row.completed_at),
    expires_at:iso(row.expires_at),
    size_bytes:row.size_bytes == null ? null : Number(row.size_bytes),
    error_code:row.error_code,
  };
}

function mapDeletion(row: DeletionRow): AccountDeletionRequest {
  return {
    id:row.id,
    status:row.status,
    version:Number(row.version),
    requested_at:iso(row.requested_at) || new Date(0).toISOString(),
    scheduled_for:iso(row.scheduled_for) || new Date(0).toISOString(),
    cancelled_at:iso(row.cancelled_at),
  };
}

function payloadAs<T>(value: unknown): T {
  return value as T;
}

async function setAccountContext(transaction: QueryExecutor, accountId: string): Promise<void> {
  await transaction.query("select set_config('app.account_id',$1,true)",[accountId]);
}

async function lockAction(transaction: QueryExecutor, accountId: string, action: string, key: string): Promise<void> {
  await transaction.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`${accountId}:${action}:${key}`]);
}

async function editMemberSettings<T extends AccountProfile | AccountPreferences>(
  tx: QueryExecutor, action: "profile.update" | "preferences.update", input: object, fingerprint: string,
): Promise<{ item: T; replayed: boolean }> {
  const row = (await tx.query<{ outcome: string; item: T | null; replayed: boolean }>(
    "select * from ido_consumer_writes.edit_account($1,$2::jsonb,$3)", [action, JSON.stringify(input), fingerprint],
  )).rows[0];
  if (row?.outcome === "ok" && row.item) return { item: row.item, replayed: row.replayed };
  if (row?.outcome === "missing") throw accountError("账号资料不存在", 404, "ACCOUNT_PROFILE_NOT_FOUND");
  if (row?.outcome === "disabled") throw accountError("当前账号状态不允许修改资料或偏好，请重新读取账号状态", 409, "ACCOUNT_WRITE_UNAVAILABLE");
  if (row?.outcome === "conflict") throw accountError("重复请求内容不一致，请重新操作", 409, "ACCOUNT_IDEMPOTENCY_CONFLICT");
  if (row?.outcome === "stale") {
    if (action === "profile.update") throw accountError("个人资料已在其他设备更新，请重新载入", 409, "ACCOUNT_PROFILE_VERSION_CONFLICT");
    throw accountError("偏好已在其他设备更新，请重新载入", 409, "ACCOUNT_PREFERENCES_VERSION_CONFLICT");
  }
  throw accountError("账户设置保存失败", 500, "ACCOUNT_SETTINGS_FAILED");
}

async function lockAccountStatus(transaction: QueryExecutor, accountId: string): Promise<unknown> {
  // Hold the lifecycle row through the preference/profile write and its receipt.
  // A concurrent status transition must happen entirely before or after this command.
  const result = await transaction.query<{ readonly account_status: unknown }>(
    "select account_status from profiles where id=$1 for update",[accountId],
  );
  const profile = result.rows[0];
  if (!profile) throw accountError("账号资料不存在",404,"ACCOUNT_PROFILE_NOT_FOUND");
  return profile.account_status;
}

async function lockEditableAccount(transaction: QueryExecutor, accountId: string): Promise<void> {
  assertAccountEditableStatus(await lockAccountStatus(transaction,accountId));
}

async function existingAction<T>(transaction: QueryExecutor, accountId: string, action: string, key: string, fingerprint: string): Promise<T | null> {
  const result = await transaction.query<IdempotencyRow>(`
    select request_fingerprint,response_payload
    from account_action_idempotency
    where user_id=$1 and action=$2 and idempotency_key=$3
  `,[accountId,action,key]);
  const existing = result.rows[0];
  if (!existing) return null;
  if (existing.request_fingerprint !== fingerprint) {
    throw accountError("重复请求内容不一致，请重新操作",409,"ACCOUNT_IDEMPOTENCY_CONFLICT");
  }
  return payloadAs<T>(existing.response_payload);
}

async function rememberAction(transaction: QueryExecutor, accountId: string, action: string, key: string, fingerprint: string, response: unknown): Promise<void> {
  await transaction.query(`
    insert into account_action_idempotency(user_id,action,idempotency_key,request_fingerprint,response_payload)
    values($1,$2,$3,$4,$5::jsonb)
  `,[accountId,action,key,fingerprint,JSON.stringify(response)]);
}

async function recordEvent(transaction: QueryExecutor, accountId: string, type: string, summary: unknown): Promise<void> {
  const subjectHash = createHash("sha256").update(accountId).digest("hex");
  await transaction.query(`
    insert into account_security_events(user_id,subject_hash,event_type,summary)
    values($1,$2,$3,$4::jsonb)
  `,[accountId,subjectHash,type,JSON.stringify(summary)]);
}

export function createPostgresAccountRepository(database: Database): AccountRepository {
  return {
    async ensureIdentity(principal) {
      await database.run(async transaction => {
        if (await synchronizeWebConsumer(transaction, principal, { initializePreferences: true, allowInactiveLookup: true })) return;
        await lockIdentityProfile(transaction,principal);
        const synchronized = await transaction.query<{ readonly id: string }>(`
          insert into profiles(id,identity_issuer,identity_subject,email,display_name,avatar_url)
          values($1,$2,$3,$4,$5,$6)
          on conflict(id) do update set
            identity_issuer=coalesce(profiles.identity_issuer,excluded.identity_issuer),
            identity_subject=coalesce(profiles.identity_subject,excluded.identity_subject),
            email=coalesce(excluded.email,profiles.email),
            display_name=case when profiles.display_name='' then excluded.display_name else profiles.display_name end,
            avatar_url=coalesce(profiles.avatar_url,excluded.avatar_url),
            updated_at=now()
          where profiles.account_status in ('active','deletion_scheduled')
          returning id
        `,[principal.accountId,principal.issuer,principal.subject,principal.email,principal.displayName,principal.avatarUrl]);
        // Retain terminal tombstones as readable state. An old identity token must
        // not refill scrubbed profile data, recreate preferences or activate roles.
        if (!synchronized.rows[0]) return;
        await transaction.query(`
          insert into account_preferences(user_id) values($1)
          on conflict(user_id) do nothing
        `,[principal.accountId]);
        await synchronizeIdentityRole(transaction,principal.accountId,principal.role,true);
        await ensureAiCreditAccount(transaction,principal.accountId);
      });
    },

    async getCenter(accountId) {
      return database.run(async transaction => {
        await setAccountContext(transaction,accountId);
        const [profileResult,preferencesResult,exportsResult,deletionResult] = await Promise.all([
          process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1"
            ? transaction.query<ProfileRow>("select * from ido_consumer_identity.own_profile()")
            : transaction.query<ProfileRow>(`
            select display_name,bio,avatar_url,profile_version,account_status,updated_at
            from profiles where id=$1
          `,[accountId]),
          transaction.query<PreferenceRow>(`
            select auto_save_creations,publish_public_by_default,personalized_recommendations,
              analytics_consent,discoverable_profile,version,updated_at
            from account_preferences where user_id=$1
          `,[accountId]),
          transaction.query<ExportRow>(`
            select id,case when status='ready' and (expires_at is null or expires_at<=clock_timestamp())
              then 'expired' else status end as status,requested_at,completed_at,expires_at,size_bytes,error_code
            from account_data_export_jobs where user_id=$1
            order by requested_at desc,id desc limit 5
          `,[accountId]),
          transaction.query<DeletionRow>(`
            select id,status,version,requested_at,scheduled_for,cancelled_at
            from account_deletion_requests where user_id=$1
            order by requested_at desc,id desc limit 1
          `,[accountId]),
        ]);
        const profile = profileResult.rows[0];
        const preferences = preferencesResult.rows[0];
        if (!profile || !preferences) throw accountError("账号资料不存在",404,"ACCOUNT_PROFILE_NOT_FOUND");
        return {
          profile:mapProfile(profile),
          preferences:mapPreferences(preferences),
          exports:exportsResult.rows.map(mapExport),
          deletion:deletionResult.rows[0] ? mapDeletion(deletionResult.rows[0]) : null,
        };
      });
    },

    async updateProfile(accountId,input,fingerprint) {
      return database.run(async transaction => {
        await setAccountContext(transaction,accountId);
        if (restrictedConsumerWrites()) return editMemberSettings<AccountProfile>(transaction, "profile.update", input, fingerprint);
        await lockAction(transaction,accountId,"profile.update",input.idempotency_key);
        const replay = await existingAction<AccountProfile>(transaction,accountId,"profile.update",input.idempotency_key,fingerprint);
        if (replay) return { item:replay,replayed:true };
        await lockEditableAccount(transaction,accountId);
        const result = await transaction.query<ProfileRow>(`
          update profiles set display_name=$3,bio=$4,avatar_url=$5,
            profile_version=profile_version+1,updated_at=now()
          where id=$1 and profile_version=$2 and account_status in ('active','deletion_scheduled')
          returning display_name,bio,avatar_url,profile_version,account_status,updated_at
        `,[accountId,input.expected_version,input.display_name,input.bio,input.avatar_url]);
        const row = result.rows[0];
        if (!row) throw accountError("个人资料已在其他设备更新，请重新载入",409,"ACCOUNT_PROFILE_VERSION_CONFLICT");
        const response = mapProfile(row);
        await recordEvent(transaction,accountId,"profile.updated",{ version:response.version });
        await rememberAction(transaction,accountId,"profile.update",input.idempotency_key,fingerprint,response);
        return { item:response,replayed:false };
      });
    },

    async updatePreferences(accountId,input,fingerprint) {
      return database.run(async transaction => {
        await setAccountContext(transaction,accountId);
        if (restrictedConsumerWrites()) return editMemberSettings<AccountPreferences>(transaction, "preferences.update", input, fingerprint);
        await lockAction(transaction,accountId,"preferences.update",input.idempotency_key);
        const replay = await existingAction<AccountPreferences>(transaction,accountId,"preferences.update",input.idempotency_key,fingerprint);
        if (replay) return { item:replay,replayed:true };
        await lockEditableAccount(transaction,accountId);
        const result = await transaction.query<PreferenceRow>(`
          update account_preferences set auto_save_creations=$3,publish_public_by_default=$4,
            personalized_recommendations=$5,analytics_consent=$6,discoverable_profile=$7,
            version=version+1,updated_at=now()
          where user_id=$1 and version=$2
          returning auto_save_creations,publish_public_by_default,personalized_recommendations,
            analytics_consent,discoverable_profile,version,updated_at
        `,[accountId,input.expected_version,input.auto_save_creations,input.publish_public_by_default,
          input.personalized_recommendations,input.analytics_consent,input.discoverable_profile]);
        const row = result.rows[0];
        if (!row) throw accountError("偏好已在其他设备更新，请重新载入",409,"ACCOUNT_PREFERENCES_VERSION_CONFLICT");
        const response = mapPreferences(row);
        await recordEvent(transaction,accountId,"preferences.updated",{ version:response.version });
        await rememberAction(transaction,accountId,"preferences.update",input.idempotency_key,fingerprint,response);
        return { item:response,replayed:false };
      });
    },

    async requestExport(accountId,idempotencyKey,fingerprint) {
      return database.run(async transaction => {
        await setAccountContext(transaction,accountId);
        await lockAction(transaction,accountId,"export.request",idempotencyKey);
        const replay = await existingAction<AccountDataExport>(transaction,accountId,"export.request",idempotencyKey,fingerprint);
        if (replay) return replay;
        // Different idempotency keys still share this account's quota and lifecycle.
        assertAccountEditableStatus(await lockAccountStatus(transaction,accountId));
        const count = await transaction.query<{ readonly total: string | number }>(`
          select count(*) as total from account_data_export_jobs
          where user_id=$1 and requested_at>=now()-interval '24 hours'
        `,[accountId]);
        if (Number(count.rows[0]?.total || 0) >= 3) {
          throw accountError("24 小时内最多创建 3 次数据导出",429,"ACCOUNT_EXPORT_RATE_LIMITED");
        }
        const snapshot = await transaction.query<{ readonly payload: unknown }>(`
          select jsonb_build_object(
            'schema','ido-account-export/v1',
            'generated_at',now(),
            'profile',to_jsonb(profile)-'identity_subject'-'identity_issuer',
            'preferences',to_jsonb(preferences),
            'creations',coalesce((select jsonb_agg(to_jsonb(creation) order by creation.created_at,creation.id)
              from creation_projects creation where creation.user_id=$1),'[]'::jsonb)
          ) as payload
          from profiles profile
          join account_preferences preferences on preferences.user_id=profile.id
          where profile.id=$1
        `,[accountId]);
        const payload = snapshot.rows[0]?.payload;
        if (!payload) throw accountError("账号资料不存在",404,"ACCOUNT_PROFILE_NOT_FOUND");
        const sizeBytes = Buffer.byteLength(JSON.stringify(payload),"utf8");
        const result = await transaction.query<ExportRow>(`
          insert into account_data_export_jobs(user_id,status,export_payload,completed_at,expires_at,size_bytes)
          values($1,'ready',$2::jsonb,now(),now()+interval '24 hours',$3)
          returning id,status,requested_at,completed_at,expires_at,size_bytes,error_code
        `,[accountId,JSON.stringify(payload),sizeBytes]);
        const row = result.rows[0];
        if (!row) throw accountError("数据导出创建失败",500,"ACCOUNT_EXPORT_FAILED");
        const response = mapExport(row);
        await recordEvent(transaction,accountId,"export.ready",{ job_id:response.id });
        await rememberAction(transaction,accountId,"export.request",idempotencyKey,fingerprint,response);
        return response;
      });
    },

    async downloadExport(accountId,exportId) {
      const download = await database.run(async transaction => {
        await setAccountContext(transaction,accountId);
        assertAccountEditableStatus(await lockAccountStatus(transaction,accountId));
        const result = await transaction.query<{
          readonly export_payload: unknown; readonly unexpired: boolean | null;
        }>(`
          select export_payload,expires_at>clock_timestamp() as unexpired from account_data_export_jobs
          where id=$1 and user_id=$2 and status='ready'
          for update
        `,[exportId,accountId]);
        const row = result.rows[0];
        if (!row) return null;
        if (row.unexpired !== true) {
          await transaction.query(`
            update account_data_export_jobs set status='expired',export_payload=null
            where id=$1 and user_id=$2
          `,[exportId,accountId]);
          // Commit expiry before returning a refusal; throwing here would roll it back.
          return null;
        }
        if (!row.export_payload) return null;
        return { filename:`ido-account-${exportId}.json`,inline_data:row.export_payload };
      });
      if (!download) throw accountError("导出文件尚未准备好或已过期",409,"ACCOUNT_EXPORT_NOT_READY");
      return download;
    },

    async requestDeletion(accountId,idempotencyKey,fingerprint,principal) {
      return database.run(async transaction => {
        if (process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1") {
          return restrictedDeletionAdmission(transaction,accountId,principal,idempotencyKey);
        }
        await setAccountContext(transaction,accountId);
        await lockAction(transaction,accountId,"deletion.request",idempotencyKey);
        const replay = await existingAction<AccountDeletionRequest>(transaction,accountId,"deletion.request",idempotencyKey,fingerprint);
        if (replay) return replay;
        const accountStatus = await lockAccountStatus(transaction,accountId);
        // One rule set with the executor, which checks it again when the cooling-off period ends.
        const blockers = await accountDeletionBlockers(transaction,accountId);
        if (blockers.includes("non_consumer_account") || blockers.includes("privileged_role")) {
          throw accountError("请先撤销平台权限，再注销账号",409,"ACCOUNT_DELETION_PRIVILEGED_ACCOUNT");
        }
        if (blockers.includes("store_owner")) {
          throw accountError("请先完成店铺移交或关闭店铺，再注销账号",409,"ACCOUNT_DELETION_STORE_OWNER");
        }
        if (blockers.length) {
          throw accountError("请先完成或取消进行中的订单、售后和退款，再申请注销",409,"ACCOUNT_DELETION_OPEN_TRANSACTIONS");
        }
        const activeRequest = await transaction.query(
          "select id from account_deletion_requests where user_id=$1 and status in ('scheduled','executing') limit 1",[accountId],
        );
        assertAccountDeletionRequestable(accountStatus,Boolean(activeRequest.rows[0]));
        const subjectHash = createHash("sha256").update(accountId).digest("hex");
        const result = await transaction.query<DeletionRow>(`
          insert into account_deletion_requests(user_id,subject_hash,scheduled_for)
          values($1,$2,now()+interval '7 days')
          returning id,status,version,requested_at,scheduled_for,cancelled_at
        `,[accountId,subjectHash]);
        const row = result.rows[0];
        if (!row) throw accountError("注销申请创建失败",500,"ACCOUNT_DELETION_FAILED");
        await transaction.query("update profiles set account_status='deletion_scheduled',updated_at=now() where id=$1 and account_status='active'",[accountId]);
        const response = mapDeletion(row);
        await recordEvent(transaction,accountId,"deletion.scheduled",{ request_id:response.id,scheduled_for:response.scheduled_for });
        await rememberAction(transaction,accountId,"deletion.request",idempotencyKey,fingerprint,response);
        return response;
      });
    },

    async cancelDeletion(accountId,requestId,expectedVersion,idempotencyKey,fingerprint,principal) {
      return database.run(async transaction => {
        if (process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1") {
          return restrictedDeletionAdmission(transaction,accountId,principal,idempotencyKey,{requestId,expectedVersion});
        }
        await setAccountContext(transaction,accountId);
        await lockAction(transaction,accountId,"deletion.cancel",idempotencyKey);
        const replay = await existingAction<AccountDeletionRequest>(transaction,accountId,"deletion.cancel",idempotencyKey,fingerprint);
        if (replay) return replay;
        assertAccountDeletionCancellable(await lockAccountStatus(transaction,accountId));
        const result = await transaction.query<DeletionRow>(`
          update account_deletion_requests set status='cancelled',version=version+1,cancelled_at=now(),updated_at=now()
          where id=$1 and user_id=$2 and status='scheduled' and version=$3
          returning id,status,version,requested_at,scheduled_for,cancelled_at
        `,[requestId,accountId,expectedVersion]);
        const row = result.rows[0];
        if (!row) throw accountError("注销申请状态已变化，请重新载入",409,"ACCOUNT_DELETION_NOT_CANCELLABLE");
        await transaction.query("update profiles set account_status='active',updated_at=now() where id=$1 and account_status='deletion_scheduled'",[accountId]);
        const response = mapDeletion(row);
        await recordEvent(transaction,accountId,"deletion.cancelled",{ request_id:response.id });
        await rememberAction(transaction,accountId,"deletion.cancel",idempotencyKey,fingerprint,response);
        return response;
      });
    },
  };
}
