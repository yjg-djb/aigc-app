import { describe,expect,it,vi } from "vitest";

import { assertRecentAuthentication,type IdentityPrincipal } from "../../server/context/account.ts";
import { createAccountService } from "../../server/orchestration/account-service.ts";
import { createMemoryAccountRepository } from "../../server/storage/memory/account-repository.ts";

const now=1_800_000_000;
function principal(methods:IdentityPrincipal["authenticationMethods"]):IdentityPrincipal {
  const accountId=crypto.randomUUID();
  return {accountId,subject:accountId,issuer:"https://identity.example.test",email:null,displayName:"认证边界",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:methods};
}

describe("recent authentication evidence",()=>{
  it("accepts the ten-minute boundary but rejects stale, future and invalid times",()=>{
    for(const timestamp of [now,now-600,now-0.5]) expect(()=>assertRecentAuthentication(principal([{method:"password",timestamp}]),now)).not.toThrow();
    for(const timestamp of [now-601,now+1,now+3600,0,-1,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]) {
      expect(()=>assertRecentAuthentication(principal([{method:"password",timestamp}]),now)).toThrowError(expect.objectContaining({statusCode:403,code:"ACCOUNT_RECENT_AUTH_REQUIRED"}));
    }
  });

  it("does not use a fresh token refresh to renew a stale primary authentication",()=>{
    const identity=principal([{method:"password",timestamp:now-601},{method:"token_refresh",timestamp:now}]);
    expect(()=>assertRecentAuthentication(identity,now)).toThrowError(expect.objectContaining({code:"ACCOUNT_RECENT_AUTH_REQUIRED"}));
  });

  it("requires at least one accepted timely authentication among mixed observations",()=>{
    expect(()=>assertRecentAuthentication(principal([{method:"pwd",timestamp:now-10},{method:"password",timestamp:now+1000}]),now)).not.toThrow();
    expect(()=>assertRecentAuthentication(principal([{method:"unknown",timestamp:now},{method:"password",timestamp:now+1000}]),now)).toThrowError(expect.objectContaining({code:"ACCOUNT_RECENT_AUTH_REQUIRED"}));
  });

  it("fails closed for invalid clocks while preserving fractional NumericDate comparisons",()=>{
    for(const clock of [NaN,Infinity,0,-1,Number.MAX_SAFE_INTEGER+1]) expect(()=>assertRecentAuthentication(principal([{method:"pwd",timestamp:now}]),clock)).toThrowError(expect.objectContaining({code:"ACCOUNT_RECENT_AUTH_REQUIRED"}));
    expect(()=>assertRecentAuthentication(principal([{method:"pwd",timestamp:now}]),now+0.5)).not.toThrow();
  });

  it("accepts a timely sign-in time (auth_time) without amr, as the App's own sign-in issues, and nothing else",()=>{
    const signedIn=(authenticatedAt:number)=>({...principal([]),authenticatedAt});
    for(const at of [now,now-600,now-0.5]) expect(()=>assertRecentAuthentication(signedIn(at),now)).not.toThrow();
    for(const at of [now-601,now+1,now+3600,0,-1,NaN,Infinity]) {
      expect(()=>assertRecentAuthentication(signedIn(at),now)).toThrowError(expect.objectContaining({statusCode:403,code:"ACCOUNT_RECENT_AUTH_REQUIRED"}));
    }
    expect(()=>assertRecentAuthentication(principal([]),now)).toThrowError(expect.objectContaining({code:"ACCOUNT_RECENT_AUTH_REQUIRED"}));
    expect(()=>assertRecentAuthentication({...principal([{method:"token_refresh",timestamp:now}]),authenticatedAt:now-601},now)).toThrowError(expect.objectContaining({code:"ACCOUNT_RECENT_AUTH_REQUIRED"}));
  });

  it("rejects all sensitive account operations before identity preparation for future authentication",async()=>{
    const repository=createMemoryAccountRepository(),service=createAccountService(repository,{ deletionAvailable:()=>true });
    const synchronize=vi.spyOn(repository,"ensureIdentity");
    const identity=principal([{method:"pwd",timestamp:Math.floor(Date.now()/1000)+3600}]);
    await expect(service.requestExport(identity,{idempotency_key:crypto.randomUUID()})).rejects.toMatchObject({code:"ACCOUNT_RECENT_AUTH_REQUIRED"});
    await expect(service.downloadExport(identity,crypto.randomUUID())).rejects.toMatchObject({code:"ACCOUNT_RECENT_AUTH_REQUIRED"});
    await expect(service.requestDeletion(identity,{idempotency_key:crypto.randomUUID()})).rejects.toMatchObject({code:"ACCOUNT_RECENT_AUTH_REQUIRED"});
    expect(synchronize).not.toHaveBeenCalled();
  });
});
