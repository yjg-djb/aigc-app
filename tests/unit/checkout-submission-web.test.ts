import { readFile } from "node:fs/promises";

import { beforeEach,describe,expect,it,vi } from "vitest";

const {request,requestWithMetadata}=vi.hoisted(()=>({request:vi.fn(),requestWithMetadata:vi.fn()}));
vi.mock("../../src/app/services/httpClient",()=>({apiRequest:request,apiRequestWithMetadata:requestWithMetadata}));

import {
  assertAuthoritativeCreatedOrder,
  assertCheckoutPreflight,
  createCheckoutAuthoritySnapshot,
} from "../../src/app/features/orders/checkoutAuthority";
import {
  commitOrderSubmissionIntent,
  consumeOrderSubmissionIntent,
  preflightOrder,
  prepareOrderSubmissionIntent,
} from "../../src/app/features/orders/api";
import type { ApiAddress } from "../../src/app/features/addresses/types";
import type { CartSnapshot } from "../../src/app/features/cart/api";
import type { ProductItem } from "../../src/app/features/catalog/viewModel";
import type { ApiOrder,CheckoutPreflight } from "../../src/app/features/orders/types";

const addressId="91000000-0000-4000-8000-000000000001",cartId="92000000-0000-4000-8000-000000000001",productId="93000000-0000-4000-8000-000000000001",variantId="94000000-0000-4000-8000-000000000001",priceVersion="95000000-0000-4000-8000-000000000001",cartVersion="96000000-0000-4000-8000-000000000001",key="97000000-0000-4000-8000-000000000001",session="98000000-0000-4000-8000-000000000001",orderId="99000000-0000-4000-8000-000000000001",itemId="9a000000-0000-4000-8000-000000000001",timestamp="2026-09-02T11:00:00.123456Z";
const address:ApiAddress={id:addressId,recipient:"张三",phone:"13800000000",province:"上海市",city:"上海市",district:"徐汇区",detail:"测试路 1 号",is_default:true,created_at:timestamp,updated_at:timestamp};
const cart:CartSnapshot={version:cartVersion,requestId:"cart-read-request",items:[{id:cartId,product_id:productId,variant_id:variantId,quantity:2,customization:{engraving:"IDO"},products:{id:productId,name:"测试商品",cover_url:null,base_price:120,currency:"CNY",price_version:priceVersion},created_at:timestamp,updated_at:timestamp}]};
const selected={id:1,title:"测试商品",type:"戒指",creator:"测试店铺",lvl:"",canProduce:true,custom:0,price:"¥120",priceVersion,remixes:0,rating:5,reviews:1,material:"银",size:"12号",tag:"",story:"",img:"/product.jpg",remoteId:productId,remoteCartId:cartId,cartLineId:"1:variant",quantity:2,variants:[],selectedVariant:{id:variantId,product_id:productId,name:"12号",attributes:{size:"12"},price:120,price_version:priceVersion,stock:10}} satisfies ProductItem;
const preflight={ready:true,checked_at:timestamp,cart_version:cartVersion,currency:"CNY",subtotal:240,shipping_fee:0,total:240,lines:[{line_key:`${productId}:${variantId}`,product_id:productId,variant_id:variantId,status:"ready",code:null,message:null,quantity:2,unit_price:120,line_total:240,price_version:priceVersion}]} satisfies CheckoutPreflight;
const intent={idempotency_key:key,session_binding_id:session,status:"prepared",order_id:null,failure_code:null,expires_at:"2026-09-02T11:30:00.000Z",created_at:timestamp,updated_at:timestamp};
const order={id:orderId,order_no:"OD-CHECKOUT-1",status:"pending_payment",payment_status:"unpaid",subtotal:240,shipping_fee:0,discount:0,total:240,currency:"CNY",note:"",addresses:{recipient:address.recipient,phone:address.phone,province:address.province,city:address.city,district:address.district,detail:address.detail},tracking_carrier:null,tracking_no:null,created_at:timestamp,updated_at:timestamp,paid_at:null,processing_at:null,shipped_at:null,completed_at:null,cancelled_at:null,refunded_at:null,order_items:[{id:itemId,product_id:productId,variant_id:variantId,store_id:null,fulfillment_id:null,product_name:"测试商品",product_image:null,sku:null,unit_price:120,quantity:2,customization:{engraving:"IDO"},line_total:240,price_version:priceVersion}],order_fulfillments:[]} satisfies ApiOrder;

