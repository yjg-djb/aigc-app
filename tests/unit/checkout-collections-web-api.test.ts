import { beforeEach,describe,expect,it,vi } from "vitest";

const {request,requestWithMetadata}=vi.hoisted(()=>({request:vi.fn(),requestWithMetadata:vi.fn()}));
vi.mock("../../src/app/services/httpClient",()=>({
  apiRequest:request,
  apiRequestWithMetadata:requestWithMetadata,
  ApiRequestError:class ApiRequestError extends Error{status:number;code:string|null;traceId:string|null;constructor(message:string,status:number,code:string|null=null,traceId:string|null=null){super(message);this.status=status;this.code=code;this.traceId=traceId;}},
}));

import { createAddress,deleteAddress,listAddresses,updateAddress } from "../../src/app/features/addresses/api";
import { addCartItem,listCartSnapshot,removeCartItem } from "../../src/app/features/cart/api";

const addressId="91000000-0000-4000-8000-000000000001",cartId="92000000-0000-4000-8000-000000000001",productId="93000000-0000-4000-8000-000000000001",priceVersion="94000000-0000-4000-8000-000000000001",cartVersion="95000000-0000-4000-8000-000000000001",key="96000000-0000-4000-8000-000000000001",timestamp="2026-09-02T03:00:00.000001Z";
const address={id:addressId,recipient:"张三",phone:"13800000000",province:"上海市",city:"上海市",district:"徐汇区",detail:"测试路 1 号",is_default:true,created_at:timestamp,updated_at:timestamp};
const addressInput={recipient:address.recipient,phone:address.phone,province:address.province,city:address.city,district:address.district,detail:address.detail,is_default:address.is_default,created_at:address.created_at,updated_at:address.updated_at};
const cart={id:cartId,product_id:productId,variant_id:null,quantity:1,customization:{},products:{id:productId,name:"测试商品",cover_url:null,base_price:100,currency:"CNY",price_version:priceVersion},created_at:timestamp,updated_at:timestamp};

describe("Web checkout collection authority",()=>{
  beforeEach(()=>{request.mockReset();requestWithMetadata.mockReset();});

  it("requires explicit bounded address and atomic cart collection metadata",async()=>{
    requestWithMetadata
      .mockResolvedValueOnce({data:{items:[address],item_limit:20},status:200,requestId:"address-read"})
      .mockResolvedValueOnce({data:{items:[cart],cart_version:cartVersion,item_limit:50},status:200,requestId:"cart-read"});
    await expect(listAddresses()).resolves.toEqual([address]);
    await expect(listCartSnapshot()).resolves.toEqual({items:[cart],version:cartVersion,requestId:"cart-read"});
    requestWithMetadata.mockResolvedValueOnce({data:{items:[],item_limit:21},status:200,requestId:"address-invalid"});
    await expect(listAddresses()).rejects.toThrow("集合回执无效");
  });

  it("requires mutation receipts and exact owned rereads for address and cart writes",async()=>{
    requestWithMetadata
      .mockResolvedValueOnce({data:address,status:201,requestId:"address-write",idempotencyKey:key,idempotencyReplayed:false})
      .mockResolvedValueOnce({data:address,status:200,requestId:"address-authority"});
    await expect(createAddress(addressInput,key)).resolves.toEqual({address,receipt:{idempotencyKey:key,replayed:false,requestId:"address-write"},authorityRequestId:"address-authority"});
    expect(requestWithMetadata).toHaveBeenLastCalledWith(`/api/addresses/${addressId}`);
    requestWithMetadata
      .mockResolvedValueOnce({data:{...cart,products:undefined},status:200,requestId:"cart-write",idempotencyKey:key,idempotencyReplayed:true})
      .mockResolvedValueOnce({data:cart,status:200,requestId:"cart-authority"});
    await expect(addCartItem({productId,quantity:1},key)).resolves.toEqual({item:cart,receipt:{idempotencyKey:key,replayed:true,requestId:"cart-write"},authorityRequestId:"cart-authority"});
    expect(requestWithMetadata).toHaveBeenLastCalledWith(`/api/cart/${cartId}`);
    requestWithMetadata.mockResolvedValueOnce({data:cart,status:201,requestId:"cart-write",idempotencyKey:null,idempotencyReplayed:null});
    await expect(addCartItem({productId,quantity:1},key)).rejects.toThrow("幂等回执");
  });

  it("verifies address updates and deletions with exact authority evidence",async()=>{
    const updated={...address,detail:"测试路 2 号",updated_at:"2026-09-02T03:01:00.000002Z"},updatedInput={...addressInput,detail:updated.detail,updated_at:updated.updated_at};
    requestWithMetadata
      .mockResolvedValueOnce({data:updated,status:200,requestId:"address-update",idempotencyKey:key,idempotencyReplayed:false})
      .mockResolvedValueOnce({data:updated,status:200,requestId:"address-authority"});
    await expect(updateAddress(addressId,updatedInput,timestamp,key)).resolves.toEqual({address:updated,receipt:{idempotencyKey:key,replayed:false,requestId:"address-update"},authorityRequestId:"address-authority"});
    requestWithMetadata
      .mockResolvedValueOnce({data:{ok:true},status:200,requestId:"address-delete",idempotencyKey:key,idempotencyReplayed:false})
      .mockResolvedValueOnce({data:{items:[],item_limit:20},status:200,requestId:"address-list"});
    await expect(deleteAddress(addressId,updated.updated_at,key)).resolves.toEqual({receipt:{idempotencyKey:key,replayed:false,requestId:"address-delete"},authorityRequestId:"address-list"});
  });

  it("rejects contradictory address receipt status and post-delete authority",async()=>{
    requestWithMetadata.mockResolvedValueOnce({data:address,status:201,requestId:"address-write",idempotencyKey:key,idempotencyReplayed:true});
    await expect(createAddress(addressInput,key)).rejects.toThrow("幂等回执");
    requestWithMetadata
      .mockResolvedValueOnce({data:{ok:true},status:200,requestId:"address-delete",idempotencyKey:key,idempotencyReplayed:true})
      .mockResolvedValueOnce({data:{items:[address],item_limit:20},status:200,requestId:"address-list"});
    await expect(deleteAddress(addressId,timestamp,key)).rejects.toThrow("权威状态尚未确认");
  });

  it("confirms cart deletion against the bounded authoritative snapshot",async()=>{
    requestWithMetadata
      .mockResolvedValueOnce({data:{ok:true},status:200,requestId:"cart-remove",idempotencyKey:key,idempotencyReplayed:false})
      .mockResolvedValueOnce({data:{items:[],cart_version:cartVersion,item_limit:50},status:200,requestId:"cart-authority"});
    await expect(removeCartItem(cartId,timestamp,key)).resolves.toEqual({receipt:{idempotencyKey:key,replayed:false,requestId:"cart-remove"},authorityRequestId:"cart-authority"});
    requestWithMetadata
      .mockResolvedValueOnce({data:{ok:true},status:200,requestId:"cart-remove",idempotencyKey:key,idempotencyReplayed:true})
      .mockResolvedValueOnce({data:{items:[cart],cart_version:cartVersion,item_limit:50},status:200,requestId:"cart-authority"});
    await expect(removeCartItem(cartId,timestamp,key)).rejects.toThrow("权威状态尚未确认");
  });
});
