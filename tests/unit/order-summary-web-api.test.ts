import { readFile } from "node:fs/promises";

import { beforeEach,describe,expect,it,vi } from "vitest";

const {request,metadata}=vi.hoisted(()=>({request:vi.fn(),metadata:vi.fn()}));
vi.mock("../../src/app/services/httpClient",async importOriginal=>({...await importOriginal<typeof import("../../src/app/services/httpClient")>(),apiRequest:request,apiRequestWithMetadata:metadata}));

import { getOrder,listOrders } from "../../src/app/features/orders/api";

const orderId="91000000-0000-4000-8000-000000000001",itemId="92000000-0000-4000-8000-000000000001",fulfillmentId="93000000-0000-4000-8000-000000000001",storeId="94000000-0000-4000-8000-000000000001",timestamp="2026-09-02T09:00:00.123456Z";
const summary={id:orderId,order_no:"OD-OWNED-1",status:"completed",payment_status:"paid",total:120,currency:"CNY",item_count:2,first_item:{product_name:"权威商品",product_image:null},created_at:timestamp,updated_at:timestamp};
const detail={id:orderId,order_no:"OD-OWNED-1",status:"completed",payment_status:"paid",subtotal:120,shipping_fee:0,discount:0,total:120,currency:"CNY",note:"用户备注",addresses:null,tracking_carrier:null,tracking_no:null,created_at:timestamp,updated_at:timestamp,paid_at:timestamp,processing_at:timestamp,shipped_at:timestamp,completed_at:timestamp,cancelled_at:null,refunded_at:null,order_items:[{id:itemId,product_id:null,variant_id:null,store_id:storeId,fulfillment_id:fulfillmentId,product_name:"权威商品",product_image:null,sku:null,unit_price:60,quantity:2,customization:{},line_total:120}],order_fulfillments:[{id:fulfillmentId,order_id:orderId,store_id:storeId,store_name:"权威店铺",status:"completed",subtotal:120,tracking_carrier:null,tracking_no:null,processing_at:timestamp,shipped_at:timestamp,completed_at:timestamp,cancelled_at:null,refunded_at:null,created_at:timestamp,updated_at:timestamp}]};

describe("Web owned order summary/detail authority",()=>{
  beforeEach(()=>{request.mockReset();metadata.mockReset();});

  it("accepts only a bounded summary page with coherent continuation metadata",async()=>{
    const response=(data:unknown)=>({data,status:200,requestId:"orders-read",idempotencyKey:null,idempotencyReplayed:null});
    metadata.mockResolvedValueOnce(response({items:[summary],next_cursor:"owned-order-cursor",has_more:true}));
    await expect(listOrders({limit:1})).resolves.toMatchObject({items:[summary],next_cursor:"owned-order-cursor",has_more:true,evidence:{auth:"required",requestId:"orders-read"}});
    expect(metadata).toHaveBeenCalledWith("/api/orders?limit=1");
    metadata.mockResolvedValueOnce(response({items:[detail],next_cursor:null,has_more:false}));
    await expect(listOrders()).rejects.toThrow(/订单.*回执无效/u);
    metadata.mockResolvedValueOnce(response({items:[summary],next_cursor:null,has_more:true}));
    await expect(listOrders()).rejects.toThrow("订单列表回执无效");
  });

  it("reads exact detail and drops internal fields from the accepted projection",async()=>{
    request.mockResolvedValueOnce({...detail,user_id:"forbidden",metadata:{secret:true},idempotency_key:"forbidden"});
    const result=await getOrder(orderId);
    expect(request).toHaveBeenCalledWith(`/api/orders/${orderId}`);
    expect(result.order_items).toHaveLength(1);
    expect(result.order_fulfillments).toHaveLength(1);
    expect(result).not.toHaveProperty("user_id");
    expect(result).not.toHaveProperty("metadata");
    expect(result).not.toHaveProperty("idempotency_key");
  });

  it("routes stable UUIDs through an account-fenced exact detail owner",async()=>{
    const controller=await readFile("src/app/features/orders/useOrders.ts","utf8");
    const detailController=await readFile("src/app/features/orders/useOwnedOrderDetail.ts","utf8");
    const detailRoute=await readFile("src/app/features/orders/OwnedOrderDetailRoute.tsx","utf8");
    const app=await readFile("src/app/App.tsx","utf8");
    expect(controller).toMatch(/session\.current !== owner \|\| owner\.sequence !== sequence/);
    expect(controller).toMatch(/listOrders\(\{ cursor, limit: ORDER_PAGE_LIMIT \}\)/);
    expect(controller).toMatch(/ORDER_CONTINUATION_INVALID/);
    expect(controller).not.toMatch(/additions\.filter/);
    expect(detailController).toMatch(/getOrder\(routeId\)/);
    expect(detailController).toMatch(/return\(\)=>\{current=false;\}/);
    expect(detailController).toMatch(/presentationDemo[\s\S]*cachedOrder[\s\S]*if\(!cloudModeEnabled\)/);
    expect(detailRoute).toMatch(/useOwnedOrderDetail\(/);
    expect(app).toMatch(/lazy\(\(\) => import\("\.\/features\/orders\/OwnedOrderDetailRoute"\)/);
    expect(app).toMatch(/catalogProducts\.length === 0 && !ownedOrderDetailRouteActive/);
    expect(app).toMatch(/onOrder=\{order => push\("orderDetail",order\)\}/);
    expect(app).not.toMatch(/orders\.find\(order => order\.id === appRoute\.id\)/);
  });
});
