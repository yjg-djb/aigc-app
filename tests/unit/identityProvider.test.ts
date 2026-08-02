import { generateKeyPairSync,sign } from "node:crypto";
import { describe,expect,it,vi } from "vitest";

import { createJwtIdentityProvider } from "../../server/engines/identity-provider.ts";

function tokenFor(claims: Record<string,unknown>) {
  const { privateKey,publicKey } = generateKeyPairSync("ec",{ namedCurve:"P-256" });
  const jwk = publicKey.export({ format:"jwk" });
  const header = Buffer.from(JSON.stringify({ alg:"ES256",kid:"test-key",typ:"JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = sign("sha256",Buffer.from(`${header}.${payload}`),{ key:privateKey,dsaEncoding:"ieee-p1363" }).toString("base64url");
  return { token:`${header}.${payload}.${signature}`,jwk:{ ...jwk,kid:"test-key",alg:"ES256",use:"sig" } };
}

describe("OIDC JWT identity provider",()=>{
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
