import { afterAll,beforeAll,describe,expect,it } from "vitest";
import { randomUUID } from "node:crypto";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import { ORDER_AUTO_RECEIPT_DAYS } from "../../server/context/commerce.ts";
import type { Database } from "../../server/core/database.ts";
import { createCommerceService } from "../../server/orchestration/commerce-service.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const databaseUrl=process.env.TEST_DATABASE_URL;
const suite=databaseUrl?describe:describe.skip;
const buyer:IdentityPrincipal={accountId:randomUUID(),subject:`receipt-buyer-${randomUUID()}`,issuer:"test",email:null,displayName:"Receipt Buyer",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]};
const stranger:IdentityPrincipal={...buyer,accountId:randomUUID(),subject:`receipt-stranger-${randomUUID()}`,displayName:"Stranger"};
const merchant:IdentityPrincipal={...buyer,accountId:randomUUID(),subject:`receipt-merchant-${randomUUID()}`,displayName:"Receipt Merchant",role:"merchant"};
const storeId=randomUUID();
let database:Database;let repository:ReturnType<typeof createPostgresCommerceRepository>;let service:ReturnType<typeof createCommerceService>;let addressId:string;

async function shippedOrder():Promise<{orderId:string;fulfillmentId:string}>{
  const product=randomUUID(),price=randomUUID();
  await database.query("insert into products(id,store_id,sku,name,category,base_price,price_version,status,shipping_fee) values($1::uuid,$2::uuid,$3,'Receipt Product','test',20,$4::uuid,'active',0)",[product,storeId,`RECEIPT-${product}`,price]);
  const order=await service.createOrder(buyer,{source:"direct",expected_cart_version:null,address_id:addressId,items:[{product_id:product,variant_id:null,quantity:1,expected_price_version:price,customization:{}}]},randomUUID());
  const orderId=String((order.item as {id:string}).id);
  // Payment confirmation is the provider's job; the fixture only moves the order to its paid state.
  await database.query("update orders set status='paid',payment_status='paid' where id=$1::uuid",[orderId]);
  await database.query("update order_fulfillments set status='paid' where order_id=$1::uuid",[orderId]);
  const fulfillmentId=String((await database.query<{id:string}>("select id from order_fulfillments where order_id=$1::uuid",[orderId])).rows[0]!.id);
  for(const action of ["start_processing","ship"] as const){const key=randomUUID();await service.transitionMerchant(merchant,fulfillmentId,{action,note:"",tracking_carrier:"SF",tracking_no:"SF1234567",idempotency_key:key},key);}
  return{orderId,fulfillmentId};
}
const statusOf=async(table:"orders"|"order_fulfillments",id:string)=>(await database.query<{status:string}>(`select status from ${table} where id=$1::uuid`,[id])).rows[0]?.status;