describe("Web checkout submission authority",()=>{
  beforeEach(()=>{request.mockReset();requestWithMetadata.mockReset();});

  it("builds the command only from the complete authoritative cart and selected price version",()=>{
    const snapshot=createCheckoutAuthoritySnapshot(cart,address,[selected]);
    expect(snapshot.command).toEqual({addressId,expected_cart_version:cartVersion,note:"",items:[{product_id:productId,variant_id:variantId,quantity:2,expected_price_version:priceVersion,customization:{engraving:"IDO"}}]});
    expect(()=>createCheckoutAuthoritySnapshot(cart,address,[{...selected,remoteCartId:undefined}])).toThrow("完整的账号购物车");
    expect(()=>createCheckoutAuthoritySnapshot(cart,address,[{...selected,quantity:1}])).toThrow("权威购物车已经不同");
    expect(()=>assertCheckoutPreflight(snapshot,{...preflight,cart_version:"96000000-0000-4000-8000-000000000099"})).toThrow("购物车版本不一致");
    expect(()=>assertCheckoutPreflight(snapshot,preflight)).not.toThrow();
    expect(()=>assertAuthoritativeCreatedOrder(snapshot,preflight,order,order)).not.toThrow();
    expect(()=>assertAuthoritativeCreatedOrder(snapshot,preflight,order,{...order,payment_status:"paid"})).toThrow("权威重读不一致");
  });

  it("requires strict preflight data and verified prepare/commit/consume receipts",async()=>{
    const command=createCheckoutAuthoritySnapshot(cart,address,[selected]).command;
    request.mockResolvedValueOnce(preflight);
    await expect(preflightOrder(command)).resolves.toEqual(preflight);
    requestWithMetadata
      .mockResolvedValueOnce({data:intent,idempotencyKey:key,idempotencyReplayed:false})
      .mockResolvedValueOnce({data:order,idempotencyKey:key,idempotencyReplayed:false})
      .mockResolvedValueOnce({data:{ok:true},idempotencyKey:key,idempotencyReplayed:false});
    await expect(prepareOrderSubmissionIntent(command,session,key)).resolves.toEqual(intent);
    const prepareBody=JSON.parse(String(requestWithMetadata.mock.calls[0][1].body));
    expect(prepareBody).toMatchObject({idempotency_key:key,session_binding_id:session,checkout:{expected_cart_version:cartVersion}});
    await expect(commitOrderSubmissionIntent(key,session)).resolves.toMatchObject({id:orderId,status:"pending_payment",payment_status:"unpaid"});
    await expect(consumeOrderSubmissionIntent(key,session)).resolves.toBeUndefined();
    requestWithMetadata.mockResolvedValueOnce({data:intent,idempotencyKey:null,idempotencyReplayed:null});
    await expect(prepareOrderSubmissionIntent(command,session,key)).rejects.toThrow("幂等回执");
  });

  it("keeps recovery account-session fenced and confirms exact authority before success",async()=>{
    const controller=await readFile("src/app/features/orders/useCheckoutSubmission.ts","utf8");
    expect(controller).toMatch(/getCurrentOrderSubmissionIntent\(binding\)/u);
    expect(controller).toMatch(/commitOrderSubmissionIntent\(intent\.idempotency_key,binding\)[\s\S]*getOrder\(receipt\.id\)[\s\S]*assertRecoveredCreatedOrder[\s\S]*consumeOrderSubmissionIntent/u);
    expect(controller).toMatch(/revision\.current!==expectedRevision/u);
    expect(controller).toMatch(/prepareOrderSubmissionIntent\(snapshot\.command,sessionBindingId,idempotencyKey\)/u);
    expect(controller).toMatch(/assertAuthoritativeCreatedOrder[\s\S]*consumeOrderSubmissionIntent/u);
  });
});
