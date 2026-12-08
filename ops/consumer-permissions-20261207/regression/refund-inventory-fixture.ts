import { randomUUID } from "node:crypto";
import {afterSaleFingerprint,type ProviderRefundResult} from "../../../server/context/after-sales.ts";
import {createPostgresAfterSalesRepository} from "../../../server/storage/postgres/after-sales-repository.ts";
import type {Database} from "../../../server/core/database.ts";
export async function createRefundFixture(database:Database,storeId:string,productId:string,buyer:string,adminId:string){
 const repository=createPostgresAfterSalesRepository(database,true),maker={accountId:adminId},consumer={accountId:buyer};
 const variantIds=[(await database.query("select id from product_variants where product_id=$1 limit 1",[productId])).rows[0].id];
 const priceVersion=(await database.query("select price_version from products where id=$1",[productId])).rows[0].price_version;
 const input={type:"return_refund",itemCount:1,drift:true,preparedRestored:false};

  const orderId=randomUUID(),fulfillmentId=randomUUID(),paymentId=randomUUID(),requestId=randomUUID(),amount=input.itemCount*10,orderItemIds=Array.from({length:input.itemCount},()=>randomUUID()),suffix=orderId.replaceAll("-","").slice(0,12);
  await database.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint) values($1::uuid,$2,$3::uuid,'paid','paid',$4,$4,'CNY',$5::uuid,$6)",[orderId,`OD-COMP-${suffix}`,consumer.accountId,amount,randomUUID(),"a".repeat(64)]);
  await database.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal,completed_at) values($1::uuid,$2::uuid,$3::uuid,'Compensation store',$4,$5,case when $4='completed' then now() else null end)",[fulfillmentId,orderId,storeId,input.type==="return_refund"?"completed":"paid",amount]);
  for(const [index,id] of orderItemIds.entries())await database.query("insert into order_items(id,order_id,fulfillment_id,product_id,variant_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version,inventory_restored_at,inventory_restore_reason) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,'Compensation product',$7,10,1,10,$8::uuid,case when $9 then now() else null end,case when $9 then 'preexisting-restore' else null end)",[id,orderId,fulfillmentId,productId,variantIds[index%variantIds.length],storeId,`COMPENSATION-${index}`,priceVersion,input.preparedRestored===true]);
  await database.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,currency,status) values($1::uuid,$2::uuid,'stripe',$3,$4,$5,'CNY','succeeded')",[paymentId,orderId,`pi_compensation_${suffix}`,amount,amount*100]);
  await database.query("insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount,return_received_at,inspected_at,inspection_note) values($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7,'approved_pending_refund','contract','Inventory compensation contract',$8,$8,case when $7='return_refund' then now() else null end,case when $7='return_refund' then now() else null end,case when $7='return_refund' then 'inspection approved' else null end)",[requestId,`AS-COMP-${suffix}`,orderId,fulfillmentId,consumer.accountId,storeId,input.type,amount]);
  const prepareInput={action:"prepare_refund" as const,note:"Prepare immutable compensation authority",evidence:{},logistics:{},approvedAmount:null,idempotencyKey:randomUUID()},prepared=await repository.prepareRefund(maker.accountId,requestId,prepareInput,afterSaleFingerprint({id:requestId,requested:"platform",...prepareInput})),refundId=String((prepared.payment_refunds as readonly Record<string,unknown>[])[0]?.id);
  if(input.drift)await database.query("update order_items set quantity=quantity+1 where id=$1::uuid",[orderItemIds[0]]);
  const result:ProviderRefundResult={provider:"stripe",providerEventId:`evt_compensation_${suffix}`,providerRefundId:`re_compensation_${suffix}`,localRefundId:refundId,status:"succeeded",failureCode:null,failureMessage:null,amount,currency:"CNY",occurredAt:new Date().toISOString(),payloadHash:"b".repeat(64),verificationMethod:"webhook_signature",signatureVerified:true};
  await repository.applyProviderResult(result);
  return{orderId,fulfillmentId,paymentId,requestId,refundId,orderItemIds,amount};
}
