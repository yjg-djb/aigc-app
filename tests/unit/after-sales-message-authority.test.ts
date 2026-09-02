import { describe,expect,it,vi } from "vitest";

import { createAfterSalesRoutes } from "../../server/api/routes/after-sales-routes.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";

const accountId="a7300000-0000-4000-8000-000000000011",requestId="a7300000-0000-4000-8000-000000000012",messageId="a7300000-0000-4000-8000-000000000013",key="a7300000-0000-4000-8000-000000000014";
const principal={accountId,subject:"consumer",issuer:"test",email:null,displayName:"Consumer",avatarUrl:null,role:"consumer" as const,assuranceLevel:"aal1" as const,authenticationMethods:[]};
const message={id:messageId,request_id:requestId,sender_role:"consumer",audience:"participants",body:"请核对纯文本证据",attachments:[],created_at:"2026-09-03T00:00:00.123456Z"};

describe("after-sales message authority",()=>{
  it("routes exact reads and publishes the caller-owned send receipt",async()=>{
    const getMessage=vi.fn().mockResolvedValue(message),createMessage=vi.fn().mockResolvedValue({item:message,replayed:false}),send=vi.fn(),setHeader=vi.fn(),route=createAfterSalesRoutes({service:{getMessage,createMessage} as never,authenticate:vi.fn().mockResolvedValue(principal),readJsonBody:vi.fn().mockResolvedValue({body:message.body,idempotency_key:key}),send});
    await expect(route({req:{method:"GET",headers:{}} as never,res:{setHeader} as never,url:new URL(`https://api.example.test/api/after-sales/${requestId}/messages/${messageId}`)})).resolves.toBe(true);
    await expect(route({req:{method:"POST",headers:{"idempotency-key":key}} as never,res:{setHeader} as never,url:new URL(`https://api.example.test/api/after-sales/${requestId}/messages`)})).resolves.toBe(true);
    expect(getMessage).toHaveBeenCalledWith(principal,"consumer",requestId,messageId);
    expect(createMessage).toHaveBeenCalledWith(principal,"consumer",requestId,expect.anything(),key);
    expect(setHeader.mock.calls).toEqual([["X-Idempotency-Key",key],["X-Idempotency-Replayed","false"]]);
    expect(send.mock.calls.map(call=>call[1])).toEqual([200,201]);
  });

  it("fails closed on a different key, attachments, or inaccessible exact message",async()=>{
    const getMessage=vi.fn().mockResolvedValueOnce(message).mockResolvedValueOnce(null),createMessage=vi.fn(),repository={ensurePrincipal:vi.fn(),getMessage,createMessage},service=createAfterSalesService(repository as never,{configured:false} as never),body={body:message.body,audience:"participants",attachments:[],idempotency_key:key};
    await expect(service.createMessage(principal,"consumer",requestId,body,"a7300000-0000-4000-8000-000000000099")).rejects.toMatchObject({code:"AFTER_SALE_IDEMPOTENCY_KEY_MISMATCH"});
    await expect(service.createMessage(principal,"consumer",requestId,{...body,attachments:[{storage_key:"after-sales/unverified"}]},key)).rejects.toMatchObject({code:"AFTER_SALE_MESSAGE_ATTACHMENTS_DISABLED"});
    await expect(service.getMessage(principal,"consumer",requestId,messageId)).resolves.toEqual(message);
    await expect(service.getMessage(principal,"consumer",requestId,messageId)).rejects.toMatchObject({statusCode:404,code:"AFTER_SALE_MESSAGE_NOT_FOUND"});
    expect(createMessage).not.toHaveBeenCalled();
  });
});
