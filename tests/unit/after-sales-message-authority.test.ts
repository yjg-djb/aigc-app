import { describe,expect,it,vi } from "vitest";

import { createAfterSalesRoutes } from "../../server/api/routes/after-sales-routes.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";

const accountId="a7300000-0000-4000-8000-000000000011",requestId="a7300000-0000-4000-8000-000000000012",messageId="a7300000-0000-4000-8000-000000000013",key="a7300000-0000-4000-8000-000000000014";
const principal={accountId,subject:"consumer",issuer:"test",email:null,displayName:"Consumer",avatarUrl:null,role:"consumer" as const,assuranceLevel:"aal1" as const,authenticationMethods:[]};
const message={id:messageId,request_id:requestId,sender_role:"consumer",audience:"participants",body:"请核对纯文本证据",attachments:[],created_at:"2026-09-03T00:00:00.123456Z"};

describe("after-sales message authority",()=>{
  it("routes exact reads and publishes the caller-owned send receipt",async()=>{
    const readState={request_id:requestId,last_read_message_id:messageId,last_read_message_created_at:message.created_at},getMessage=vi.fn().mockResolvedValue(message),createMessage=vi.fn().mockResolvedValue({item:message,replayed:false}),getReadState=vi.fn().mockResolvedValue(readState),markRead=vi.fn().mockResolvedValue({item:readState,replayed:false}),send=vi.fn(),setHeader=vi.fn(),route=createAfterSalesRoutes({service:{getMessage,createMessage,getReadState,markRead} as never,authenticate:vi.fn().mockResolvedValue(principal),readJsonBody:vi.fn().mockResolvedValue({body:message.body,message_id:messageId,idempotency_key:key}),send});
    await expect(route({req:{method:"GET",headers:{}} as never,res:{setHeader} as never,url:new URL(`https://api.example.test/api/after-sales/${requestId}/messages/${messageId}`)})).resolves.toBe(true);
    await expect(route({req:{method:"POST",headers:{"idempotency-key":key}} as never,res:{setHeader} as never,url:new URL(`https://api.example.test/api/after-sales/${requestId}/messages`)})).resolves.toBe(true);
    await expect(route({req:{method:"GET",headers:{}} as never,res:{setHeader} as never,url:new URL(`https://api.example.test/api/after-sales/${requestId}/messages/read`)})).resolves.toBe(true);
    await expect(route({req:{method:"PATCH",headers:{"idempotency-key":key}} as never,res:{setHeader} as never,url:new URL(`https://api.example.test/api/after-sales/${requestId}/messages/read`)})).resolves.toBe(true);
    expect(getMessage).toHaveBeenCalledWith(principal,"consumer",requestId,messageId);
    expect(createMessage).toHaveBeenCalledWith(principal,"consumer",requestId,expect.anything(),key);
    expect(getReadState).toHaveBeenCalledWith(principal,"consumer",requestId);
    expect(markRead).toHaveBeenCalledWith(principal,"consumer",requestId,expect.anything(),key);
    expect(setHeader.mock.calls).toEqual([["X-Idempotency-Key",key],["X-Idempotency-Replayed","false"],["X-Idempotency-Key",key],["X-Idempotency-Replayed","false"]]);
    expect(send.mock.calls.map(call=>call[1])).toEqual([200,201,200,200]);
  });

  it("fails closed on a different key, attachments, or inaccessible exact message",async()=>{
    const getMessage=vi.fn().mockResolvedValueOnce(message).mockResolvedValueOnce(null),createMessage=vi.fn(),repository={ensurePrincipal:vi.fn(),getMessage,createMessage},service=createAfterSalesService(repository as never,{configured:false} as never),body={body:message.body,audience:"participants",attachments:[],idempotency_key:key};
    await expect(service.createMessage(principal,"consumer",requestId,body,"a7300000-0000-4000-8000-000000000099")).rejects.toMatchObject({code:"AFTER_SALE_IDEMPOTENCY_KEY_MISMATCH"});
    await expect(service.createMessage(principal,"consumer",requestId,{...body,attachments:[{storage_key:"after-sales/unverified"}]},key)).rejects.toMatchObject({code:"AFTER_SALE_MESSAGE_ATTACHMENTS_DISABLED"});
    await expect(service.getMessage(principal,"consumer",requestId,messageId)).resolves.toEqual(message);
    await expect(service.getMessage(principal,"consumer",requestId,messageId)).rejects.toMatchObject({statusCode:404,code:"AFTER_SALE_MESSAGE_NOT_FOUND"});
    expect(createMessage).not.toHaveBeenCalled();
  });

  it("requires an exact read target and returns non-disclosing read authority",async()=>{
    const readState={request_id:requestId,last_read_message_id:messageId,last_read_message_created_at:message.created_at},getReadState=vi.fn().mockResolvedValueOnce(readState).mockResolvedValueOnce(null),markRead=vi.fn(),repository={ensurePrincipal:vi.fn(),getReadState,markRead},service=createAfterSalesService(repository as never,{configured:false} as never),body={message_id:messageId,idempotency_key:key};
    await expect(service.markRead(principal,"consumer",requestId,body,"a7300000-0000-4000-8000-000000000099")).rejects.toMatchObject({code:"AFTER_SALE_IDEMPOTENCY_KEY_MISMATCH"});
    await expect(service.getReadState(principal,"consumer",requestId)).resolves.toEqual(readState);
    await expect(service.getReadState(principal,"consumer",requestId)).rejects.toMatchObject({statusCode:404,code:"AFTER_SALE_NOT_FOUND"});
    expect(markRead).not.toHaveBeenCalled();
  });
});
