import { describe,expect,it } from "vitest";

import { assertAccountEditableStatus,requirePlatformAdmin,type IdentityPrincipal } from "../../server/context/account.ts";
import { createAccountService } from "../../server/orchestration/account-service.ts";
import { createMemoryAccountRepository } from "../../server/storage/memory/account-repository.ts";

const now=Math.floor(Date.now()/1000);
function principal(accountId: string,email: string,role: IdentityPrincipal["role"]="consumer"): IdentityPrincipal {
  return { accountId,subject:accountId,issuer:"https://identity.example.test",email,displayName:email.split("@")[0] || "用户",avatarUrl:null,role,assuranceLevel:role==="admin"?"aal2":"aal1",authenticationMethods:[{ method:"password",timestamp:now }] };
}

describe("account service boundary",()=>{
  it("rejects a second deletion intent while preserving its original request receipt",async()=>{
    const repository=createMemoryAccountRepository();
    const buyer=principal(crypto.randomUUID(),"deletion@example.test");
    await repository.ensureIdentity(buyer);
    const key=crypto.randomUUID();
    const deletion=await repository.requestDeletion(buyer.accountId,key,"original");
    const before=await repository.getCenter(buyer.accountId);
    await expect(repository.requestDeletion(buyer.accountId,crypto.randomUUID(),"new")).rejects.toMatchObject({ statusCode:409,code:"ACCOUNT_DELETION_NOT_REQUESTABLE" });
    await expect(repository.requestDeletion(buyer.accountId,key,"original")).resolves.toEqual(deletion);
    await expect(repository.requestDeletion(buyer.accountId,key,"changed")).rejects.toMatchObject({ code:"ACCOUNT_IDEMPOTENCY_CONFLICT" });
    expect(await repository.getCenter(buyer.accountId)).toEqual(before);
  });

  it("replays old deletion and cancellation receipts without changing the current lifecycle",async()=>{
    const repository=createMemoryAccountRepository();
    const buyer=principal(crypto.randomUUID(),"replay@example.test");
    await repository.ensureIdentity(buyer);
    const requestKey=crypto.randomUUID(),cancelKey=crypto.randomUUID();
    const first=await repository.requestDeletion(buyer.accountId,requestKey,"request");
    const cancelled=await repository.cancelDeletion(buyer.accountId,first.id,1,cancelKey,"cancel");
    await expect(repository.requestDeletion(buyer.accountId,requestKey,"request")).resolves.toEqual(first);
    expect((await repository.getCenter(buyer.accountId)).profile.account_status).toBe("active");
    const next=await repository.requestDeletion(buyer.accountId,crypto.randomUUID(),"next");
    const before=await repository.getCenter(buyer.accountId);
    await expect(repository.cancelDeletion(buyer.accountId,first.id,1,cancelKey,"cancel")).resolves.toEqual(cancelled);
    await expect(repository.cancelDeletion(buyer.accountId,first.id,1,crypto.randomUUID(),"stale")).rejects.toMatchObject({ code:"ACCOUNT_DELETION_NOT_CANCELLABLE" });
    expect(await repository.getCenter(buyer.accountId)).toEqual(before);
    expect(before.deletion?.id).toBe(next.id);
  });

  it("does not cancel another account's scheduled request",async()=>{
    const repository=createMemoryAccountRepository();
    const buyer=principal(crypto.randomUUID(),"owner@example.test"),other=principal(crypto.randomUUID(),"other@example.test");
    await repository.ensureIdentity(buyer);await repository.ensureIdentity(other);
    const deletion=await repository.requestDeletion(buyer.accountId,crypto.randomUUID(),"owner");
    await repository.requestDeletion(other.accountId,crypto.randomUUID(),"other");
    const before=await repository.getCenter(other.accountId);
    await expect(repository.cancelDeletion(other.accountId,deletion.id,1,crypto.randomUUID(),"foreign")).rejects.toMatchObject({ code:"ACCOUNT_DELETION_NOT_CANCELLABLE" });
    expect(await repository.getCenter(other.accountId)).toEqual(before);
  });
  it.each([false,true])("retains current identity-role synchronization for editable memory accounts (cooling off: %s)",async coolingOff=>{
    const repository=createMemoryAccountRepository();
    const buyer=principal(crypto.randomUUID(),"identity@example.test");
    await repository.ensureIdentity(buyer);
    if (coolingOff) await repository.requestDeletion(buyer.accountId,crypto.randomUUID(),"initial-deletion");
    await repository.ensureIdentity({ ...buyer,role:"admin" });
    await expect(repository.requestDeletion(buyer.accountId,crypto.randomUUID(),"new-deletion")).rejects.toMatchObject({ code:"ACCOUNT_DELETION_PRIVILEGED_ACCOUNT" });
    expect((await repository.getCenter(buyer.accountId)).profile.account_status).toBe(coolingOff?"deletion_scheduled":"active");
  });
  it.each(["active","deletion_scheduled"])("allows explicit editing in %s",status=>{
    expect(()=>assertAccountEditableStatus(status)).not.toThrow();
  });

  it.each(["deletion_executing","deleted","unknown","",null,undefined,0,{}])("fails closed for non-editable account state %j",status=>{
    expect(()=>assertAccountEditableStatus(status)).toThrowError(expect.objectContaining({ statusCode:409,code:"ACCOUNT_WRITE_UNAVAILABLE" }));
  });

  it("keeps cooling-off profile and preferences editable with original receipt replay",async()=>{
    const service=createAccountService({...createMemoryAccountRepository(),deletionAvailable:async()=>true});
    const buyer=principal(crypto.randomUUID(),"cooling@example.test");
    await service.requestDeletion(buyer,{ idempotency_key:crypto.randomUUID() });
    const profileInput={ expected_version:1,display_name:"冷静期修改",bio:null,avatar_url:null,idempotency_key:crypto.randomUUID() };
    const preferencesInput={ expected_version:1,auto_save_creations:false,publish_public_by_default:false,personalized_recommendations:false,analytics_consent:true,discoverable_profile:false,idempotency_key:crypto.randomUUID() };
    const profile=await service.updateProfile(buyer,profileInput);
    const preferences=await service.updatePreferences(buyer,preferencesInput);
    expect(profile).toMatchObject({ replayed:false,item:{ version:2,account_status:"deletion_scheduled" } });
    expect(preferences).toMatchObject({ replayed:false,item:{ version:2,analytics_consent:true } });
    await expect(service.updateProfile(buyer,profileInput)).resolves.toEqual({ ...profile,replayed:true });
    await expect(service.updatePreferences(buyer,preferencesInput)).resolves.toEqual({ ...preferences,replayed:true });
    await expect(service.updatePreferences(buyer,{ ...preferencesInput,idempotency_key:crypto.randomUUID() })).rejects.toMatchObject({ code:"ACCOUNT_PREFERENCES_VERSION_CONFLICT" });
  });
  it("isolates account profiles and keeps updates idempotent",async()=>{
    const service=createAccountService({...createMemoryAccountRepository(),deletionAvailable:async()=>true});
    const buyerA=principal("11111111-1111-4111-8111-111111111111","a@example.test");
    const buyerB=principal("22222222-2222-4222-8222-222222222222","b@example.test");
    const key="33333333-3333-4333-8333-333333333333";
    const first=await service.updateProfile(buyerA,{ expected_version:1,display_name:"买家 A",bio:"A 的简介",avatar_url:null,idempotency_key:key }),updated=first.item;
    expect(first.replayed).toBe(false);
    await expect(service.updateProfile(buyerA,{ expected_version:1,display_name:"买家 A",bio:"A 的简介",avatar_url:null,idempotency_key:key })).resolves.toEqual({item:updated,replayed:true});
    await expect(service.updateProfile(buyerA,{ expected_version:1,display_name:"变更载荷",bio:null,avatar_url:null,idempotency_key:key })).rejects.toMatchObject({ statusCode:409,code:"ACCOUNT_IDEMPOTENCY_CONFLICT" });
    await expect(service.getCenter(buyerA)).resolves.toMatchObject({ account_id:buyerA.accountId,profile:{ display_name:"买家 A",bio:"A 的简介" } });
    await expect(service.getCenter(buyerB)).resolves.toMatchObject({ account_id:buyerB.accountId,profile:{ display_name:"b" } });
    expect((await service.getCenter(buyerB)).profile.bio).toBeNull();
  });

  it("requires recent primary authentication and blocks privileged deletion",async()=>{
    const service=createAccountService({...createMemoryAccountRepository(),deletionAvailable:async()=>true});
    const stale={ ...principal("44444444-4444-4444-8444-444444444444","stale@example.test"),authenticationMethods:[{ method:"token_refresh",timestamp:now }] };
    await expect(service.requestExport(stale,{ idempotency_key:"55555555-5555-4555-8555-555555555555" })).rejects.toMatchObject({ code:"ACCOUNT_RECENT_AUTH_REQUIRED" });
    const admin=principal("66666666-6666-4666-8666-666666666666","admin@example.test","admin");
    await expect(service.requestDeletion(admin,{ idempotency_key:"77777777-7777-4777-8777-777777777777" })).rejects.toMatchObject({ code:"ACCOUNT_DELETION_PRIVILEGED_ACCOUNT" });
  });

  it("requires both the protected admin role and AAL2 for platform access",()=>{
    const consumer=principal("88888888-8888-4888-8888-888888888888","buyer@example.test");
    expect(()=>requirePlatformAdmin(consumer)).toThrowError(expect.objectContaining({ code:"PLATFORM_ADMIN_REQUIRED" }));
    const weakAdmin={ ...principal("99999999-9999-4999-8999-999999999999","admin@example.test","admin"),assuranceLevel:"aal1" as const };
    expect(()=>requirePlatformAdmin(weakAdmin)).toThrowError(expect.objectContaining({ code:"AAL2_REQUIRED" }));
    expect(()=>requirePlatformAdmin({ ...weakAdmin,assuranceLevel:"aal2" })).not.toThrow();
  });
});
