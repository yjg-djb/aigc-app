import { generateKeyPairSync,sign,verify,type KeyObject } from "node:crypto";
import { describe,expect,it,vi } from "vitest";

import { createJwtIdentityProvider } from "../../server/engines/identity-provider.ts";

const issuer="https://identity.example.test",audience="authenticated",kid="verification-key";
const ec=generateKeyPairSync("ec",{namedCurve:"P-256"});
const ec384=generateKeyPairSync("ec",{namedCurve:"P-384"});
const rsa=generateKeyPairSync("rsa",{modulusLength:2048});
const smallRsa=generateKeyPairSync("rsa",{modulusLength:1024});

function publicJwk(key:KeyObject=ec.publicKey,overrides:Record<string,unknown>={}) {
  return {...key.export({format:"jwk"}),kid,alg:"ES256",...overrides};
}
function prefix(alg="ES256",header:Record<string,unknown>={}) {
  return [{alg,kid,...header},{sub:"key-policy-user",iss:issuer,aud:audience,exp:Math.floor(Date.now()/1000)+600}].map(value=>Buffer.from(JSON.stringify(value)).toString("base64url")).join(".");
}
function ecToken(header:Record<string,unknown>={}) {
  const input=prefix("ES256",header);
  return `Bearer ${input}.${sign("sha256",Buffer.from(input),{key:ec.privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url")}`;
}
function providerFor(keys:readonly Record<string,unknown>[]) {
  const fetcher=vi.fn(async()=>new Response(JSON.stringify({keys})));
  return {fetcher,provider:createJwtIdentityProvider({issuer,audience,fetch:fetcher})};
}

