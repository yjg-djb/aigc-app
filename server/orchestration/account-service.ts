import {
  accountActionFingerprint,
  assertRecentAuthentication,
  normalizeAccountPreferencesInput,
  normalizeAccountProfileInput,
  requireAccountUuid,
  requireAccountUpdateVersion,
  type AccountRepository,
  accountError,
  type IdentityPrincipal,
} from "../context/account.ts";

/** The executor must be healthy before the API can accept a new deletion request. */
export function createAccountService(repository: AccountRepository, options: { deletionAvailable?: () => boolean | Promise<boolean> } = {}) {
  const deletionAvailable = async () => (await options.deletionAvailable?.()) === true;
  async function prepare(principal: IdentityPrincipal): Promise<void> {
    await repository.ensureIdentity(principal);
  }
  async function getCenter(principal: IdentityPrincipal) {
    await prepare(principal);
    const center = await repository.getCenter(principal.accountId);
    return { ...center, account_id: principal.accountId, capabilities: { deletion_request_available: await deletionAvailable() } };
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
      if (!await deletionAvailable()) throw accountError("注销服务暂不可用，请稍后再试。",503,"ACCOUNT_DELETION_UNAVAILABLE");
      await prepare(principal);
      return repository.requestDeletion(principal.accountId,idempotencyKey,accountActionFingerprint({ cooling_off_days:7 }),principal);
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
        accountActionFingerprint({ request_id:id,expected_version:expectedVersion }),principal,
      );
    },
  };
}

export type AccountService = ReturnType<typeof createAccountService>;
