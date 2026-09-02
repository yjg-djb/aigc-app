import { describe,expect,it,vi } from "vitest";

import { createAfterSalesRoutes } from "../../server/api/routes/after-sales-routes.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";

const accountId="a3300000-0000-4000-8000-000000000011",requestId="a3300000-0000-4000-8000-000000000012",fulfillmentId="a3300000-0000-4000-8000-000000000013",key="a3300000-0000-4000-8000-000000000014";
const principal={accountId,subject:"consumer",issuer:"test",email:null,displayName:"Consumer",avatarUrl:null,role:"consumer" as const,assuranceLevel:"aal1" as const,authenticationMethods:[]};
const item={id:requestId,request_no:"AS-EXACT-1",order_id:"a3300000-0000-4000-8000-000000000015",fulfillment_id:fulfillmentId,user_id:accountId,store_id:"a3300000-0000-4000-8000-000000000016",request_type:"refund_only",status:"pending_merchant",reason:"需要权威复核",requested_amount:100,approved_amount:null,version:1,created_at:"2026-09-03T00:00:00.000000Z",updated_at:"2026-09-03T00:00:00.000000Z"};

describe("consumer after-sales HTTP authority",()=>{
  it("routes exact reads and publishes verifiable fresh/replay mutation headers",async()=>{
    const get=vi.fn().mockResolvedValue(item),create=vi.fn().mockResolvedValue({item,replayed:false}),transition=vi.fn().mockResolvedValue({item:{...item,status:"withdrawn"},replayed:true}),send=vi.fn(),setHeader=vi.fn(),readJsonBody=vi.fn().mockResolvedValue({idempotency_key:key}),route=createAfterSalesRoutes({service:{get,create,transition} as never,authenticate:vi.fn().mockResolvedValue(principal),readJsonBody,send});
    await expect(route({req:{method:"GET",headers:{}} as never,res:{setHeader} as never,url:new URL(`https://api.example.test/api/after-sales/${requestId}`)})).resolves.toBe(true);
    await expect(route({req:{method:"POST",headers:{"idempotency-key":key}} as never,res:{setHeader} as never,url:new URL("https://api.example.test/api/after-sales")})).resolves.toBe(true);
    await expect(route({req:{method:"POST",headers:{"idempotency-key":key}} as never,res:{setHeader} as never,url:new URL(`https://api.example.test/api/after-sales/${requestId}/actions`)})).resolves.toBe(true);
    expect(get).toHaveBeenCalledWith(principal,"consumer",requestId);
    expect(create).toHaveBeenCalledWith(principal,expect.anything(),key);
    expect(transition).toHaveBeenCalledWith(principal,"consumer",requestId,expect.anything(),key);
    expect(setHeader.mock.calls).toEqual([["X-Idempotency-Key",key],["X-Idempotency-Replayed","false"],["X-Idempotency-Key",key],["X-Idempotency-Replayed","true"]]);
    expect(send.mock.calls.map(call=>call[1])).toEqual([200,201,200]);
  });

  it("rejects a different transport key and keeps exact reads account scoped",async()=>{
    const get=vi.fn().mockResolvedValueOnce(item).mockResolvedValueOnce(null),create=vi.fn(),transition=vi.fn(),repository={ensurePrincipal:vi.fn(),get,create,transition},service=createAfterSalesService(repository as never,{configured:false} as never),body={fulfillmentId,requestType:"refund_only",reasonCode:"other",reason:"需要权威复核",evidence:{},idempotencyKey:key};
    await expect(service.create(principal,body,"a3300000-0000-4000-8000-000000000099")).rejects.toMatchObject({code:"AFTER_SALE_IDEMPOTENCY_KEY_MISMATCH"});
    expect(create).not.toHaveBeenCalled();
    const exact=await service.get(principal,"consumer",requestId);
    expect(exact).toMatchObject({id:requestId,order_id:item.order_id,status:"pending_merchant"});
    expect(exact).not.toHaveProperty("user_id");
    expect(exact).not.toHaveProperty("store_id");
    await expect(service.get(principal,"consumer",requestId)).rejects.toMatchObject({statusCode:404,code:"AFTER_SALE_NOT_FOUND"});
    expect(get).toHaveBeenNthCalledWith(1,accountId,"consumer",requestId);
  });
});
