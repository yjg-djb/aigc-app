import { generateKeyPairSync,sign } from "node:crypto";
import { describe,expect,it } from "vitest";

import { createJwtIdentityProvider } from "../../server/engines/identity-provider.ts";

const pair=generateKeyPairSync("ec",{namedCurve:"P-256"});
const issuer="https://identity.example.test",audience="authenticated",kid="profile-claims";
const provider=createJwtIdentityProvider({issuer,audience,fetch:async()=>new Response(JSON.stringify({keys:[{...pair.publicKey.export({format:"jwk"}),kid,alg:"ES256"}]}))});
function authenticate(profile:Record<string,unknown>) {
  const input=[{alg:"ES256",kid},{iss:issuer,aud:audience,sub:"profile-user",exp:Math.floor(Date.now()/1000)+600,...profile}].map(value=>Buffer.from(JSON.stringify(value)).toString("base64url")).join(".");
  const signature=sign("sha256",Buffer.from(input),{key:pair.privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
  return provider.authenticate(`Bearer ${input}.${signature}`);
}

describe("identity display claims are optional text, never coerced",()=>{
  it.each([42,true,[],{},["other@example.test"],{split:"invalid"},null])("ignores malformed email %# without a projection exception",async email=>{
    await expect(authenticate({email})).resolves.toMatchObject({email:null,displayName:"用户",avatarUrl:null,role:"consumer"});
  });

  it.each([42,true,[],{},null])("ignores malformed display and image fields %#",async value=>{
    await expect(authenticate({email:"owner@example.test",name:value,preferred_username:value,picture:value,user_metadata:{display_name:value,full_name:value,avatar_url:value}})).resolves.toMatchObject({email:"owner@example.test",displayName:"owner",avatarUrl:null});
  });

  it.each([false,42,"metadata",[],null])("handles malformed metadata containers %#",async user_metadata=>{
    await expect(authenticate({user_metadata,name:"Verified name",picture:"https://images.example.test/avatar"})).resolves.toMatchObject({displayName:"Verified name",avatarUrl:"https://images.example.test/avatar"});
  });

  it("preserves valid precedence and existing length budgets",async()=>{
    await expect(authenticate({email:"e".repeat(400),name:"later",picture:"later",user_metadata:{display_name:"n".repeat(50),full_name:"later",avatar_url:"a".repeat(2200)}})).resolves.toMatchObject({email:"e".repeat(320),displayName:"n".repeat(40),avatarUrl:"a".repeat(2048)});
  });

  it("uses the next text claim when a higher-priority optional claim is malformed",async()=>{
    await expect(authenticate({name:"later",picture:"https://images.example.test/avatar",user_metadata:{display_name:{toString:"invalid"},full_name:"Full name",avatar_url:{}}})).resolves.toMatchObject({displayName:"Full name",avatarUrl:"https://images.example.test/avatar"});
  });
});


describe("phone sign-in identifiers are not public nicknames",()=>{
  it.each(["+8613800000000","13800000000","86 138 0000 0000","+86 (138) 0000-0000","+1 (202) 555-0100"])("does not expose phone username %s",async phone=>{
    const principal=await authenticate({preferred_username:phone});
    expect(principal).toMatchObject({displayName:"用户",subject:"profile-user",role:"consumer"});
    const sameIdentity=await authenticate({preferred_username:"ordinary-name"});
    expect(principal.accountId).toBe(sameIdentity.accountId);
  });

  it("rejects identity mappings that repeat the phone in every name claim",async()=>{
    const phone="+8613800000000";
    await expect(authenticate({preferred_username:phone,name:phone,user_metadata:{display_name:phone,full_name:phone}}))
      .resolves.toMatchObject({displayName:"用户"});
  });

  it("uses a valid next name without replacing it with the phone login",async()=>{
    await expect(authenticate({preferred_username:"+8613800000000",name:"设计爱好者",user_metadata:{display_name:"+8613800000000"}}))
      .resolves.toMatchObject({displayName:"设计爱好者"});
  });

  it("keeps ordinary names, login authentication and email separate",async()=>{
    await expect(authenticate({preferred_username:"creator_123",email:"owner@example.test"}))
      .resolves.toMatchObject({displayName:"creator_123",email:"owner@example.test"});
    await expect(authenticate({preferred_username:"+8613800000000",email:"owner@example.test"}))
      .resolves.toMatchObject({displayName:"owner",email:"owner@example.test"});
    await expect(authenticate({email:"13800000000@example.test"}))
      .resolves.toMatchObject({displayName:"用户",email:"13800000000@example.test"});
  });
});
