// @vitest-environment node
import {describe,expect,it,vi} from "vitest";
import {randomUUID} from "node:crypto";
import type {Database} from "../../server/core/database.ts";
import type {IdentityPrincipal} from "../../server/context/account.ts";
import type {AfterSaleRequest} from "../../server/context/after-sales.ts";
import {afterSaleFingerprint,normalizeAfterSaleAction} from "../../server/context/after-sales.ts";
import {permissionsFor,type PlatformRole} from "../../server/context/platform-governance.ts";
import {createAfterSalesService} from "../../server/orchestration/after-sales-service.ts";
import {createPostgresAfterSalesRepository} from "../../server/storage/postgres/after-sales-repository.ts";

const id=randomUUID(),key=randomUUID(),actor=randomUUID();
const principal:IdentityPrincipal={accountId:actor,subject:actor,issuer:"synthetic",email:null,displayName:"Synthetic",avatarUrl:null,role:"admin",assuranceLevel:"aal2",authenticationMethods:[]};
const command={action:"prepare_refund",note:"Original approved refund",evidence:{reference:"synthetic"},logistics:{},approvedAmount:null,idempotencyKey:key};
function setup(configured=false){
  const database:Database={query:async()=>{throw Error("Unexpected SQL");},run:async()=>{throw Error("Unexpected transaction");},health:async()=>{throw Error("Unexpected health");},close:async()=>{throw Error("Unexpected close");}};
  const item:AfterSaleRequest={id,request_no:"AS-SYNTHETIC",order_id:randomUUID(),fulfillment_id:randomUUID(),user_id:randomUUID(),store_id:randomUUID(),request_type:"cancel_refund",status:"refund_processing",requested_amount:100,approved_amount:100,version:3,reason:"Synthetic",created_at:"2026-10-05T00:00:00Z",updated_at:"2026-10-05T00:00:01Z"};
  const repository={...createPostgresAfterSalesRepository(database),ensurePrincipal:vi.fn(async()=>{}),get:vi.fn(async():Promise<AfterSaleRequest|null>=>item),prepareRefund:vi.fn(async()=>item)};
  const roles:PlatformRole[]=["finance_operator"],platform={access:vi.fn(async(userId:string)=>({userId,roles,permissions:permissionsFor(roles),source:"postgres" as const}))};
  const gateway={configured,provider:"stripe" as const,requestRefund:vi.fn(),verifyWebhook:vi.fn()};
  const bridge={prepare:vi.fn(async()=>true)};
  return {repository,platform,gateway,bridge,item,roles,service:createAfterSalesService(repository,gateway,platform,bridge)};
}
describe("generic after-sales refund channel routing",()=>{
  it("connects the existing action to the selected channel without requiring Stripe",async()=>{
    const s=setup();
    const result=await s.service.transition(principal,"platform",id,command,key);
    expect(result).toMatchObject({item:{id,status:"refund_processing",version:3},replayed:null});
    expect(s.bridge.prepare).toHaveBeenCalledWith(principal,id,normalizeAfterSaleAction(command,key));
    expect(s.repository.get).toHaveBeenCalledWith(actor,"platform",id);
    expect(s.repository.prepareRefund).not.toHaveBeenCalled();expect(s.gateway.requestRefund).not.toHaveBeenCalled();
    expect(s.service.refundConfigured).toBe(true);
  });
  it("keeps the existing Stripe path only when the bridge explicitly declines that source",async()=>{
    const s=setup(true);s.bridge.prepare.mockResolvedValue(false);
    await s.service.transition(principal,"platform",id,command,key);
    const input=normalizeAfterSaleAction(command,key),fingerprint=afterSaleFingerprint({id,requested:"platform",...input});
    expect(s.repository.prepareRefund).toHaveBeenCalledWith(actor,id,input,fingerprint);
    expect(s.repository.get).not.toHaveBeenCalled();
  });
  it("still rejects an unavailable fallback channel",async()=>{
    const s=setup();s.bridge.prepare.mockResolvedValue(false);
    await expect(s.service.transition(principal,"platform",id,command,key)).rejects.toMatchObject({code:"REFUND_PROVIDER_NOT_CONFIGURED"});
    expect(s.repository.prepareRefund).not.toHaveBeenCalled();
  });
  it.each(["ALIPAY_WORKER_NOT_READY","ALIPAY_REFUND_BUSINESS_CONFLICT","AFTER_SALE_IDEMPOTENCY_CONFLICT"])("never falls back to another channel after %s",async code=>{
    const s=setup(true),error=Object.assign(Error("Synthetic failure"),{code});s.bridge.prepare.mockRejectedValue(error);
    await expect(s.service.transition(principal,"platform",id,command,key)).rejects.toBe(error);
    expect(s.repository.prepareRefund).not.toHaveBeenCalled();expect(s.repository.get).not.toHaveBeenCalled();
  });
  it("does not replace an uncertain committed action when its authoritative read fails",async()=>{
    const s=setup(true);s.repository.get.mockRejectedValue(Error("Synthetic read unavailable"));
    await expect(s.service.transition(principal,"platform",id,command,key)).rejects.toThrow("Synthetic read unavailable");
    expect(s.bridge.prepare).toHaveBeenCalledTimes(1);expect(s.repository.prepareRefund).not.toHaveBeenCalled();
  });
  it("does not return a success-shaped response for a missing authority",async()=>{
    const s=setup();s.repository.get.mockResolvedValue(null);
    await expect(s.service.transition(principal,"platform",id,command,key)).rejects.toMatchObject({code:"AFTER_SALE_NOT_FOUND"});
    expect(s.repository.prepareRefund).not.toHaveBeenCalled();
  });
  it("rechecks current finance permission before dispatch, including identical replays",async()=>{
    const s=setup();await s.service.transition(principal,"platform",id,command,key);s.roles.splice(0);
    await expect(s.service.transition(principal,"platform",id,command,key)).rejects.toMatchObject({code:"PLATFORM_PERMISSION_DENIED"});
    expect(s.bridge.prepare).toHaveBeenCalledTimes(1);expect(s.platform.access).toHaveBeenCalledTimes(2);
  });
  it.each([{role:"consumer" as const},{assuranceLevel:"aal1" as const}])("does not dispatch a weak platform identity: %j",async override=>{
    const s=setup();await expect(s.service.transition({...principal,...override},"platform",id,command,key)).rejects.toMatchObject({statusCode:403});
    expect(s.bridge.prepare).not.toHaveBeenCalled();
  });
  it("rejects caller-supplied refund amount before channel selection",async()=>{
    const s=setup();await expect(s.service.transition(principal,"platform",id,{...command,approvedAmount:1},key)).rejects.toMatchObject({statusCode:403});
    expect(s.bridge.prepare).not.toHaveBeenCalled();
  });
  it("preserves the old service contract when no bridge is supplied",async()=>{
    const s=setup(true),service=createAfterSalesService(s.repository,s.gateway,s.platform);
    await service.transition(principal,"platform",id,command,key);
    expect(s.repository.prepareRefund).toHaveBeenCalledTimes(1);expect(service.refundConfigured).toBe(true);
  });
});
