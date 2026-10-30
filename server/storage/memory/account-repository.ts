import {
  accountError,
  assertAccountDeletionCancellable,
  assertAccountDeletionRequestable,
  assertAccountEditableStatus,
  isAccountEditableStatus,
  type AccountCenter,
  type AccountDeletionRequest,
  type AccountPreferences,
  type AccountRepository,
  type IdentityPrincipal,
} from "../../context/account.ts";

interface MemoryAccountRecord {
  principal: IdentityPrincipal;
  center: AccountCenter;
  readonly actions: Map<string,{ readonly fingerprint: string; readonly response: unknown }>;
  readonly exportPayloads: Map<string,unknown>;
}

function now(): string {
  return new Date().toISOString();
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function replay<T>(record: MemoryAccountRecord, action: string, key: string, fingerprint: string): T | null {
  const existing = record.actions.get(`${action}:${key}`);
  if (!existing) return null;
  if (existing.fingerprint !== fingerprint) throw accountError("重复请求内容不一致，请重新操作",409,"ACCOUNT_IDEMPOTENCY_CONFLICT");
  return clone(existing.response as T);
}

function remember(record: MemoryAccountRecord, action: string, key: string, fingerprint: string, response: unknown): void {
  record.actions.set(`${action}:${key}`,{ fingerprint,response:clone(response) });
}

export function createMemoryAccountRepository(): AccountRepository {
  const accounts = new Map<string,MemoryAccountRecord>();
  function requireRecord(accountId: string): MemoryAccountRecord {
    const record = accounts.get(accountId);
    if (!record) throw accountError("账号资料不存在",404,"ACCOUNT_PROFILE_NOT_FOUND");
    return record;
  }
  return {
    async ensureIdentity(principal) {
      if (accounts.has(principal.accountId)) {
        const record = requireRecord(principal.accountId);
        if (isAccountEditableStatus(record.center.profile.account_status)) record.principal = principal;
        return;
      }
      const preferences: AccountPreferences = {
        auto_save_creations:true,publish_public_by_default:false,personalized_recommendations:true,
        analytics_consent:false,discoverable_profile:true,version:1,updated_at:now(),
      };
      accounts.set(principal.accountId,{
        principal,
        center:{
          profile:{ display_name:principal.displayName,bio:null,avatar_url:principal.avatarUrl,version:1,account_status:"active",updated_at:now() },
          preferences,exports:[],deletion:null,
        },
        actions:new Map(),exportPayloads:new Map(),
      });
    },
    async getCenter(accountId) { return clone(requireRecord(accountId).center); },
    async updateProfile(accountId,input,fingerprint) {
      const record = requireRecord(accountId);
      const existing = replay<AccountCenter["profile"]>(record,"profile.update",input.idempotency_key,fingerprint);
      if (existing) return { item:existing,replayed:true };
      assertAccountEditableStatus(record.center.profile.account_status);
      if (record.center.profile.version !== input.expected_version) throw accountError("个人资料已在其他设备更新，请重新载入",409,"ACCOUNT_PROFILE_VERSION_CONFLICT");
      const profile = { ...record.center.profile,display_name:input.display_name,bio:input.bio,avatar_url:input.avatar_url,version:input.expected_version+1,updated_at:now() };
      record.center = { ...record.center,profile };
      remember(record,"profile.update",input.idempotency_key,fingerprint,profile);
      return { item:clone(profile),replayed:false };
    },
    async updatePreferences(accountId,input,fingerprint) {
      const record = requireRecord(accountId);
      const existing = replay<AccountPreferences>(record,"preferences.update",input.idempotency_key,fingerprint);
      if (existing) return { item:existing,replayed:true };
      assertAccountEditableStatus(record.center.profile.account_status);
      if (record.center.preferences.version !== input.expected_version) throw accountError("偏好已在其他设备更新，请重新载入",409,"ACCOUNT_PREFERENCES_VERSION_CONFLICT");
      const preferences: AccountPreferences = { ...input,version:input.expected_version+1,updated_at:now() };
      const mutable = preferences as AccountPreferences & { expected_version?: number; idempotency_key?: string };
      delete mutable.expected_version;delete mutable.idempotency_key;
      record.center = { ...record.center,preferences };
      remember(record,"preferences.update",input.idempotency_key,fingerprint,preferences);
      return { item:clone(preferences),replayed:false };
    },
    async requestExport(accountId,idempotencyKey,fingerprint) {
      const record = requireRecord(accountId);
      const existing = replay<AccountCenter["exports"][number]>(record,"export.request",idempotencyKey,fingerprint);
      if (existing) return existing;
      assertAccountEditableStatus(record.center.profile.account_status);
      const cutoff = Date.now()-86_400_000;
      if (record.center.exports.filter(item => Date.parse(item.requested_at)>=cutoff).length >= 3) {
        throw accountError("24 小时内最多创建 3 次数据导出",429,"ACCOUNT_EXPORT_RATE_LIMITED");
      }
      const requestedAt = now();
      const id = crypto.randomUUID();
      const payload = { schema:"ido-account-export/v1",generated_at:requestedAt,profile:record.center.profile,preferences:record.center.preferences };
      const item = { id,status:"ready" as const,format:"json" as const,requested_at:requestedAt,completed_at:requestedAt,expires_at:new Date(Date.now()+86_400_000).toISOString(),size_bytes:Buffer.byteLength(JSON.stringify(payload),"utf8"),error_code:null };
      record.exportPayloads.set(id,payload);
      record.center = { ...record.center,exports:[item,...record.center.exports].slice(0,5) };
      remember(record,"export.request",idempotencyKey,fingerprint,item);
      return clone(item);
    },
    async downloadExport(accountId,exportId) {
      const record = requireRecord(accountId);
      assertAccountEditableStatus(record.center.profile.account_status);
      const item = record.center.exports.find(candidate => candidate.id === exportId);
      const payload = record.exportPayloads.get(exportId);
      if (item?.status === "ready" && (!item.expires_at || Date.parse(item.expires_at)<=Date.now())) {
        record.exportPayloads.delete(exportId);
        record.center = { ...record.center,exports:record.center.exports.map(value => value.id===exportId ? { ...value,status:"expired" } : value) };
      }
      if (!item || item.status !== "ready" || !item.expires_at || Date.parse(item.expires_at) <= Date.now() || !payload) {
        throw accountError("导出文件尚未准备好或已过期",409,"ACCOUNT_EXPORT_NOT_READY");
      }
      return { filename:`ido-account-${exportId}.json`,inline_data:clone(payload) };
    },
    async requestDeletion(accountId,idempotencyKey,fingerprint) {
      const record = requireRecord(accountId);
      const existing = replay<AccountDeletionRequest>(record,"deletion.request",idempotencyKey,fingerprint);
      if (existing) return existing;
      if (record.principal.role === "admin") throw accountError("请先撤销平台权限，再注销账号",409,"ACCOUNT_DELETION_PRIVILEGED_ACCOUNT");
      assertAccountDeletionRequestable(record.center.profile.account_status,record.center.deletion?.status === "scheduled" || record.center.deletion?.status === "executing");
      const requestedAt = now();
      const deletion: AccountDeletionRequest = { id:crypto.randomUUID(),status:"scheduled",version:1,requested_at:requestedAt,scheduled_for:new Date(Date.now()+7*86_400_000).toISOString(),cancelled_at:null };
      record.center = { ...record.center,deletion,profile:{ ...record.center.profile,account_status:"deletion_scheduled",updated_at:requestedAt } };
      remember(record,"deletion.request",idempotencyKey,fingerprint,deletion);
      return clone(deletion);
    },
    async cancelDeletion(accountId,requestId,expectedVersion,idempotencyKey,fingerprint) {
      const record = requireRecord(accountId);
      const existing = replay<AccountDeletionRequest>(record,"deletion.cancel",idempotencyKey,fingerprint);
      if (existing) return existing;
      assertAccountDeletionCancellable(record.center.profile.account_status);
      const current = record.center.deletion;
      if (!current || current.id !== requestId || current.version !== expectedVersion || current.status !== "scheduled") {
        throw accountError("注销申请状态已变化，请重新载入",409,"ACCOUNT_DELETION_NOT_CANCELLABLE");
      }
      const deletion: AccountDeletionRequest = { ...current,status:"cancelled",version:current.version+1,cancelled_at:now() };
      record.center = { ...record.center,deletion,profile:{ ...record.center.profile,account_status:"active",updated_at:now() } };
      remember(record,"deletion.cancel",idempotencyKey,fingerprint,deletion);
      return clone(deletion);
    },
  };
}
