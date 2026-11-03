import { generateKeyPairSync,sign } from "node:crypto";
import { describe,expect,it,vi } from "vitest";

import { createJwtIdentityProvider } from "../../server/engines/identity-provider.ts";
import { assertRecentAuthentication } from "../../server/context/account.ts";
import { createAccountService } from "../../server/orchestration/account-service.ts";
import { createMemoryAccountRepository } from "../../server/storage/memory/account-repository.ts";

function tokenFor(claims: Record<string,unknown>) {
  const { privateKey,publicKey } = generateKeyPairSync("ec",{ namedCurve:"P-256" });
  const jwk = publicKey.export({ format:"jwk" });
  const header = Buffer.from(JSON.stringify({ alg:"ES256",kid:"test-key",typ:"JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = sign("sha256",Buffer.from(`${header}.${payload}`),{ key:privateKey,dsaEncoding:"ieee-p1363" }).toString("base64url");
  return { token:`${header}.${payload}.${signature}`,jwk:{ ...jwk,kid:"test-key",alg:"ES256",use:"sig" } };
}

async function authenticateClaims(claims:Record<string,unknown>) {
  const now=Math.floor(Date.now()/1000);
  const signed=tokenFor({ sub:crypto.randomUUID(),iss:"https://identity.example.test",aud:"authenticated",exp:now+600,...claims });
  const fetcher=vi.fn(async()=>new Response(JSON.stringify({keys:[signed.jwk]})));
  const provider=createJwtIdentityProvider({issuer:"https://identity.example.test",audience:"authenticated",fetch:fetcher});
  const principal=await provider.authenticate(`Bearer ${signed.token}`);
  expect(fetcher).toHaveBeenCalledTimes(1);
  return principal;
}

describe("OIDC JWT identity provider",()=>{
  it("does not promote a freshly issued token without auth_time into recent authentication",async()=>{
    const principal=await authenticateClaims({iat:Math.floor(Date.now()/1000),amr:["pwd"]});
    expect(principal.authenticationMethods).toEqual([]);
    const repository=createMemoryAccountRepository(),service=createAccountService(repository,{ deletionAvailable:()=>true });
    await expect(service.getCenter(principal)).resolves.toMatchObject({profile:{account_status:"active"}});
    const synchronize=vi.spyOn(repository,"ensureIdentity");
    await expect(service.requestExport(principal,{idempotency_key:crypto.randomUUID()})).rejects.toMatchObject({statusCode:403,code:"ACCOUNT_RECENT_AUTH_REQUIRED"});
    await expect(service.requestDeletion(principal,{idempotency_key:crypto.randomUUID()})).rejects.toMatchObject({statusCode:403,code:"ACCOUNT_RECENT_AUTH_REQUIRED"});
    expect(synchronize).not.toHaveBeenCalled();
  });

  it("preserves stale authentication time when a refreshed token has a new iat",async()=>{
    const now=Math.floor(Date.now()/1000);
    const principal=await authenticateClaims({iat:now,auth_time:now-3600,amr:["pwd"]});
    expect(principal.authenticationMethods).toEqual([{method:"pwd",timestamp:now-3600}]);
    expect(()=>assertRecentAuthentication(principal,now)).toThrowError(expect.objectContaining({code:"ACCOUNT_RECENT_AUTH_REQUIRED"}));
  });

  it.each([null,0,-1,"recent",true,{}])("does not use current time or iat when auth_time is invalid: %j",async authTime=>{
    const principal=await authenticateClaims({auth_time:authTime,iat:Math.floor(Date.now()/1000),amr:["password"]});
    expect(principal.authenticationMethods).toEqual([]);
    expect(()=>assertRecentAuthentication(principal)).toThrowError(expect.objectContaining({code:"ACCOUNT_RECENT_AUTH_REQUIRED"}));
  });

  it.each([null,0,"recent"])("does not replace explicit invalid method time %j with a fresh auth_time",async timestamp=>{
    const principal=await authenticateClaims({auth_time:Math.floor(Date.now()/1000),amr:[{method:"password",timestamp}]});
    expect(principal.authenticationMethods).toEqual([]);
  });

  it("accepts standard pwd with auth_time while keeping its assurance at AAL1",async()=>{
    const now=Math.floor(Date.now()/1000)-0.25;
    const principal=await authenticateClaims({auth_time:now,amr:["pwd"]});
    expect(principal).toMatchObject({assuranceLevel:"aal1",authenticationMethods:[{method:"pwd",timestamp:now}]});
    expect(()=>assertRecentAuthentication(principal,now)).not.toThrow();
  });

  it("preserves trusted explicit method timestamps without requiring a second auth_time",async()=>{
    const now=Math.floor(Date.now()/1000);
    const principal=await authenticateClaims({amr:[{method:"totp",timestamp:now}]});
    expect(principal).toMatchObject({assuranceLevel:"aal2",authenticationMethods:[{method:"totp",timestamp:now}]});
    expect(()=>assertRecentAuthentication(principal,now)).not.toThrow();
  });

  it("allows a method without its own timestamp to use the explicit authentication time",async()=>{
    const now=Math.floor(Date.now()/1000);
    const principal=await authenticateClaims({auth_time:now,amr:[{method:"password"}]});
    expect(principal.authenticationMethods).toEqual([{method:"password",timestamp:now}]);
  });

  it("does not grant recent authentication from a future timestamp",async()=>{
    const now=Math.floor(Date.now()/1000);
    const principal=await authenticateClaims({auth_time:now+3600,amr:["pwd"]});
    expect(()=>assertRecentAuthentication(principal,now)).toThrowError(expect.objectContaining({code:"ACCOUNT_RECENT_AUTH_REQUIRED"}));
  });

  it("ignores malformed AMR entries without throwing or increasing assurance",async()=>{
    const now=Math.floor(Date.now()/1000);
    const principal=await authenticateClaims({auth_time:now,amr:[null,42,["otp"],{method:3},{method:""},"pwd"]});
    expect(principal).toMatchObject({assuranceLevel:"aal1",authenticationMethods:[{method:"pwd",timestamp:now}]});
    const malformed=await authenticateClaims({auth_time:now,amr:{method:"otp"}});
    expect(malformed).toMatchObject({assuranceLevel:"aal1",authenticationMethods:[]});
  });
  it("verifies signature, issuer, audience, protected role, AAL and authentication methods",async()=>{
    const now=Math.floor(Date.now()/1000);
    const signed=tokenFor({
      sub:"11111111-1111-4111-8111-111111111111",iss:"https://identity.example.test",aud:"authenticated",
      exp:now+600,email:"admin@example.test",aal:"aal2",amr:[{ method:"totp",timestamp:now }],
      app_metadata:{ role:"admin" },user_metadata:{ display_name:"平台管理员" },
    });
    const fetcher=vi.fn(async()=>new Response(JSON.stringify({ keys:[signed.jwk] }),{ status:200,headers:{ "Content-Type":"application/json" } }));
    const provider=createJwtIdentityProvider({ issuer:"https://identity.example.test",audience:"authenticated",fetch:fetcher });
    await expect(provider.authenticate(`Bearer ${signed.token}`)).resolves.toMatchObject({
      accountId:"11111111-1111-4111-8111-111111111111",role:"admin",assuranceLevel:"aal2",
      authenticationMethods:[{ method:"totp",timestamp:now }],displayName:"平台管理员",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("rejects expired tokens and the wrong audience",async()=>{
    const now=Math.floor(Date.now()/1000);
    for (const claims of [
      { sub:"user",iss:"https://identity.example.test",aud:"other",exp:now+600 },
      { sub:"user",iss:"https://identity.example.test",aud:"authenticated",exp:now-120 },
    ]) {
      const signed=tokenFor(claims);
      const provider=createJwtIdentityProvider({ issuer:"https://identity.example.test",audience:"authenticated",fetch:async()=>new Response(JSON.stringify({ keys:[signed.jwk] })) });
      await expect(provider.authenticate(`Bearer ${signed.token}`)).rejects.toMatchObject({ statusCode:401,code:"AUTHENTICATION_REQUIRED" });
    }
  });

  it("maps Keycloak realm roles, preserved account ids and OTP assurance",async()=>{
    const now=Math.floor(Date.now()/1000);
    const signed=tokenFor({
      sub:"7a41df7b-e002-4ac7-ac66-efde0907f79c",
      account_id:"22222222-2222-4222-8222-222222222222",
      iss:"http://identity.test/realms/ido",aud:["account","ido-web"],exp:now+600,iat:now,auth_time:now,
      email:"merchant@example.test",preferred_username:"merchant@example.test",name:"迁移商家",
      realm_access:{ roles:["consumer","merchant"] },acr:"2",amr:["pwd","otp"],
    });
    const provider=createJwtIdentityProvider({ issuer:"http://identity.test/realms/ido",audience:"ido-web",fetch:async()=>new Response(JSON.stringify({ keys:[signed.jwk] })) });
    await expect(provider.authenticate(`Bearer ${signed.token}`)).resolves.toMatchObject({
      accountId:"22222222-2222-4222-8222-222222222222",subject:"7a41df7b-e002-4ac7-ac66-efde0907f79c",
      role:"merchant",assuranceLevel:"aal2",displayName:"迁移商家",
      authenticationMethods:[{method:"pwd",timestamp:now},{method:"otp",timestamp:now}],
    });
  });
});
