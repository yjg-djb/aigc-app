import {
  accountError,
  accountActionFingerprint,
  assertRecentAuthentication,
  normalizeAccountPreferencesInput,
  normalizeAccountProfileInput,
  requireAccountUuid,
  requireAccountUpdateVersion,
  type AccountRepository,
  type IdentityPrincipal,
} from "../context/account.ts";

export function createAccountService(repository: AccountRepository) {
  async function prepare(principal: IdentityPrincipal): Promise<void> {
    await repository.ensureIdentity(principal);
  }
  async function getCenter(principal: IdentityPrincipal) {
    await prepare(principal);
    const center = await repository.getCenter(principal.accountId);
    return { ...center, account_id: principal.accountId, capabilities:{deletion_request_available:await repository.deletionAvailable?.(principal.accountId)===true} };
  }
  return {
    getCenter,
    async getPreferences(principal: IdentityPrincipal) {
      return (await getCenter(principal)).preferences;
    },
    async updateProfile(principal: IdentityPrincipal,body: Record<string,unknown>) {
      const input = normalizeAccountProfileInput(body);
      await prepare(principal);
      return repository.updateProfile(principal.accountId,input,accountActionFingerprint({ ...input,idempotency_key:undefined }));
    },
    async updatePreferences(principal: IdentityPrincipal,body: Record<string,unknown>) {
      const input = normalizeAccountPreferencesInput(body);
      await prepare(principal);
      return repository.updatePreferences(principal.accountId,input,accountActionFingerprint({ ...input,idempotency_key:undefined }));
    },
    async requestExport(principal: IdentityPrincipal,body: Record<string,unknown>) {
      assertRecentAuthentication(principal);
      const idempotencyKey = requireAccountUuid(body.idempotency_key,"幂等键");
      await prepare(principal);
      return repository.requestExport(principal.accountId,idempotencyKey,accountActionFingerprint({ format:"json" }));
    },
    async downloadExport(principal: IdentityPrincipal,exportId: string) {
      assertRecentAuthentication(principal);
      const id = requireAccountUuid(exportId,"导出任务");
      await prepare(principal);
      return repository.downloadExport(principal.accountId,id);
    },
    async requestDeletion(principal: IdentityPrincipal,body: Record<string,unknown>) {
      assertRecentAuthentication(principal);
      const idempotencyKey = requireAccountUuid(body.idempotency_key,"幂等键");
      await prepare(principal);
      if(await repository.deletionAvailable?.(principal.accountId)!==true)throw accountError("注销服务暂不可用，请稍后刷新或通过客服邮箱申请办理。",503,"ACCOUNT_DELETION_UNAVAILABLE");
      return repository.requestDeletion(principal.accountId,idempotencyKey,accountActionFingerprint({ cooling_off_days:7 }));
    },
    async cancelDeletion(principal: IdentityPrincipal,requestId: string,body: Record<string,unknown>) {
      const expectedVersion = requireAccountUpdateVersion(body.expected_version);
      const idempotencyKey = requireAccountUuid(body.idempotency_key,"幂等键");
      const id = requireAccountUuid(requestId,"注销申请");
      await prepare(principal);
      return repository.cancelDeletion(
        principal.accountId,
        id,
        expectedVersion,
        idempotencyKey,
        accountActionFingerprint({ request_id:id,expected_version:expectedVersion }),
      );
    },
  };
}

export type AccountService = ReturnType<typeof createAccountService>;
