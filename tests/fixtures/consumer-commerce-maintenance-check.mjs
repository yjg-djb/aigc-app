import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {Client} from "pg";
import {checkConsumerOrderReceipts} from "./consumer-order-receipts-check.mjs";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {createPostgresCommerceRepository} from "../../server/storage/postgres/commerce-repository.ts";
import {createCommerceService} from "../../server/orchestration/commerce-service.ts";
import {ORDER_AUTO_RECEIPT_DAYS} from "../../server/context/commerce.ts";

// An authenticated consumer connection must never be able to run another customer's order maintenance.
export async function checkConsumerCannotRunMaintenance(admin, webUrl, workerUrl) {
  const site = new URL(webUrl);
  assert.equal(site.hostname,"127.0.0.1");
  assert.equal(site.pathname,"/synthetic_release_roles");
  const web = createPostgresDatabase({connectionString:webUrl,maxConnections:1});
  const owned = createPostgresCommerceRepository(admin);
  const store = randomUUID();
  const consumer = principal("consumer"), merchant = principal("merchant");
  function principal(role) {
    const id = randomUUID();
    return {accountId:id,subject:id,issuer:"https://commerce.fixture.invalid",email:null,displayName:"Local "+role,
      avatarUrl:null,role,assuranceLevel:"aal1",authenticationMethods:[]};
  }
  const workerSite=new URL(workerUrl);assert.equal(workerSite.origin,site.origin);assert.equal(workerSite.hostname,site.hostname);assert.equal(workerSite.port,site.port);assert.equal(workerSite.pathname,site.pathname);assert.notEqual(workerSite.username,site.username);
  const leader=new Client({connectionString:workerUrl}),other=new Client({connectionString:workerUrl});
  const originalMode=process.env.WEB_CONSUMER_IDENTITY_SYNC;
  try {
    await leader.connect();await other.connect();
    delete process.env.WEB_CONSUMER_IDENTITY_SYNC;
    const service=createCommerceService(owned);
    for(const actor of [consumer,merchant])await owned.ensurePrincipal(actor);
    await admin.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Fixture store',$3,'merchant','active',now()+interval '30 days')",[store,merchant.accountId,"test-"+store]);
    const address=await service.createAddress(consumer,{recipient:"Synthetic buyer",phone:"13800000000",detail:"Test address",isDefault:true},randomUUID());
    const product=randomUUID(),price=randomUUID();
    await admin.query("insert into products(id,store_id,sku,name,category,base_price,price_version,status,shipping_fee) values($1,$2,$3,'Fixture product','test',20,$4,'active',0)",[product,store,"TEST-"+product,price]);
    const placed=await service.createOrder(consumer,{source:"direct",expected_cart_version:null,address_id:address.item.id,
      items:[{product_id:product,variant_id:null,quantity:1,expected_price_version:price,customization:{}}]},randomUUID());
    const order=placed.item.id;
    await admin.query("update orders set payment_status='paid',status='paid' where id=$1",[order]);
    const fulfillment=(await admin.query("update order_fulfillments set status='paid' where order_id=$1 returning id",[order])).rows[0].id;
    for(const action of ["start_processing","ship"]){
      const key=randomUUID();
      await service.transitionMerchant(merchant,fulfillment,{action,note:"",tracking_carrier:"SF",tracking_no:"TEST0000001",idempotency_key:key},key);
    }
    await admin.query("update public.order_fulfillments set shipped_at=now()-make_interval(days=>$2::int) where id=$1",[fulfillment,ORDER_AUTO_RECEIPT_DAYS+1]);
    const consumerRepo=createPostgresCommerceRepository(web);
    const functions=[
      () => consumerRepo.retireStaleNotifications(72,"local-consumer-check"),
      () => consumerRepo.dispatchOutbox(100,"local-consumer-check"),
      () => consumerRepo.remindUpcomingReceipts(100,ORDER_AUTO_RECEIPT_DAYS,2),
      () => consumerRepo.autoConfirmReceipts(100,ORDER_AUTO_RECEIPT_DAYS),
    ];
    for(const attempt of functions)await assert.rejects(attempt,error=>error.code==="42501");
    const status=async()=>(await admin.query("select status from order_fulfillments where id=$1",[fulfillment])).rows[0].status;
    assert.equal(await status(),"shipped");
    assert.ok(await owned.autoConfirmReceipts(100,ORDER_AUTO_RECEIPT_DAYS)>=1);
    assert.equal(await owned.autoConfirmReceipts(100,ORDER_AUTO_RECEIPT_DAYS),0);
    assert.equal(await status(),"completed");
    await owned.dispatchOutbox(200,"local-original-order-worker");
    const sent=await admin.query("select count(*)::int n from notifications where source_event_key=$1",["fulfillment.status:"+fulfillment+":completed"]);
    assert.equal(sent.rows[0].n,1);
    const makeShipment=async(ageDays)=>{
      const result=await service.createOrder(consumer,{source:"direct",expected_cart_version:null,address_id:address.item.id,
        items:[{product_id:product,variant_id:null,quantity:1,expected_price_version:price,customization:{}}]},randomUUID());
      const orderId=result.item.id;
      await admin.query("update orders set payment_status='paid',status='paid' where id=$1",[orderId]);
      const shipment=(await admin.query("update order_fulfillments set status='paid' where order_id=$1 returning id",[orderId])).rows[0].id;
      for(const action of ["start_processing","ship"]){
        const key=randomUUID();await service.transitionMerchant(merchant,shipment,{action,note:"",tracking_carrier:"SF",tracking_no:"TEST0000001",idempotency_key:key},key);
      }
      await admin.query("update order_fulfillments set shipped_at=now()-make_interval(days=>$1::int) where id=$2",[ageDays,shipment]);
      return {order:orderId,shipment};
    };
    const due=await makeShipment(8),soon=await makeShipment(6),fresh=await makeShipment(2),open=await makeShipment(8),
      refunded=await makeShipment(8),busy=await makeShipment(8);
    const request=randomUUID();
    await admin.query(`insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount)
      values($1,$2,$3,$4,$5,$6,'refund_only','pending_merchant','quality','Synthetic open case',10)`,[request,'AS-'+request,open.order,open.shipment,consumer.accountId,store]);
    await admin.query("update orders set status='refunded',payment_status='refunded' where id=$1",[refunded.order]);
    const prefix="maintenance-fixture-"+randomUUID(),transaction=prefix+"-new",content=prefix+"-content",stale=prefix+"-old";
    for(const [key,type,age] of [[transaction,"notification.fulfillment.status",0],[content,"notification.content",0],[stale,"notification.fulfillment.status",80]]){
      await admin.query(`insert into commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload,created_at)
        values($1,$2,'fulfillment',$3,$4,$5,now()-make_interval(hours=>$6::int))`,[key,type,due.shipment,consumer.accountId,
        JSON.stringify({type:"store_fulfillment",title:"Synthetic check",body:"Test-only notification",data:{}}),age]);
    }
    const release="a".repeat(40);
    const sql="select ido_order_maintenance.maintain($1) result";
    await assert.rejects(web.query(sql,[release]),{code:"42501"});
    for(const q of ["update orders set status='completed' where false","update order_fulfillments set status='completed' where false",
      "select * from payments limit 0","select * from public.commerce_outbox limit 0","select * from ido_order_maintenance.health()"]){
      await assert.rejects(leader.query(q),{code:"42501"});
    }
    const check=async()=>{const res=(await leader.query(sql,[release])).rows[0].result;assert.deepEqual(res.errors,[]);assert.equal(res.ready,true);return res;};
    const sweep=()=>admin.query("update ido_order_maintenance.state set last_receipt_sweep=null,last_stale_sweep=null");
    const shipmentState=async(o)=>(await admin.query("select f.status shipment,o.status parent,f.version shipment_version,o.version order_version from order_fulfillments f join orders o on o.id=f.order_id where f.id=$1",[o.shipment])).rows[0];
    const notified=async(key)=>(await admin.query("select count(*)::int n from notifications where source_event_key=$1 and user_id=$2",[key,consumer.accountId])).rows[0].n;
    const completed=o=>"fulfillment.status:"+o.shipment+":completed",reminder=o=>"fulfillment.receipt_reminder:"+o.shipment;
    const beforeFresh=await shipmentState(fresh),beforeOpen=await shipmentState(open),beforeRefund=await shipmentState(refunded);
    assert.equal((await leader.query("select pg_try_advisory_lock(6296,14903) owned")).rows[0].owned,true);
    assert.equal((await other.query("select pg_try_advisory_lock(6296,14903) owned")).rows[0].owned,false);
    await assert.rejects(other.query(sql,[release]));
    await sweep();
    await admin.run(async tx=>{
      await tx.query("select id from orders where id=$1 for no key update",[busy.order]);
      const first=await check();
      assert(first.reminded>=1 && first.confirmed>=1 && first.retired>=1 && first.transactional>=1 && first.content>=1);
      assert.equal((await shipmentState(busy)).shipment,"shipped");
    });
    assert.equal((await shipmentState(due)).shipment,"completed");assert.equal((await shipmentState(due)).parent,"completed");
    assert.equal((await shipmentState(soon)).shipment,"shipped");assert.deepEqual(await shipmentState(fresh),beforeFresh);
    assert.deepEqual(await shipmentState(open),beforeOpen);assert.deepEqual(await shipmentState(refunded),beforeRefund);
    const staleDelivery=(await admin.query("select status,delivery_outcome,last_error from commerce_outbox where event_key=$1",[stale])).rows[0];
    assert.deepEqual(staleDelivery,{status:"dead",delivery_outcome:"dead_letter",last_error:"NOTIFICATION_OUTBOX_STALE"});
    assert.equal(await notified(stale),0);
    await sweep();await check();await check();
    assert.equal((await shipmentState(busy)).shipment,"completed");
    for(const key of [transaction,content,completed(due),completed(busy),reminder(soon)])assert.equal(await notified(key),1);
    for(const key of [completed(soon),reminder(fresh),completed(fresh),completed(open),reminder(open),completed(refunded),reminder(refunded)])assert.equal(await notified(key),0);
    const terminal=await Promise.all([due,soon,fresh,open,refunded,busy].map(shipmentState));
    await sweep();const repeated=await check();assert.equal(repeated.confirmed,0);assert.equal(repeated.reminded,0);
    assert.deepEqual(await Promise.all([due,soon,fresh,open,refunded,busy].map(shipmentState)),terminal);
    for(const key of [transaction,content,completed(due),completed(busy),reminder(soon)])assert.equal(await notified(key),1);
    await leader.query("select ido_order_maintenance.stopped($1)",[release]);
    assert.equal((await web.query("select * from ido_order_maintenance.health()")).rows[0].ready,false);
    await checkConsumerOrderReceipts(admin,web,{consumer,store,makeShipment});
  } finally {
    if(originalMode===undefined)delete process.env.WEB_CONSUMER_IDENTITY_SYNC;else process.env.WEB_CONSUMER_IDENTITY_SYNC=originalMode;
    await Promise.all([web.close(),leader.end(),other.end()]);
  }
}
