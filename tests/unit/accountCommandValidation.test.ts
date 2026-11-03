import { describe,expect,it,vi } from "vitest";

import { normalizeAccountProfileInput,type IdentityPrincipal } from "../../server/context/account.ts";
import { createAccountService } from "../../server/orchestration/account-service.ts";
import { createMemoryAccountRepository } from "../../server/storage/memory/account-repository.ts";

function principal():IdentityPrincipal {
  const accountId=crypto.randomUUID();
  return { accountId,subject:accountId,issuer:"https://identity.example.test",email:null,displayName:"版本测试",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[{method:"password",timestamp:Math.floor(Date.now()/1000)}] };
}

function body(expectedVersion:unknown):Record<string,unknown> {
  return { expected_version:expectedVersion,display_name:"原始昵称",bio:null,avatar_url:null,idempotency_key:crypto.randomUUID(),
    auto_save_creations:false,publish_public_by_default:false,personalized_recommendations:false,analytics_consent:false,discoverable_profile:false };
}

describe("account command validation before identity synchronization",()=>{
  it.each([undefined,null,0,-1,1.5,"1",true,NaN,Infinity,Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER+1,{}])("rejects version %j for all versioned commands without creating an account",async version=>{
    const repository=createMemoryAccountRepository(),service=createAccountService(repository,{ deletionAvailable:()=>true }),buyer=principal();
    const synchronize=vi.spyOn(repository,"ensureIdentity");
    await expect(service.updateProfile(buyer,body(version))).rejects.toMatchObject({ statusCode:400,code:"ACCOUNT_VERSION_INVALID" });
    await expect(service.updatePreferences(buyer,body(version))).rejects.toMatchObject({ statusCode:400,code:"ACCOUNT_VERSION_INVALID" });
    await expect(service.cancelDeletion(buyer,crypto.randomUUID(),body(version))).rejects.toMatchObject({ statusCode:400,code:"ACCOUNT_VERSION_INVALID" });
    expect(synchronize).not.toHaveBeenCalled();
    await expect(repository.getCenter(buyer.accountId)).rejects.toMatchObject({ code:"ACCOUNT_PROFILE_NOT_FOUND" });
  });

  it("rejects malformed identifiers before identity synchronization across rights commands",async()=>{
    const repository=createMemoryAccountRepository(),service=createAccountService(repository,{ deletionAvailable:()=>true }),buyer=principal();
    const synchronize=vi.spyOn(repository,"ensureIdentity");
    await expect(service.requestExport(buyer,{idempotency_key:"invalid"})).rejects.toMatchObject({code:"ACCOUNT_ID_INVALID"});
    await expect(service.downloadExport(buyer,"invalid")).rejects.toMatchObject({code:"ACCOUNT_ID_INVALID"});
    await expect(service.requestDeletion(buyer,{idempotency_key:"invalid"})).rejects.toMatchObject({code:"ACCOUNT_ID_INVALID"});
    await expect(service.cancelDeletion(buyer,"invalid",body(1))).rejects.toMatchObject({code:"ACCOUNT_ID_INVALID"});
    await expect(service.cancelDeletion(buyer,crypto.randomUUID(),{...body(1),idempotency_key:"invalid"})).rejects.toMatchObject({code:"ACCOUNT_ID_INVALID"});
    expect(synchronize).not.toHaveBeenCalled();
  });

  it("preserves the last incrementable safe integer without rounding or implicit conversion",()=>{
    expect(normalizeAccountProfileInput(body(Number.MAX_SAFE_INTEGER-1)).expected_version).toBe(Number.MAX_SAFE_INTEGER-1);
    expect(normalizeAccountProfileInput(body(1)).expected_version).toBe(1);
  });

  it.each(["profile","preferences"] as const)("captures normalized %s intent before asynchronous identity preparation",async kind=>{
    const repository=createMemoryAccountRepository(),service=createAccountService(repository,{ deletionAvailable:()=>true }),buyer=principal();
    const originalEnsure=repository.ensureIdentity.bind(repository);
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    vi.spyOn(repository,"ensureIdentity").mockImplementation(async identity=>{await gate;await originalEnsure(identity);});
    const input=body(1),originalKey=input.idempotency_key;
    const writing=kind==="profile"?service.updateProfile(buyer,input):service.updatePreferences(buyer,input);
    input.expected_version=9;input.idempotency_key=crypto.randomUUID();input.display_name="后来修改";input.auto_save_creations=true;
    release();
    const result=await writing;
    expect(result).toMatchObject({replayed:false,item:{version:2}});
    const center=await repository.getCenter(buyer.accountId);
    if(kind==="profile") expect(center.profile.display_name).toBe("原始昵称");
    else expect(center.preferences.auto_save_creations).toBe(false);
    const retry={...body(1),idempotency_key:originalKey};
    await expect(kind==="profile"?service.updateProfile(buyer,retry):service.updatePreferences(buyer,retry)).resolves.toEqual({...result,replayed:true});
  });

  it("canonicalizes a cancellation request ID consistently for its original-key replay",async()=>{
    const repository=createMemoryAccountRepository(),service=createAccountService(repository,{ deletionAvailable:()=>true }),buyer=principal();
    const deletion=await service.requestDeletion(buyer,{idempotency_key:crypto.randomUUID()});
    const input=body(1);
    const first=await service.cancelDeletion(buyer,deletion.id.toUpperCase(),input);
    await expect(service.cancelDeletion(buyer,deletion.id.toLowerCase(),input)).resolves.toEqual(first);
    expect((await service.getCenter(buyer)).profile.account_status).toBe("active");
  });
});