describe("identity verification key purpose and algorithm binding",()=>{
  it.each([
    {use:"enc"},{use:null},{use:["sig"]},{key_ops:["sign"]},{key_ops:"verify"},
    {key_ops:["verify","verify"]},{key_ops:["verify","encrypt"]},{key_ops:[["verify"]]},{alg:""},
  ])("does not use a key with incompatible or malformed permissions %#",async metadata=>{
    const {provider}=providerFor([publicJwk(ec.publicKey,metadata)]);
    await expect(provider.authenticate(ecToken())).rejects.toMatchObject({statusCode:401,code:"AUTHENTICATION_REQUIRED"});
  });

  it.each([{}, {use:"sig"}, {key_ops:["verify"]}, {use:"sig",key_ops:["verify"]}, {key_ops:["sign","verify"]}, {alg:undefined}])("preserves an eligible verification key %#",async metadata=>{
    const {provider}=providerFor([publicJwk(ec.publicKey,metadata)]);
    await expect(provider.authenticate(ecToken())).resolves.toMatchObject({subject:"key-policy-user"});
  });

  it("rejects an EC key under RS256 even when the generic Node primitive accepts its signature",async()=>{
    const input=prefix("RS256"),signature=sign("sha256",Buffer.from(input),ec.privateKey);
    expect(verify("RSA-SHA256",Buffer.from(input),ec.publicKey,signature)).toBe(true);
    for(const alg of [undefined,"RS256"]) {
      const {provider}=providerFor([publicJwk(ec.publicKey,{alg})]);
      await expect(provider.authenticate(`Bearer ${input}.${signature.toString("base64url")}`)).rejects.toMatchObject({statusCode:401,code:"AUTHENTICATION_REQUIRED"});
    }
  });

  it("rejects an RSA key under ES256 regardless of generic SHA256 verification",async()=>{
    const input=prefix("ES256"),signature=sign("RSA-SHA256",Buffer.from(input),rsa.privateKey);
    expect(verify("sha256",Buffer.from(input),rsa.publicKey,signature)).toBe(true);
    const {provider}=providerFor([publicJwk(rsa.publicKey,{alg:undefined})]);
    await expect(provider.authenticate(`Bearer ${input}.${signature.toString("base64url")}`)).rejects.toMatchObject({statusCode:401});
  });

  it("rejects P-384 for ES256 even when an ECDSA SHA256 signature is mathematically valid",async()=>{
    const input=prefix(),signature=sign("sha256",Buffer.from(input),{key:ec384.privateKey,dsaEncoding:"ieee-p1363"});
    expect(verify("sha256",Buffer.from(input),{key:ec384.publicKey,dsaEncoding:"ieee-p1363"},signature)).toBe(true);
    const {provider}=providerFor([publicJwk(ec384.publicKey)]);
    await expect(provider.authenticate(`Bearer ${input}.${signature.toString("base64url")}`)).rejects.toMatchObject({statusCode:401});
  });

  it("requires at least a 2048-bit RSA modulus for RS256",async()=>{
    const input=prefix("RS256"),signature=sign("RSA-SHA256",Buffer.from(input),smallRsa.privateKey);
    expect(verify("RSA-SHA256",Buffer.from(input),smallRsa.publicKey,signature)).toBe(true);
    const {provider}=providerFor([publicJwk(smallRsa.publicKey,{alg:"RS256"})]);
    await expect(provider.authenticate(`Bearer ${input}.${signature.toString("base64url")}`)).rejects.toMatchObject({statusCode:401});
  });

  it("fails visibly for ambiguous eligible key IDs instead of choosing the first",async()=>{
    const another=generateKeyPairSync("ec",{namedCurve:"P-256"});
    const {provider}=providerFor([publicJwk(),publicJwk(another.publicKey)]);
    await expect(provider.authenticate(ecToken())).rejects.toMatchObject({statusCode:503,code:"IDENTITY_PROVIDER_UNAVAILABLE"});
  });

  it("selects the sole signature key while ignoring an encryption-only key with the same ID",async()=>{
    const {provider}=providerFor([publicJwk(ec.publicKey,{use:"enc"}),publicJwk(ec.publicKey,{use:"sig"})]);
    await expect(provider.authenticate(ecToken())).resolves.toMatchObject({subject:"key-policy-user"});
  });

  it.each([{kid,alg:"ES256"},{kid,alg:"ES256",kty:"EC",crv:"P-256",x:"bad",y:"bad"}])("maps selected malformed key material %# to a provider error without leaking crypto exceptions",async jwk=>{
    const {provider}=providerFor([jwk]);
    await expect(provider.authenticate(ecToken())).rejects.toMatchObject({statusCode:503,code:"IDENTITY_PROVIDER_UNAVAILABLE",message:"身份签名密钥暂时不可用"});
  });

  it("rejects malformed signature bytes as authentication failure",async()=>{
    const {provider}=providerFor([publicJwk()]);
    await expect(provider.authenticate(`Bearer ${prefix()}.AA`)).rejects.toMatchObject({statusCode:401,code:"AUTHENTICATION_REQUIRED"});
  });

  it("uses only the configured key endpoint and embedded public material",async()=>{
    const {provider,fetcher}=providerFor([publicJwk(ec.publicKey,{x5u:"https://untrusted.example.invalid/key"})]);
    await expect(provider.authenticate(ecToken({jku:"https://untrusted.example.invalid/jwks"}))).resolves.toMatchObject({subject:"key-policy-user"});
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(`${issuer}/.well-known/jwks.json`,expect.objectContaining({headers:{Accept:"application/json"}}));
  });

  it("preserves the existing EdDSA family for a valid Ed448 public key",async()=>{
    const pair=generateKeyPairSync("ed448"),input=prefix("EdDSA");
    const signature=sign(null,Buffer.from(input),pair.privateKey);
    const {provider}=providerFor([publicJwk(pair.publicKey,{alg:"EdDSA",key_ops:["verify"]})]);
    await expect(provider.authenticate(`Bearer ${input}.${signature.toString("base64url")}`)).resolves.toMatchObject({subject:"key-policy-user"});
  });
});
