import {
  accountActionFingerprint,
  assertRecentAuthentication,
  normalizeAccountPreferencesInput,
  normalizeAccountProfileInput,
  requireAccountUuid,
  type AccountRepository,
  type IdentityPrincipal,
} from "../context/account.ts";

export function createAccountService(repository: AccountRepository) {
  async function prepare(principal: IdentityPrincipal): Promise<void> {
    await repository.ensureIdentity(principal);
  }
  async function getCenter(principal: IdentityPrincipal) {
    await prepare(principal);
    return repository.getCenter(principal.accountId);
  }
  return {
    getCenter,
    async getPreferences(principal: IdentityPrincipal) {
      return (await getCenter(principal)).preferences;
    },
    async updateProfile(principal: IdentityPrincipal,body: Record<string,unknown>) {
      await prepare(principal);
      const input = normalizeAccountProfileInput(body);
      return repository.updateProfile(principal.accountId,input,accountActionFingerprint({ ...input,idempotency_key:undefined }));
    },
    async updatePreferences(principal: IdentityPrincipal,body: Record<string,unknown>) {
      await prepare(principal);
      const input = normalizeAccountPreferencesInput(body);
      return repository.updatePreferences(principal.accountId,input,accountActionFingerprint({ ...input,idempotency_key:undefined }));
    },
    async requestExport(principal: IdentityPrincipal,body: Record<string,unknown>) {
      assertRecentAuthentication(principal);
      await prepare(principal);
      const idempotencyKey = requireAccountUuid(body.idempotency_key,"幂等键");
      return repository.requestExport(principal.accountId,idempotencyKey,accountActionFingerprint({ format:"json" }));
    },
    async downloadExport(principal: IdentityPrincipal,exportId: string) {
      assertRecentAuthentication(principal);
      await prepare(principal);
      return repository.downloadExport(principal.accountId,requireAccountUuid(exportId,"导出任务"));
    },
    async requestDeletion(principal: IdentityPrincipal,body: Record<string,unknown>) {
      assertRecentAuthentication(principal);
      await prepare(principal);
      const idempotencyKey = requireAccountUuid(body.idempotency_key,"幂等键");
      return repository.requestDeletion(principal.accountId,idempotencyKey,accountActionFingerprint({ cooling_off_days:7 }));
    },
    async cancelDeletion(principal: IdentityPrincipal,requestId: string,body: Record<string,unknown>) {
      await prepare(principal);
      const expectedVersion = Math.max(1,Math.trunc(Number(body.expected_version || 0)));
      const idempotencyKey = requireAccountUuid(body.idempotency_key,"幂等键");
      return repository.cancelDeletion(
        principal.accountId,
        requireAccountUuid(requestId,"注销申请"),
        expectedVersion,
        idempotencyKey,
        accountActionFingerprint({ request_id:requestId,expected_version:expectedVersion }),
      );
    },
  };
}

export type AccountService = ReturnType<typeof createAccountService>;
