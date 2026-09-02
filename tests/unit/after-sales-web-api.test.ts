import { beforeEach,describe,expect,it,vi } from "vitest";

const {request,requestWithMetadata}=vi.hoisted(()=>({request:vi.fn(),requestWithMetadata:vi.fn()}));
vi.mock("../../src/app/services/httpClient",()=>({apiRequest:request,apiRequestWithMetadata:requestWithMetadata}));

import { createAfterSale,createAfterSaleMessage,getAfterSaleMessageReadState,listAfterSaleMessagesPage,listAfterSalesPage,markAfterSaleMessagesRead } from "../../src/app/features/after-sales/api";

const id="a4300000-0000-4000-8000-000000000011",orderId="a4300000-0000-4000-8000-000000000012",fulfillmentId="a4300000-0000-4000-8000-000000000013",key="a4300000-0000-4000-8000-000000000014";
const raw={id,request_no:"AS-WEB-1",order_id:orderId,fulfillment_id:fulfillmentId,user_id:"private",store_id:"private",request_type:"refund_only",status:"pending_merchant",reason:"服务端权威原因",requested_amount:88,approved_amount:null,version:1,created_at:"2026-09-03T00:00:00.123456Z",updated_at:"2026-09-03T00:00:00.123456Z",response_due_at:null,store_name:"权威店铺",fulfillment_status:"paid",after_sale_events:[{actor_id:"private"}]};
const messageId="a4300000-0000-4000-8000-000000000015",rawMessage={id:messageId,request_id:id,sender_id:"private",sender_role:"consumer",audience:"participants",body:"请核对纯文本证据",attachments:[],source_event_key:"private",created_at:"2026-09-03T00:00:01.123456Z"};
const readState={request_id:id,last_read_message_id:messageId,last_read_message_created_at:rawMessage.created_at};

describe("Web after-sales API authority",()=>{
  beforeEach(()=>{request.mockReset();requestWithMetadata.mockReset();});

  it("decodes a bounded page into the minimal client projection",async()=>{
    request.mockResolvedValue({items:[raw],next_cursor:"cursor-1"});
    const page=await listAfterSalesPage("consumer",{orderId,limit:20});
    expect(request).toHaveBeenCalledWith(`/api/after-sales?limit=20&orderId=${orderId}`);
    expect(page.items[0]).not.toHaveProperty("user_id");
    expect(page.items[0]).not.toHaveProperty("after_sale_events");
    expect(page.next_cursor).toBe("cursor-1");
    request.mockResolvedValue({items:Array.from({length:21},()=>raw),next_cursor:null});
    await expect(listAfterSalesPage("consumer",{limit:20})).rejects.toThrow("分页回执无效");
  });

  it("verifies the write receipt and exact authority before returning success",async()=>{
    requestWithMetadata.mockResolvedValue({data:raw,requestId:"trace-1",idempotencyKey:key,idempotencyReplayed:false});
    request.mockResolvedValue({...raw,version:2,status:"pending_merchant"});
    await expect(createAfterSale({fulfillmentId,requestType:"refund_only",reasonCode:"other",reason:"服务端权威原因",evidence:{}},key)).resolves.toMatchObject({id,version:2});
    expect(requestWithMetadata).toHaveBeenCalledWith("/api/after-sales",expect.objectContaining({method:"POST",headers:{"Idempotency-Key":key}}));
    expect(request).toHaveBeenCalledWith(`/api/after-sales/${id}`);
    requestWithMetadata.mockResolvedValue({data:raw,requestId:"trace-2",idempotencyKey:"a4300000-0000-4000-8000-000000000099",idempotencyReplayed:false});
    await expect(createAfterSale({fulfillmentId,requestType:"refund_only",reasonCode:"other",reason:"服务端权威原因",evidence:{}},key)).rejects.toThrow("幂等回执");
  });

  it("decodes minimal messages and confirms a send through receipt plus exact read",async()=>{
    request.mockResolvedValueOnce({items:[rawMessage],next_cursor:null});
    const page=await listAfterSaleMessagesPage("consumer",id,{limit:20});
    expect(page).toEqual({items:[{id:messageId,request_id:id,sender_role:"consumer",audience:"participants",body:"请核对纯文本证据",attachments:[],created_at:rawMessage.created_at}],next_cursor:null});
    expect(JSON.stringify(page.items)).not.toContain("source_event_key");
    requestWithMetadata.mockResolvedValue({data:rawMessage,requestId:"trace-message",idempotencyKey:key,idempotencyReplayed:false});
    request.mockResolvedValueOnce(rawMessage);
    await expect(createAfterSaleMessage(id,"  请核对纯文本证据  ",key)).resolves.toMatchObject({id:messageId,request_id:id,body:"请核对纯文本证据"});
    expect(requestWithMetadata).toHaveBeenCalledWith(`/api/after-sales/${id}/messages`,expect.objectContaining({method:"POST",headers:{"Idempotency-Key":key}}));
    expect(request).toHaveBeenLastCalledWith(`/api/after-sales/${id}/messages/${messageId}`);
  });

  it("marks one exact visible target only after receipt and read-state authority",async()=>{
    request.mockResolvedValueOnce({request_id:id,last_read_message_id:null,last_read_message_created_at:null});
    await expect(getAfterSaleMessageReadState("consumer",id)).resolves.toEqual({request_id:id,last_read_message_id:null,last_read_message_created_at:null});
    requestWithMetadata.mockResolvedValue({data:readState,requestId:"trace-read",idempotencyKey:key,idempotencyReplayed:false});
    request.mockResolvedValueOnce(readState);
    await expect(markAfterSaleMessagesRead(id,messageId,key)).resolves.toEqual(readState);
    expect(requestWithMetadata).toHaveBeenCalledWith(`/api/after-sales/${id}/messages/read`,expect.objectContaining({method:"PATCH",headers:{"Idempotency-Key":key},body:JSON.stringify({message_id:messageId,idempotency_key:key})}));
    expect(request).toHaveBeenLastCalledWith(`/api/after-sales/${id}/messages/read`);
    requestWithMetadata.mockResolvedValue({data:readState,requestId:"trace-read-missing",idempotencyKey:null,idempotencyReplayed:null});
    await expect(markAfterSaleMessagesRead(id,messageId,key)).rejects.toThrow("幂等回执");
  });
});
