import { beforeEach,describe,expect,it,vi } from "vitest";

const {apiRequest,apiRequestWithMetadata}=vi.hoisted(()=>({apiRequest:vi.fn(),apiRequestWithMetadata:vi.fn()}));
vi.mock("../../src/app/services/httpClient",()=>({apiRequest,apiRequestWithMetadata}));

import { updateAdminOrder,updateMerchantOrder } from "../../src/app/features/orders/api";

describe("order operations API receipts",()=>{
  beforeEach(()=>{apiRequest.mockReset();apiRequestWithMetadata.mockReset();});

  it("binds the caller-owned key to both admin transport locations",async()=>{
    const key="92000000-0000-4000-8000-000000000001",input={action:"cancel" as const,note:"明确取消"},order={id:"order/1",status:"cancelled"};
    apiRequestWithMetadata.mockResolvedValue({data:order,idempotencyKey:key,idempotencyReplayed:false});
    await expect(updateAdminOrder("order/1",input,key)).resolves.toBe(order);
    expect(apiRequestWithMetadata).toHaveBeenCalledWith("/api/admin/orders/order%2F1",{method:"PATCH",headers:{"Idempotency-Key":key},body:JSON.stringify({...input,idempotency_key:key})});
  });

  it("binds the caller-owned key to both merchant transport locations",async()=>{
    const key="92000000-0000-4000-8000-000000000002",input={action:"ship" as const,note:"已交承运方",tracking_carrier:"SF",tracking_no:"SF12345"},fulfillment={id:"fulfillment/1",status:"shipped"};
    apiRequestWithMetadata.mockResolvedValue({data:fulfillment,idempotencyKey:key,idempotencyReplayed:true});
    await expect(updateMerchantOrder("fulfillment/1",input,key)).resolves.toBe(fulfillment);
    expect(apiRequestWithMetadata).toHaveBeenCalledWith("/api/merchant/orders/fulfillment%2F1",{method:"PATCH",headers:{"Idempotency-Key":key},body:JSON.stringify({...input,idempotency_key:key})});
  });

  it("fails explicitly for missing, mismatched or malformed receipts",async()=>{
    const key="92000000-0000-4000-8000-000000000003",metadata={data:{id:"order-1",status:"cancelled"}};
    for(const receipt of [{...metadata,idempotencyKey:null,idempotencyReplayed:false},{...metadata,idempotencyKey:"92000000-0000-4000-8000-000000000004",idempotencyReplayed:false},{...metadata,idempotencyKey:key,idempotencyReplayed:null}]){
      apiRequestWithMetadata.mockResolvedValueOnce(receipt);
      await expect(updateAdminOrder("order-1",{action:"cancel",note:"明确取消"},key)).rejects.toThrow("平台订单操作回执无效");
    }
  });
});
