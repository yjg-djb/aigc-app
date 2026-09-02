import { act,renderHook,waitFor } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";

const {getOrder}=vi.hoisted(()=>({getOrder:vi.fn()}));
vi.mock("../../src/app/features/orders/api",()=>({getOrder}));

import { ApiRequestError } from "../../src/app/services/httpClient";
import { useOwnedOrderDetail } from "../../src/app/features/orders/useOwnedOrderDetail";
import type { ApiOrder } from "../../src/app/features/orders/types";
import type { DisplayOrder } from "../../src/app/utils/commerce";

const orderId="91000000-0000-4000-8000-000000000001",itemId="92000000-0000-4000-8000-000000000001",timestamp="2026-09-02T14:00:00.123456Z";
const authority:ApiOrder={id:orderId,order_no:"OD-EXACT-1",status:"pending_payment",payment_status:"unpaid",subtotal:99,shipping_fee:0,discount:0,total:99,currency:"CNY",note:"",addresses:null,tracking_carrier:null,tracking_no:null,created_at:timestamp,updated_at:timestamp,paid_at:null,processing_at:null,shipped_at:null,completed_at:null,cancelled_at:null,refunded_at:null,order_items:[{id:itemId,product_id:null,variant_id:null,store_id:null,fulfillment_id:null,product_name:"权威订单商品",product_image:null,sku:null,unit_price:99,quantity:1,customization:{},line_total:99,price_version:null}],order_fulfillments:[]};
const cachedSummary:DisplayOrder={id:"#OD-EXACT-1",remoteId:orderId,title:"不能作为详情的摘要",status:"待支付",step:0,date:"2026/9/2",delivery:"待支付",price:"¥99",material:"订单摘要",size:"1 件",tracking:"打开后读取服务端详情",itemIds:[],img:"/summary.png"};
const base={accountId:"90000000-0000-4000-8000-000000000001",active:true,cachedOrder:cachedSummary,cloudModeEnabled:true,hasCloudIdentity:true,orders:[cachedSummary],presentationDemo:false,products:[],routeId:orderId} as const;

function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return{promise,resolve};}

describe("owned order detail route authority",()=>{
  beforeEach(()=>getOrder.mockReset());

  it("ignores cached summaries and publishes only the exact owned GET",async()=>{
    getOrder.mockResolvedValue(authority);
    const {result}=renderHook(()=>useOwnedOrderDetail(base));
    expect(result.current.status).toBe("loading");
    await waitFor(()=>expect(result.current.status).toBe("ready"));
    expect(getOrder).toHaveBeenCalledWith(orderId);
    expect(result.current.order).toMatchObject({remoteId:orderId,title:"权威订单商品",tracking:"待更新"});
    expect(result.current.order?.title).not.toBe(cachedSummary.title);
  });

  it("reads independently when the public catalog has no products",async()=>{
    getOrder.mockResolvedValue(authority);
    const {result}=renderHook(()=>useOwnedOrderDetail({...base,products:[]}));
    await waitFor(()=>expect(result.current.status).toBe("ready"));
    expect(result.current.order).toMatchObject({remoteId:orderId,title:"权威订单商品"});
  });

  it("rejects display-number URLs before making an account request",()=>{
    const {result}=renderHook(()=>useOwnedOrderDetail({...base,routeId:"#OD-EXACT-1"}));
    expect(result.current).toMatchObject({status:"invalid",order:null});
    expect(getOrder).not.toHaveBeenCalled();
  });

  it("keeps not-found authority and Trace ID available to the retry UI",async()=>{
    getOrder.mockImplementationOnce(()=>Promise.reject(new ApiRequestError("订单不存在（Trace ID：order-trace-1）",404,"ORDER_NOT_FOUND","order-trace-1")));
    const {result}=renderHook(()=>useOwnedOrderDetail(base));
    await waitFor(()=>expect(result.current.status).toBe("not-found"));
    expect(result.current.error).toContain("Trace ID：order-trace-1");
  });

  it("drops a late exact result after the account scope changes",async()=>{
    const first=deferred<ApiOrder>();
    getOrder.mockReturnValueOnce(first.promise).mockResolvedValueOnce({...authority,order_no:"OD-ACCOUNT-B",order_items:[{...authority.order_items[0]!,product_name:"账号 B 权威商品"}]});
    const {result,rerender}=renderHook(({accountId}:{accountId:string})=>useOwnedOrderDetail({...base,accountId}),{initialProps:{accountId:base.accountId as string}});
    await waitFor(()=>expect(getOrder).toHaveBeenCalledTimes(1));
    rerender({accountId:"90000000-0000-4000-8000-000000000002"});
    await waitFor(()=>expect(result.current.order?.title).toBe("账号 B 权威商品"));
    await act(async()=>{first.resolve(authority);await first.promise;});
    expect(result.current.order?.title).toBe("账号 B 权威商品");
  });
});