suite.sequential("order receipt confirmation on PostgreSQL",()=>{
  beforeAll(async()=>{
    database=createPostgresDatabase({connectionString:databaseUrl||"",applicationName:"order-receipt-contract",maxConnections:4});
    await applyPostgresMigrations(database,postgresSchemaMigrations);repository=createPostgresCommerceRepository(database);service=createCommerceService(repository);
    for(const principal of [buyer,stranger,merchant])await repository.ensurePrincipal(principal);
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'Receipt Store',$3,'merchant','active',now()+interval '1 year')",[storeId,merchant.accountId,`receipt-${storeId}`]);
    addressId=String((await service.createAddress(buyer,{recipient:"Buyer",phone:"13800000000",detail:"Receipt Road",isDefault:true},randomUUID())).item.id);
  });
  afterAll(async()=>{await database?.close();});

  it("stores can no longer complete shipped goods; only the buyer confirms receipt, exactly once",async()=>{
    const {orderId,fulfillmentId}=await shippedOrder(),merchantKey=randomUUID();
    await expect(service.transitionMerchant(merchant,fulfillmentId,{action:"complete",note:"",idempotency_key:merchantKey},merchantKey)).rejects.toMatchObject({code:"ORDER_COMPLETION_BY_BUYER",statusCode:409});
    const key=randomUUID();
    await expect(service.confirmReceipt(stranger,fulfillmentId,{idempotency_key:key},key)).rejects.toMatchObject({code:"FULFILLMENT_NOT_FOUND",statusCode:404});
    await expect(service.confirmReceipt(buyer,fulfillmentId,{idempotency_key:key},randomUUID())).rejects.toMatchObject({code:"ORDER_RECEIPT_IDEMPOTENCY_KEY_MISMATCH"});
    const first=await service.confirmReceipt(buyer,fulfillmentId,{idempotency_key:key},key),replay=await service.confirmReceipt(buyer,fulfillmentId,{idempotency_key:key},key);
    expect(first).toMatchObject({status:200,replayed:false,item:{id:fulfillmentId,status:"completed"}});expect(replay).toMatchObject({replayed:true,item:{id:fulfillmentId,status:"completed"}});
    expect([await statusOf("order_fulfillments",fulfillmentId),await statusOf("orders",orderId)]).toEqual(["completed","completed"]);
    const again=randomUUID();
    await expect(service.confirmReceipt(buyer,fulfillmentId,{idempotency_key:again},again)).rejects.toMatchObject({code:"ORDER_RECEIPT_STATE_CONFLICT",statusCode:409});
    const notice=(await database.query<{payload:{title:string}}>("select payload from commerce_outbox where event_key=$1",[`fulfillment.status:${fulfillmentId}:completed`])).rows;
    expect(notice.map(row=>row.payload.title)).toEqual(["已确认收货"]);
  });

  it("refuses confirmation before shipment",async()=>{
    const {fulfillmentId}=await shippedOrder();
    await database.query("update order_fulfillments set status='processing' where id=$1::uuid",[fulfillmentId]);
    const key=randomUUID();
    await expect(service.confirmReceipt(buyer,fulfillmentId,{idempotency_key:key},key)).rejects.toMatchObject({code:"ORDER_RECEIPT_STATE_CONFLICT"});
  });

  it(`auto-confirms only shipments older than ${ORDER_AUTO_RECEIPT_DAYS} days without an open after-sale request`,async()=>{
    const due=await shippedOrder(),recent=await shippedOrder(),disputed=await shippedOrder(),settledDispute=await shippedOrder();
    const aged=`${ORDER_AUTO_RECEIPT_DAYS+1} days`;
    for(const target of [due,disputed,settledDispute])await database.query("update order_fulfillments set shipped_at=now()-$2::interval where id=$1::uuid",[target.fulfillmentId,aged]);
    await database.query("update order_fulfillments set shipped_at=now()-interval '2 days' where id=$1::uuid",[recent.fulfillmentId]);
    for(const [target,status] of [[disputed,"pending_merchant"],[settledDispute,"withdrawn"]] as const)
      await database.query("insert into after_sale_requests(request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount) values($1,$2::uuid,$3::uuid,$4::uuid,$5::uuid,'refund_only',$6,'test','receipt fixture',0)",
        [`AS-${randomUUID()}`,target.orderId,target.fulfillmentId,buyer.accountId,storeId,status]);
    const confirmed=await service.autoConfirmReceipts(200);
    expect(confirmed).toBeGreaterThanOrEqual(2);
    expect(await Promise.all([due,recent,disputed,settledDispute].map(target=>statusOf("order_fulfillments",target.fulfillmentId)))).toEqual(["completed","shipped","shipped","completed"]);
    expect(await statusOf("orders",due.orderId)).toBe("completed");
    const notice=(await database.query<{payload:{title:string}}>("select payload from commerce_outbox where event_key=$1",[`fulfillment.status:${due.fulfillmentId}:completed`])).rows;
    expect(notice.map(row=>row.payload.title)).toEqual(["订单已自动确认收货"]);
    expect(await service.autoConfirmReceipts(200)).toBe(0); // Idempotent: nothing left that is due.
  });

  // Live had 97 undelivered notices (oldest two months) when delivery was first enabled: old ones are closed, not sent.
  it("closes undelivered notices older than the limit as dead letters and leaves recent ones for delivery",async()=>{
    const stale=`stale:${randomUUID()}`,recent=`recent:${randomUUID()}`,order=randomUUID();
    for(const [key,age] of [[stale,"4 days"],[recent,"1 hour"]] as const)
      await database.query("insert into commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload,created_at) values($1,'notification.order.created','order',$2::uuid,$3::uuid,$4::jsonb,now()-$5::interval)",
        [key,order,buyer.accountId,JSON.stringify({type:"order",title:"synthetic",body:""}),age]);
    const state=async(key:string)=>(await database.query<{status:string;delivery_outcome:string|null;last_error:string|null}>("select status,delivery_outcome,last_error from commerce_outbox where event_key=$1",[key])).rows[0];
    expect(await repository.retireStaleNotifications(72,"synthetic-worker")).toBeGreaterThanOrEqual(1);
    expect(await state(stale)).toEqual({status:"dead",delivery_outcome:"dead_letter",last_error:"NOTIFICATION_OUTBOX_STALE"});
    expect(await state(recent)).toMatchObject({status:"pending",delivery_outcome:null});
    await repository.dispatchOutbox(200,"synthetic-worker");
    expect((await state(stale))!.status).toBe("dead");                       // Delivery never revives it.
    expect((await state(recent))!.status).toBe("sent");
    expect((await database.query("select 1 from notifications where source_event_key=$1",[stale])).rows).toHaveLength(0);
    await expect(repository.retireStaleNotifications(0,"synthetic-worker")).rejects.toMatchObject({code:"NOTIFICATION_OUTBOX_MAX_AGE_INVALID"});
  });

  // Review F-006/F-014 (2026-11-13): the buyer is told two days before the automatic confirmation.
  it("reminds the buyer once before the automatic confirmation, never while an after-sale is open",async()=>{
    const soon=await shippedOrder(),recent=await shippedOrder(),disputed=await shippedOrder();
    for(const target of [soon,disputed])await database.query("update order_fulfillments set shipped_at=now()-$2::interval where id=$1::uuid",[target.fulfillmentId,`${ORDER_AUTO_RECEIPT_DAYS-2} days 12 hours`]);
    await database.query("update order_fulfillments set shipped_at=now()-interval '1 day' where id=$1::uuid",[recent.fulfillmentId]);
    await database.query("insert into after_sale_requests(request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount) values($1,$2::uuid,$3::uuid,$4::uuid,$5::uuid,'refund_only','pending_merchant','test','reminder fixture',0)",
      [`AS-${randomUUID()}`,disputed.orderId,disputed.fulfillmentId,buyer.accountId,storeId]);
    const reminders=async(target:{fulfillmentId:string})=>(await database.query<{payload:{title:string;body:string;data:{reason:string}}}>("select payload from commerce_outbox where event_key=$1",[`fulfillment.receipt_reminder:${target.fulfillmentId}`])).rows;
    expect(await repository.remindUpcomingReceipts(200,ORDER_AUTO_RECEIPT_DAYS,2)).toBeGreaterThanOrEqual(1);
    const sent=await reminders(soon);
    expect(sent.map(row=>row.payload.title)).toEqual(["即将自动确认收货"]);
    expect(sent[0]!.payload.body).toContain("2 天后自动确认收货");
    expect(sent[0]!.payload.data.reason).toBe("auto_receipt_reminder");
    expect(await reminders(recent)).toHaveLength(0);
    expect(await reminders(disputed)).toHaveLength(0);
    await repository.remindUpcomingReceipts(200,ORDER_AUTO_RECEIPT_DAYS,2);
    expect(await reminders(soon)).toHaveLength(1); // Once per fulfilment.
    expect(await statusOf("order_fulfillments",soon.fulfillmentId)).toBe("shipped"); // A reminder never confirms.
    await expect(repository.remindUpcomingReceipts(200,ORDER_AUTO_RECEIPT_DAYS,ORDER_AUTO_RECEIPT_DAYS)).rejects.toMatchObject({code:"ORDER_AUTO_RECEIPT_REMINDER_INVALID"});
  });
});
