import { generateKeyPairSync,sign } from "node:crypto";
import { describe,expect,it,vi } from "vitest";

import { createJwtIdentityProvider } from "../../server/engines/identity-provider.ts";
import { serializeError } from "../../server/api/observability.ts";
import { normalizeThrownError } from "../../server/api/errors.mjs";

const issuer="https://identity.example.test",audience="authenticated";
const keys=generateKeyPairSync("ec",{namedCurve:"P-256"});
const jwk={...keys.publicKey.export({format:"jwk"}),kid:"validation-key",alg:"ES256",use:"sig"};
const defaultHeader={alg:"ES256",kid:jwk.kid,typ:"JWT"};

function claims(overrides:Record<string,unknown>={}) {
  return {sub:"11111111-1111-4111-8111-111111111111",iss:issuer,aud:audience,exp:Math.floor(Date.now()/1000)+600,...overrides};
}

function tokenFor(payload:unknown,header:unknown=defaultHeader) {
  const prefix=[header,payload].map(value=>Buffer.from(JSON.stringify(value)).toString("base64url")).join(".");
  return `${prefix}.${sign("sha256",Buffer.from(prefix),{key:keys.privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url")}`;
}

function fixture(clockToleranceSeconds?:number) {
  const fetcher=vi.fn(async()=>new Response(JSON.stringify({keys:[jwk]})));
  return {fetcher,provider:createJwtIdentityProvider({issuer,audience,fetch:fetcher,clockToleranceSeconds})};
}

