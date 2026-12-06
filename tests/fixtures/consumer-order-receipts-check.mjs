import assert from "node:assert/strict";
import {generateKeyPairSync,randomUUID,sign} from "node:crypto";
import {createServer} from "node:http";
import {once} from "node:events";
import {createCommerceService} from "../../server/orchestration/commerce-service.ts";
import {createPostgresCommerceRepository} from "../../server/storage/postgres/commerce-repository.ts";
import {createJwtIdentityProvider} from "../../server/engines/identity-provider.ts";
import {createCommerceRoutes} from "../../server/api/routes/commerce-routes.ts";
import {initializeRequestContext,readJsonBody,send,sendError} from "../../server/api/http.mjs";

export async function checkConsumerOrderReceipts(admin,web,{consumer,store,makeShipment}){
  const previous=process.env.WEB_CONSUMER_IDENTITY_SYNC,peer=randomUUID(),buyer=consumer.accountId;
  const stamp=Math.floor(Date.now()/1000),issuer=consumer.issuer,audience="synthetic-app";
  const keys=generateKeyPairSync("rsa",{modulusLength:2048}),jwk={...keys.publicKey.export({format:"jwk"}),kid:"local",alg:"RS256",use:"sig"};
  const identity=createJwtIdentityProvider({issuer,audience,fetch:async()=>Response.json({keys:[jwk]})});
  const jwt=id=>{const part=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
    const text=part({alg:"RS256",kid:"local"})+"."+part({sub:id,iss:issuer,aud:audience,iat:stamp,exp:stamp+300});
    return "Bearer "+text+"."+sign("RSA-SHA256",Buffer.from(text),keys.privateKey).toString("base64url");};
  const servers=[];
  async function endpoint(mode,db){
    const route=createCommerceRoutes({authenticate:req=>identity.authenticate(req.headers.authorization),readJsonBody,send,service:createCommerceService(createPostgresCommerceRepository(db))});
    const host=createServer(async(req,res)=>{initializeRequestContext(req,res);try{if(!await route({req,res,url:new URL(req.url,"http://127.0.0.1")}))res.writeHead(404).end();}catch(e){sendError(res,e);}});
    host.listen(0,"127.0.0.1");await once(host,"listening");servers.push(host);
    return async(actor,path,body,key,method=body?"POST":"GET")=>{
      process.env.WEB_CONSUMER_IDENTITY_SYNC=mode;
      const response=await fetch("http://127.0.0.1:"+host.address().port+path,{method,headers:{Authorization:jwt(actor),...(body?{"Content-Type":"application/json","Idempotency-Key":key}:{})},...(body?{body:JSON.stringify(body)}:{})});
      return {status:response.status,body:await response.json(),replay:response.headers.get("x-idempotency-replayed")};
    };
  }
  try{
    delete process.env.WEB_CONSUMER_IDENTITY_SYNC;
    const mine=randomUUID(),theirs=randomUUID(),mark=randomUUID(),first=await makeShipment(1),second=await makeShipment(1),sale=await makeShipment(1),refund=await makeShipment(1);
    await admin.query("insert into profiles(id,identity_subject,identity_issuer,display_name,account_domain) values($1,$1::uuid::text,$2,'Fixture peer','consumer')",[peer,issuer]);
    await admin.query("insert into notifications(id,user_id,type,title,body) values($1,$2,'order','A','Owned'),($3,$4,'order','B','Private')",[mine,buyer,theirs,peer]);
    const saleId=randomUUID();
    await admin.query(`insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount)
     values($1,$2,$3,$4,$5,$6,'refund_only','pending_merchant','quality','Buyer confirmation coexistence test',10)`,[saleId,'AS-'+saleId,sale.order,sale.shipment,buyer,store]);
    await admin.query("update orders set status='refunded',payment_status='refunded' where id=$1",[refund.order]);
    const old=await endpoint("legacy",admin),ordinary=await endpoint("restricted-v1",web);
    for(const client of [old,ordinary]){
      const orders=await client(buyer,"/api/orders?limit=50");assert.equal(orders.status,200);assert(orders.body.items.some(o=>o.id===first.order));
      assert.equal((await client(buyer,"/api/orders/"+first.order)).status,200);assert.equal((await client(peer,"/api/orders/"+first.order)).status,404);
      for(const [actor,notice,foreign] of [[buyer,mine,theirs],[peer,theirs,mine]]){
        const queue=await client(actor,"/api/notifications?limit=50");assert.equal(queue.status,200);
        assert(queue.body.items.some(n=>n.id===notice));assert(!queue.body.items.some(n=>n.id===foreign));
      }
    }
    const markRead=(client,key,ids)=>client(buyer,"/api/notifications/read",{ids,idempotency_key:key},key,"PATCH");
    const pair=await Promise.all([markRead(ordinary,mark,[theirs,mine]),markRead(ordinary,mark,[theirs,mine])]);
    assert.deepEqual(pair.map(x=>x.status),[200,200]);assert.deepEqual(pair.map(x=>x.replay).sort(),["false","true"]);
    assert.deepEqual(pair[0].body,{ok:true,updated_count:1,notification_ids:[mine]});
    const oldReplay=await markRead(old,mark,[theirs,mine]);assert.equal(oldReplay.replay,"true");assert.deepEqual(oldReplay.body,pair[0].body);
    assert.equal((await markRead(ordinary,mark,[mine])).status,409);
    assert.equal((await admin.query("select is_read from notifications where id=$1",[theirs])).rows[0].is_read,false);
    const confirm=(client,actor,order,key=randomUUID())=>client(actor,"/api/order-fulfillments/"+order.shipment+"/receipt-confirmation",{idempotency_key:key},key);
    assert.equal((await confirm(ordinary,peer,first)).status,404);
    const firstKey=randomUUID(),secondKey=randomUUID(),legacy=await confirm(old,buyer,first,firstKey);
    assert.equal(legacy.status,200);const migrated=await confirm(ordinary,buyer,first,firstKey);assert.equal(migrated.replay,"true");assert.deepEqual(legacy.body,migrated.body);
    const confirmed=await Promise.all([confirm(ordinary,buyer,second,secondKey),confirm(ordinary,buyer,second,secondKey)]);
    assert.deepEqual(confirmed.map(x=>x.status),[200,200]);assert.deepEqual(confirmed.map(x=>x.replay).sort(),["false","true"]);
    assert.deepEqual(confirmed[0].body,confirmed[1].body);assert.equal(confirmed[0].body.status,"completed");
    assert.deepEqual(Object.keys(confirmed[0].body).sort(),Object.keys(legacy.body).sort());
    for(const field of ["version","subtotal","created_at","updated_at","completed_at","shipped_at"])assert.equal(typeof confirmed[0].body[field],typeof legacy.body[field]);
    const replay=await confirm(old,buyer,second,secondKey);assert.equal(replay.replay,"true");assert.deepEqual(replay.body,confirmed[0].body);
    assert.equal((await confirm(ordinary,buyer,first,secondKey)).status,409);assert.equal((await confirm(ordinary,buyer,second)).status,409);
    assert.equal((await confirm(ordinary,buyer,refund)).status,409);
    // An open after-sale pauses automatic confirmation, while the original buyer action stays available.
    assert.equal((await confirm(ordinary,buyer,sale)).status,200);
    assert.equal((await admin.query("select status from after_sale_requests where id=$1",[saleId])).rows[0].status,"pending_merchant");
    for(const o of [first,second,sale]){
      const result=await admin.query("select o.status parent,f.status shipment,(select count(*)::int from commerce_outbox c where c.event_key='fulfillment.status:'||f.id||':completed' and c.user_id=$1 and c.payload#>>'{data,reason}'='buyer_confirmed') notices from order_fulfillments f join orders o on o.id=f.order_id where f.id=$2",[buyer,o.shipment]);
      assert.deepEqual(result.rows,[{parent:"completed",shipment:"completed",notices:1}]);
    }
    for(const q of ["select * from public.notifications limit 0","update public.notifications set is_read=true where false","select * from public.commerce_action_idempotency limit 0","update public.order_fulfillments set status='completed' where false"]){
      await assert.rejects(web.query(q),{code:"42501"});
    }
  }finally{
    for(const server of servers){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(previous===undefined)delete process.env.WEB_CONSUMER_IDENTITY_SYNC;else process.env.WEB_CONSUMER_IDENTITY_SYNC=previous;
  }
}
