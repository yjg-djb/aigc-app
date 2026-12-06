import { describe, expect, it } from "vitest";
import type {IdentityPrincipal} from "../../server/context/account.ts";
import { webDeletionBinding, workerDeletionBinding, externalDeletionAvailable } from "../../server/candidates/account-deletion-process-binding.ts";
import { createAccountService } from "../../server/orchestration/account-service.ts";
import { createMemoryAccountRepository } from "../../server/storage/memory/account-repository.ts";

const expected = {
  ACCOUNT_DELETION_DATABASE_NAME:"ido_fixture", ACCOUNT_DELETION_WEB_ROLE:"app_web",
  ACCOUNT_DELETION_WORKER_ROLE:"deletion_worker", ACCOUNT_DELETION_REMOVAL_CLIENT_ID:"deletion-only",
  ACCOUNT_DELETION_IDENTITY_ROLE:"identity_service",
  APP_RELEASE_SHA:"a".repeat(40), OIDC_ISSUER_URL:"https://id.example.test/realms/consumer",
};
describe("external account deletion configuration and admission",()=>{
  it("keeps legacy mode opt-in compatible and refuses ambiguous split credentials",()=>{
    expect(webDeletionBinding({})).toBeNull();
    expect(webDeletionBinding({ACCOUNT_DELETION_MODE:"legacy"})).toBeNull();
    expect(()=>webDeletionBinding(expected)).toThrow();
    expect(()=>webDeletionBinding({...expected,ACCOUNT_DELETION_MODE:"worker"})).toThrow();
    expect(()=>webDeletionBinding({...expected,ACCOUNT_DELETION_MODE:"external",ACCOUNT_DELETION_WORKER_DATABASE_URL_FILE:"/run/private"})).toThrow();
    expect(()=>webDeletionBinding({...expected,ACCOUNT_DELETION_MODE:"external",ACCOUNT_DELETION_JOURNAL_KEY_PATH:"/run/key"})).toThrow();
    expect(()=>webDeletionBinding({...expected,ACCOUNT_DELETION_MODE:"external",ACCOUNT_DELETION_WEB_ROLE:expected.ACCOUNT_DELETION_WORKER_ROLE})).toThrow();
  });
  it("requires separate identity, database and journal configuration for the worker",()=>{
    const worker={...expected,ACCOUNT_DELETION_MODE:"worker",ACCOUNT_DELETION_WORKER_DATABASE_URL_FILE:"/run/worker-db",
      NATIVE_IDENTITY_WORKER_TOKEN_FILE:"/run/worker-token",NATIVE_IDENTITY_WORKER_SOCKET:"/run/worker.sock",ACCOUNT_DELETION_RECOVERY_REQUIRED:"true"};
    expect(workerDeletionBinding(worker).database).toBe("ido_fixture");
    expect(()=>workerDeletionBinding({...worker,ACCOUNT_DELETION_WORKER_IDENTITY_FILE:"/run/admin"})).toThrow();
    expect(()=>workerDeletionBinding({...worker,DATABASE_URL:"forbidden"})).toThrow();
    expect(()=>workerDeletionBinding({...worker,MOBILE_NATIVE_AUTH_CONFIG_PATH:"/run/web"})).toThrow();
    expect(()=>workerDeletionBinding({...worker,ACCOUNT_DELETION_RECOVERY_REQUIRED:"false"})).toThrow();
  });
  it("preserves account-center access when the external health query fails",async()=>{
    const env={...expected,ACCOUNT_DELETION_MODE:"external",NATIVE_IDENTITY_WEB_SOCKET:"/run/web.sock",NATIVE_IDENTITY_WEB_TOKEN_FILE:"/run/web-token"};
    expect(()=>webDeletionBinding({...env,MOBILE_NATIVE_AUTH_CONFIG_PATH:"/run/admin"})).toThrow();
    const binding=webDeletionBinding(env)!;
    const service=createAccountService(createMemoryAccountRepository(),{
      deletionAvailable:()=>externalDeletionAvailable({query:async()=>{throw Error("unavailable");}},binding),
    });
    const authenticatedAt=Math.floor(Date.now()/1000);
    const principal:IdentityPrincipal={accountId:"80000000-0000-4000-8000-000000000001",subject:"login",issuer:expected.OIDC_ISSUER_URL,
      displayName:"Synthetic",email:null,avatarUrl:null,role:"consumer",assuranceLevel:"aal2",authenticationMethods:[{method:"pwd",timestamp:authenticatedAt}],authenticatedAt};
    expect((await service.getCenter(principal)).capabilities.deletion_request_available).toBe(false);
  });
});