describe("strict JWT claim validation with real synthetic signatures",()=>{
  it.each([
    [{iss:"https://wrong.invalid"},"issuer_mismatch"],
    [{aud:"wrong-api"},"audience_mismatch"],
    [{exp:1},"expired"],
    [{exp:"bad"},"expiration_invalid"],
    [{sub:""},"subject_invalid"],
    [{nbf:Math.floor(Date.now()/1000)+3600},"not_yet_valid"],
    [{iat:Math.floor(Date.now()/1000)+3600},"issued_in_future"],
  ] as const)("records only a fixed private failure category for %j",async (changes,reason)=>{
    const {provider}=fixture();
    const authorization=`Bearer ${tokenFor(claims({...changes,email:"private@example.invalid"}))}`;
    const error=await provider.authenticate(authorization).catch(error=>error);
    expect(serializeError(error)).toEqual({type:"Error",code:"AUTHENTICATION_REQUIRED",statusCode:401,identityFailure:reason});
    const response=normalizeThrownError(error,"synthetic-trace");
    expect(response.status).toBe(401);
    expect(response.payload.code).toBe("AUTHENTICATION_REQUIRED");
    expect(JSON.stringify(response)).not.toContain(reason);
    expect(JSON.stringify([serializeError(error),response])).not.toContain("private@example.invalid");
    expect(JSON.stringify([serializeError(error),response])).not.toContain(authorization);
  });

  it("distinguishes absent credentials, malformed input and unknown verification keys without logging input",async()=>{
    const {provider}=fixture();
    for(const [authorization,reason] of [[undefined,"missing_bearer"],["Bearer private-input","malformed_jwt"],
      [`Bearer ${tokenFor(claims(),{...defaultHeader,kid:"private-key-id"})}`,"verification_key_unavailable"]]) {
      const error=await provider.authenticate(authorization).catch(error=>error);
      expect(serializeError(error).identityFailure).toBe(reason);
      expect(JSON.stringify(serializeError(error))).not.toContain("private-");
    }
    const injected=Object.assign(new Error("private message"),{code:"AUTHENTICATION_REQUIRED",statusCode:401,identityFailure:"private-input"});
    expect(serializeError(injected)).toEqual({type:"Error",code:"AUTHENTICATION_REQUIRED",statusCode:401});
  });
  it.each([null,[],"header",42])("rejects non-object header %j before loading keys",async header=>{
    const {provider,fetcher}=fixture();
    await expect(provider.authenticate(`Bearer ${tokenFor(claims(),header)}`)).rejects.toMatchObject({statusCode:401,code:"AUTHENTICATION_REQUIRED"});
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([null,[],"claims",42])("rejects non-object payload %j before loading keys",async payload=>{
    const {provider,fetcher}=fixture();
    await expect(provider.authenticate(`Bearer ${tokenFor(payload)}`)).rejects.toMatchObject({statusCode:401,code:"AUTHENTICATION_REQUIRED"});
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects coerced algorithm/key identifiers and unsupported JOSE extensions",async()=>{
    const {provider,fetcher}=fixture();
    for(const header of [
      {...defaultHeader,alg:["ES256"]},{...defaultHeader,kid:[jwk.kid]},
      {...defaultHeader,crit:[]},{...defaultHeader,crit:["unknown"]},{...defaultHeader,b64:false},
    ]) await expect(provider.authenticate(`Bearer ${tokenFor(claims(),header)}`)).rejects.toMatchObject({statusCode:401,code:"AUTHENTICATION_REQUIRED"});
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects malformed compact encoding without a JWKS request",async()=>{
    const {provider,fetcher}=fixture();
    for(const token of ["a.b.","a..c","a.b.c.d","a=.b.c","a.b.+","a.b./"]) {
      await expect(provider.authenticate(`Bearer ${token}`)).rejects.toMatchObject({statusCode:401,code:"AUTHENTICATION_REQUIRED"});
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([undefined,null,true,"never",{},[],[2_000_000_000],Number.MAX_SAFE_INTEGER+1])("requires a numeric expiration rather than coercing %j",async exp=>{
    const {provider}=fixture();
    await expect(provider.authenticate(`Bearer ${tokenFor(claims({exp}))}`)).rejects.toMatchObject({statusCode:401,code:"AUTHENTICATION_REQUIRED"});
  });

  it.each(["nbf","iat"])("validates optional %s as a numeric date and rejects future issuance/activation",async field=>{
    const {provider}=fixture();
    for(const value of [null,true,"0",{},[],Number.MAX_SAFE_INTEGER+1,Math.floor(Date.now()/1000)+3600]) {
      await expect(provider.authenticate(`Bearer ${tokenFor(claims({[field]:value}))}`)).rejects.toMatchObject({statusCode:401,code:"AUTHENTICATION_REQUIRED"});
    }
  });

  it("requires string identity claims and a wholly string audience list",async()=>{
    const {provider}=fixture();
    for(const invalid of [{iss:{}},{sub:42},{sub:""},{account_id:{}},{account_id:null},{account_id:""},{aud:[audience,42]},{aud:[[audience]]},{aud:[]}]) {
      await expect(provider.authenticate(`Bearer ${tokenFor(claims(invalid))}`)).rejects.toMatchObject({statusCode:401,code:"AUTHENTICATION_REQUIRED"});
    }
  });

  it("keeps expiration exclusive and not-before inclusive with fractional NumericDates",async()=>{
    const now=1_800_000_000,clock=vi.spyOn(Date,"now").mockReturnValue(now*1000);
    try {
      const {provider}=fixture(0);
      await expect(provider.authenticate(`Bearer ${tokenFor(claims({exp:now}))}`)).rejects.toMatchObject({statusCode:401});
      await expect(provider.authenticate(`Bearer ${tokenFor(claims({exp:now+0.25,nbf:now,iat:now-0.25}))}`)).resolves.toMatchObject({subject:claims().sub});
      await expect(provider.authenticate(`Bearer ${tokenFor(claims({nbf:now+0.25}))}`)).rejects.toMatchObject({statusCode:401});
      await expect(provider.authenticate(`Bearer ${tokenFor(claims({iat:now+0.25}))}`)).rejects.toMatchObject({statusCode:401});
    } finally {clock.mockRestore();}
  });

  it("retains the existing thirty-second tolerance with exact expiration boundary checks",async()=>{
    const now=1_800_000_000,clock=vi.spyOn(Date,"now").mockReturnValue(now*1000);
    try {
      const {provider}=fixture();
      await expect(provider.authenticate(`Bearer ${tokenFor(claims({exp:now-29,nbf:now+30,iat:now+30}))}`)).resolves.toMatchObject({subject:claims().sub});
      for(const invalid of [{exp:now-30},{nbf:now+31},{iat:now+31}]) await expect(provider.authenticate(`Bearer ${tokenFor(claims(invalid))}`)).rejects.toMatchObject({statusCode:401});
    } finally {clock.mockRestore();}
  });

  it("does not turn array/object role or assurance values into elevated privileges",async()=>{
    const {provider}=fixture();
    for(const invalid of [
      {app_metadata:{role:["admin"]},aal:["aal2"]},
      {realm_access:{roles:[["admin"],["merchant"]]},acr:[2]},
      {realm_access:{roles:"admin"},aal:{value:"aal2"}},
    ]) await expect(provider.authenticate(`Bearer ${tokenFor(claims(invalid))}`)).resolves.toMatchObject({role:"consumer",assuranceLevel:"aal1"});
    await expect(provider.authenticate(`Bearer ${tokenFor(claims({realm_access:{roles:["merchant"]},acr:2}))}`)).resolves.toMatchObject({role:"merchant",assuranceLevel:"aal2"});
  });

  it("rejects invalid configured clock tolerance instead of disabling expiry comparisons",()=>{
    for(const clockToleranceSeconds of [NaN,Infinity,-1]) {
      expect(()=>createJwtIdentityProvider({issuer,audience,clockToleranceSeconds})).toThrowError(expect.objectContaining({statusCode:503,code:"IDENTITY_CONFIGURATION_INVALID"}));
    }
  });

  it.each(["RS256","EdDSA"] as const)("preserves valid %s verification without a dependency change",async alg=>{
    const pair=alg==="RS256"?generateKeyPairSync("rsa",{modulusLength:2048}):generateKeyPairSync("ed25519");
    const publicJwk={...pair.publicKey.export({format:"jwk"}),kid:`key-${alg}`,alg};
    const prefix=[{alg,kid:publicJwk.kid},claims()].map(value=>Buffer.from(JSON.stringify(value)).toString("base64url")).join(".");
    const signature=sign(alg==="RS256"?"RSA-SHA256":null,Buffer.from(prefix),pair.privateKey).toString("base64url");
    const provider=createJwtIdentityProvider({issuer,audience,fetch:async()=>new Response(JSON.stringify({keys:[publicJwk]}))});
    await expect(provider.authenticate(`Bearer ${prefix}.${signature}`)).resolves.toMatchObject({subject:claims().sub,role:"consumer"});
  });
});
