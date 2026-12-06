import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {generateKeyPairSync,randomBytes,randomUUID,sign} from "node:crypto";
import {once} from "node:events";
import {chmodSync,chownSync,mkdirSync,rmSync,writeFileSync} from "node:fs";
import {createServer} from "node:http";
import {setTimeout as sleep} from "node:timers/promises";
import test from "node:test";
import {startAlipaySigningServer} from "../../server/candidates/alipay-signing-server.ts";
import {localAlipaySigning} from "../../server/integrations/alipay-signing.ts";
import {alipayAppKeys,alipayPlatformKeys,alipayOptions} from "../fixtures/alipay-app.ts";
import {alipayQueryBody,alipayQueryResponse} from "../fixtures/alipay-query.ts";
import {alipayNotification,alipayNotificationFields} from "../fixtures/alipay-notification.ts";
import {accountingFixture} from "../fixtures/alipay-accounting-db.mjs";

import {managementAccountId} from "../../server/context/management-account.ts";
import {afterSaleFingerprint,normalizeAfterSaleAction} from "../../server/context/after-sales.ts";
import {createIsolatedServiceIngress} from "../../server/api/isolated-service-ingress.ts";
import {createExternalAlipayRuntime} from "../../server/candidates/alipay-accounting-channel.ts";
import {createManagementIdentityProvider,authenticateManagementIdentity} from "../../server/engines/management-identity.ts";
import {createPostgresManagementAccountRepository} from "../../server/storage/postgres/management-account-repository.ts";
import {createPostgresPlatformGovernanceRepository} from "../../server/storage/postgres/platform-governance-repository.ts";
import {createPlatformAuthorizer} from "../../server/orchestration/platform-authorizer.ts";
import {createManagementOperationsAuthorization} from "../../server/api/routes/management-operations-authorization.ts";
import {createPostgresAfterSalesRepository} from "../../server/storage/postgres/after-sales-repository.ts";
import {createAfterSalesService} from "../../server/orchestration/after-sales-service.ts";
import {createAfterSalesRoutes} from "../../server/api/routes/after-sales-routes.ts";
import {createStripeRefundGateway} from "../../server/engines/refund-gateway.ts";
import {readJsonBody,send,sendError} from "../../server/api/http.mjs";

async function verifyLegacyNonfinancial(f,environment,credential,loopback){
  const provider=createManagementIdentityProvider(environment,"platform",async input=>{
    assert.equal(String(input),environment.PLATFORM_OIDC_JWKS_URL);
    return fetch(loopback+"/jwks");
  });
  const verify=req=>authenticateManagementIdentity(provider,req.headers.authorization);
  const authenticate=async req=>{
    const principal=await verify(req);await createPostgresManagementAccountRepository(f.db).assertAccess(principal);return principal;
  };
  const governance=createPostgresPlatformGovernanceRepository(f.db,true);
  const guard=createManagementOperationsAuthorization({authenticate,authorize:createPlatformAuthorizer(governance).authorize});
  const sales=createAfterSalesRoutes({authenticate,readJsonBody,send,service:createAfterSalesService(
    createPostgresAfterSalesRepository(f.db,true),createStripeRefundGateway({}),governance)});
  // The positive ordinary operation must succeed even with no accounting service available.
  const gateway=createExternalAlipayRuntime({path:"/nonexistent-reference-only/pay.sock",database:f.name,role:f.role,release:"d".repeat(40),token:"unused"});
  const ingress=createIsolatedServiceIngress({environment,payment:gateway,ordinaryRateIdentity:async()=>null,verifyToken:verify});
  const handler=ingress.before(async(req,res)=>{
    const context={req,res,url:new URL(req.url,"http://localhost")};
    await guard(context);assert.equal(await sales(context),true);
  });
  const server=createServer(async(req,res)=>{try{await handler(req,res);}catch(error){sendError(res,error);}});
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  try{
    const order=await f.order(),sale=await f.refund(order),key=randomUUID();
    await f.db.query("update after_sale_requests set status='pending_platform' where id=$1",[sale]);
    const call=()=>fetch("http://127.0.0.1:"+server.address().port+"/api/admin/after-sales/"+sale+"/actions",
      {method:"POST",headers:{authorization:credential,"content-type":"application/json","idempotency-key":key},
       body:JSON.stringify({action:"reject",note:"Synthetic rejection",idempotency_key:key})});
    for(const replay of ["false","true"]){
      const result=await call(),value=await result.json();assert.equal(result.status,200,JSON.stringify(value));
      assert.equal(result.headers.get("x-idempotency-replayed"),replay);assert.equal(value.id,sale);assert.equal(value.status,"rejected");
    }
    assert.equal((await f.db.query("select count(*)::int n from payment_refunds where after_sale_id=$1",[sale])).rows[0].n,0);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}

const source=process.env.DELETION_PROCESS_TEST_ADMIN_URL;
const b64=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
async function until(check,ms,diagnostic){const start=Date.now();while(Date.now()-start<ms){const v=await check();if(v)return v;await sleep(125);}assert.fail(await diagnostic());}
function child(env,uid,entrypoint="tests/fixtures/alipay-isolated-test-child.mjs"){
  const p=spawn(process.execPath,[entrypoint],{env:{PATH:process.env.PATH,...env},uid,gid:uid,stdio:["ignore","pipe","pipe"]});
  const exit=once(p,"exit");let logs="";p.stdout.on("data",c=>logs+=c);p.stderr.on("data",c=>logs+=c);
  return {p,exit,logs:()=>logs,async stop(){if(p.exitCode===null && p.signalCode===null)p.kill("SIGTERM");await exit;}};
}
for(const entry of ["dedicated","generic"])test("separate Alipay HTTP processes verify signed payments and query an ambiguous refund via "+entry+" entry",
 {skip:!source,timeout:150000},async()=>{
  assert.equal(process.platform,"linux");const f=await accountingFixture(source);
  const webUid=65534,payUid=61004,dir="/run/accounting-"+f.tag,notifyUrl="https://merchant.example.test/api/payments/provider-events/alipay";
  const jwt=generateKeyPairSync("rsa",{modulusLength:2048}),jwks={keys:[{...jwt.publicKey.export({format:"jwk"}),kid:"fixture",use:"sig",alg:"RS256"}]};
  const config=alipayOptions(),calls=[],failures=[];let queryIntent;let channel,service,web,signer,management;
  const directory=(path,uid,gid,mode)=>{mkdirSync(path);chownSync(path,uid,gid);chmodSync(path,mode);return path;};
  const privateFile=(path,contents,uid)=>{writeFileSync(path,contents,{mode:0o400});chownSync(path,uid,uid);return path;};
  try{
    directory(dir,0,0,0o711);
    const a=directory(dir+"/pay",payUid,payUid,0o700),w=directory(dir+"/web",webUid,webUid,0o700);
    const serviceSocket=directory(dir+"/bridge",payUid,webUid,0o2750)+"/pay.sock";
    const signingSocket=directory(dir+"/signer",0,payUid,0o2750)+"/signer.sock";
    signer=await startAlipaySigningServer(signingSocket,{appId:config.appId,sellerId:config.sellerId,notifyUrl,maxAmountMinor:100000,allowRefunds:true},localAlipaySigning(config.appPrivateKeyPem));
    chownSync(signingSocket,0,payUid);
    channel=createServer(async(req,res)=>{
      try{
        if(req.method==="GET" && req.url==="/jwks"){res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify(jwks));return;}
        assert.equal(req.url,"/channel");const chunks=[];for await(const c of req)chunks.push(c);
        const fields=new URLSearchParams(Buffer.concat(chunks).toString()),method=fields.get("method"),biz=JSON.parse(fields.get("biz_content"));
        assert.ok(fields.get("sign"));calls.push(method);
        if(method==="alipay.trade.query"){
          const collected=biz.out_trade_no===queryIntent,query=alipayQueryBody({out_trade_no:biz.out_trade_no,total_amount:"100.00",trade_no:collected?"2026090622001400000000000002":undefined,trade_status:collected?"TRADE_SUCCESS":"WAIT_BUYER_PAY",send_pay_date:collected?new Date(Date.now()+8*3600000-60000).toISOString().slice(0,19).replace("T"," "):undefined});
          res.writeHead(200,{"content-type":"application/json"}).end(alipayQueryResponse(JSON.stringify(query)).rawBody);return;
        }
        if(method==="alipay.trade.refund"){req.socket.destroy();return;}
        assert.equal(method,"alipay.trade.fastpay.refund.query");
        const raw=JSON.stringify({code:"10000",trade_no:"2026090622001400000000000001",out_trade_no:biz.out_trade_no,
          out_request_no:biz.out_request_no,total_amount:"100.00",refund_amount:"100.00",refund_status:"REFUND_SUCCESS"});
        const signature=sign("RSA-SHA256",Buffer.from(raw),alipayPlatformKeys.privateKey).toString("base64");
        res.writeHead(200,{"content-type":"application/json"}).end('{"alipay_trade_fastpay_refund_query_response":'+raw+',"sign":'+JSON.stringify(signature)+'}');
      }catch(error){failures.push(error.message);if(!res.destroyed)res.writeHead(500).end();}
    });
    channel.listen(0,"127.0.0.1");await once(channel,"listening");
    const token=randomBytes(32).toString("base64url"),url="http://127.0.0.1:"+channel.address().port;
    const common={PAYMENT_RUNTIME_DB_ROLE:f.role,PAYMENT_RUNTIME_DATABASE:f.name,PAYMENT_RUNTIME_SOCKET:serviceSocket,APP_RELEASE_SHA:"c".repeat(40)};
    const auth={OIDC_ISSUER_URL:f.issuer,OIDC_AUDIENCE:"consumer-app",OIDC_JWKS_URL:f.issuer+"/keys",
      PLATFORM_OIDC_ISSUER_URL:f.platformIssuer,PLATFORM_OIDC_AUDIENCE:"platform-api",PLATFORM_OIDC_CLIENT_ID:"admin-cli",PLATFORM_OIDC_JWKS_URL:f.platformIssuer+"/keys",MANAGEMENT_ACCOUNTS_ENABLED:"true"};
    const publicKey=key=>key.export({type:"spki",format:"pem"});
    const alipay=privateFile(a+"/alipay.json",JSON.stringify({appId:config.appId,sellerId:config.sellerId,keyMode:"public_key",notifyUrl,signerSocketPath:signingSocket,
      alipayPublicKeyPath:privateFile(a+"/platform.pem",publicKey(alipayPlatformKeys.publicKey),payUid),registeredAppPublicKeyPath:privateFile(a+"/app.pem",publicKey(alipayAppKeys.publicKey),payUid)}),payUid);
    const dbFile=privateFile(a+"/dsn",f.dsn,payUid);
    const {verifyExternalPaymentLogin}=await import("../../server/candidates/alipay-accounting-channel.ts");
    await assert.rejects(verifyExternalPaymentLogin(f.db,{database:f.name,role:f.role}),/PAYMENT_RUNTIME_WEB_PRIVILEGES_INVALID/u);
    const env={...auth,...common,PAYMENT_RUNTIME_MODE:"accounting",PAYMENT_RUNTIME_DATABASE_URL_FILE:dbFile,
      ALIPAY_SERVER_CONFIG_PATH:alipay,PAYMENT_RUNTIME_TOKEN_FILE:privateFile(a+"/token",token,payUid),FIXTURE_COMPONENT:"accounting",FIXTURE_LOOPBACK:url};
    service=child(env,payUid);await until(()=>{if(service.p.exitCode!==null)assert.fail(service.logs());return service.logs().includes("PAYMENT_RUNTIME_STARTED");},10000,service.logs);
    const duplicate=child(env,payUid);const [dupCode]=await duplicate.exit;assert.equal(dupCode,1);assert.match(duplicate.logs(),/PAYMENT_RUNTIME_ALREADY_ACTIVE/u);
    const bookEnv={},protectedFiles=[alipay,dbFile,signingSocket];
    if(entry==="generic"){
      const login=await f.managementLogin(),managementUid=61005;
      bookEnv.MANAGEMENT_READ_SOCKET=directory(dir+"/read-bridge",managementUid,webUid,0o2750)+"/reports.sock";
      const managementDsn=privateFile(directory(dir+"/read-secret",managementUid,managementUid,0o700)+"/database",login.dsn,managementUid);
      protectedFiles.push(managementDsn);
      management=child({...auth,...bookEnv,STORE_OIDC_ISSUER_URL:"https://store.fixture.test",STORE_OIDC_JWKS_URL:"https://store.fixture.test/keys",
        STORE_OIDC_AUDIENCE:"store-api",STORE_OIDC_CLIENT_ID:"store-book",FIXTURE_COMPONENT:"management",FIXTURE_PUBLIC_JWKS:JSON.stringify(jwks),
        MANAGEMENT_READ_DATABASE:f.name,MANAGEMENT_READ_DB_ROLE:login.role,MANAGEMENT_READ_DATABASE_URL_FILE:managementDsn},
        managementUid,"tests/fixtures/management-read-child.mjs");
      await until(()=>{if(management.p.exitCode!==null)assert.fail(management.logs());return management.logs().includes("MANAGEMENT_BOOK_STARTED");},10000,management.logs);
    }
    web=child({...auth,...common,...bookEnv,FIXTURE_LOOPBACK:url,DATABASE_URL:f.webDsn,PAYMENT_RUNTIME_MODE:"external",PAYMENT_RUNTIME_TOKEN_FILE:privateFile(w+"/token",token,webUid),
      FIXTURE_COMPONENT:"web",PROTECTED_FILES:JSON.stringify(protectedFiles)},webUid);
    const port=await until(()=>{if(web.p.exitCode!==null)assert.fail(web.logs());return /"port":(\d+)/u.exec(web.logs())?.[1];},10000,web.logs);
    const base="http://127.0.0.1:"+port;
    await until(async()=>(await (await fetch(base+"/ready")).json()).workerReady,15000,()=>service.logs()+web.logs());
    function bearer(sub,platform=false,aal="aal1"){const at=Math.floor(Date.now()/1000),h=b64({alg:"RS256",kid:"fixture"}),b=b64({iss:platform?f.platformIssuer:f.issuer,
      aud:platform?"platform-api":"consumer-app",azp:platform?"admin-cli":"app",sub,aal,iat:at,exp:at+600});return "Bearer "+h+"."+b+"."+sign("RSA-SHA256",Buffer.from(h+"."+b),jwt.privateKey).toString("base64url");}
    const call=async(path,method,auth,body,key,form=false)=>{
      const r=await fetch(base+path,{method,headers:{...(auth?{authorization:auth}:{}),...(key?{"idempotency-key":key}:{}),"content-type":form?"application/x-www-form-urlencoded; charset=UTF-8":"application/json"},
        ...(body===undefined?{}:{body:form?body:JSON.stringify(body)})});
      const text=await r.text();return {status:r.status,text,ordinary:r.headers.has("x-fixture-original-handler"),data:r.headers.get("content-type")?.startsWith("application/json")?JSON.parse(text):null};};
    const target=await f.order(),order="/api/orders/"+target.id,owner=bearer(f.buyer),key=randomUUID();
    assert.equal((await call(order+"/payment-intents","POST",null,{provider:"alipay"},key)).status,401);
    const first=await call(order+"/payment-intents","POST",owner,{provider:"alipay"},key);assert.equal(first.status,201,first.text);
    assert.equal((await call(order+"/payment-intents","POST",owner,{provider:"alipay"},key)).status,200);
    const action=order+"/payment-intents/by-idempotency/"+key+"/alipay-app-action";
    assert.equal((await call(action,"GET",owner)).data.action.type,"alipay_app");
    assert.equal((await call(action,"GET",bearer(f.peer))).status,404);
    assert.equal((await call(action,"GET",bearer(randomUUID()))).status,403);
    const payment=(await f.db.query("select id from payments where order_id=$1",[target.id])).rows[0].id,china=delta=>new Date(Date.now()+8*3600000+delta).toISOString().slice(0,19).replace("T"," ");
    const fields=alipayNotificationFields({out_trade_no:payment.replaceAll("-",""),total_amount:"100.00",notify_id:randomUUID(),gmt_create:china(-120000),gmt_payment:china(-60000),notify_time:china(0)});
    const post=raw=>call("/api/payments/provider-events/alipay","POST",null,raw,undefined,true);
    for(const invalid of [Buffer.from("trade_status=TRADE_SUCCESS"),alipayNotification({...fields,seller_id:"2088000000000002"}).rawBody,alipayNotification(fields,alipayAppKeys.privateKey).rawBody])
      assert.notEqual((await post(invalid)).text,"success");
    assert.equal((await f.db.query("select payment_status from orders where id=$1",[target.id])).rows[0].payment_status,"unpaid");
    const signed=alipayNotification(fields).rawBody;
    for(let i=0;i<2;i++){const receipt=await post(signed);assert.equal(receipt.status,200,receipt.text);assert.equal(receipt.text,"success");}
    assert.equal((await call(order+"/payment/refresh","POST",owner,{})).data.order.paymentStatus,"paid");
    assert.equal((await f.db.query("select count(*)::int n from commerce_outbox where event_key like 'payment.confirmed:%' and payload->'data'->>'order_id'=$1",[target.id])).rows[0].n,1);
    const queried=await f.order(),queryPath="/api/orders/"+queried.id;
    const reservation=await call(queryPath+"/payment-intents","POST",owner,{provider:"alipay"},randomUUID());assert.equal(reservation.status,201,reservation.text);
    queryIntent=(await f.db.query("select id from payments where order_id=$1",[queried.id])).rows[0].id.replaceAll("-","");
    const reconciled=await call(queryPath+"/payment/refresh","POST",owner,{});assert.equal(reconciled.status,200,reconciled.text);assert.equal(reconciled.data.order.paymentStatus,"paid");
    assert.equal((await f.db.query("select signature_verified from payment_provider_events where order_id=$1 and verification_method='provider_query'",[queried.id])).rows[0].signature_verified,true);
    const sale=await f.refund(target),path="/api/admin/after-sales/"+sale+(entry==="dedicated"?"/alipay-refund":"/actions"),refundKey=randomUUID();
    const cmd=entry==="dedicated"?{}:{action:"prepare_refund",note:"Synthetic approved refund",evidence:{},logistics:{},approvedAmount:null,idempotency_key:refundKey};
    assert.equal((await call(path,"POST",owner,cmd,refundKey)).status,401);
    assert.equal((await call(path,"POST",bearer(f.manager,true),cmd,refundKey)).status,403);
    const admin=bearer(f.manager,true,"aal2");
    await f.db.query("update platform_admin_role_assignments set status='revoked',revoked_at=now() where user_id=$1 and role='finance_operator'",[f.managerId]);
    assert.equal((await call(path,"POST",admin,cmd,refundKey)).status,403);
    await f.db.query("update platform_admin_role_assignments set status='active',revoked_at=null where user_id=$1 and role='finance_operator'",[f.managerId]);
    const lost=(pathname,method,body,key)=>fetch(base+pathname,{method,headers:{authorization:admin,
      "x-fixture-drop-response":"once","content-type":"application/json",...(key?{"idempotency-key":key}:{})},
      ...(body===undefined?{}:{body:JSON.stringify(body)})});
    let pageCursor,openedCase,decodeAfterSaleRequest;
    if(entry==="generic"){
      ({decodeAfterSaleRequest}=await import("../../clients/after-sales/contract.ts"));
      const list="/api/admin/after-sales",exchange=await f.refund(queried);
      await f.db.query("update after_sale_requests set request_type='exchange',status='pending_platform',reason_code='size' where id=$1",[exchange]);
      const firstDetail=await call(list+"/"+sale,"GET",admin),queue=await call(list+"?limit=1","GET",admin);
      assert.equal(firstDetail.status,200,firstDetail.text);assert.equal(queue.status,200,queue.text);
      assert.equal(firstDetail.ordinary,false);assert.equal(queue.ordinary,false);
      assert.equal(firstDetail.data.id,sale);assert.equal(firstDetail.data.status,"approved_pending_refund");
      openedCase=decodeAfterSaleRequest(firstDetail.data,target.id);
      assert.equal(Object.keys(firstDetail.data).length,20);assert.equal(queue.data.items.length,1);
      pageCursor=queue.data.next_cursor;assert.ok(pageCursor);
      const next=await call(list+"?limit=1&cursor="+pageCursor,"GET",admin);assert.equal(next.status,200,next.text);
      assert.equal(next.data.next_cursor,null);
      assert.deepEqual([queue.data.items[0].id,next.data.items[0].id].sort(),[sale,exchange].sort());
      const filtered=await call(list+"?status=pending_platform&reason_code=size&orderId="+queried.id,"GET",admin);
      assert.equal(filtered.status,200,filtered.text);assert.deepEqual(filtered.data.items.map(r=>[r.id,r.request_type]),[[exchange,"exchange"]]);
      assert.equal(decodeAfterSaleRequest(filtered.data.items[0],queried.id).id,exchange);
      assert.equal((await call(list+"/"+exchange,"GET",admin)).data.request_type,"exchange");
      assert.equal((await call(list+"?reason_code=size&cursor="+pageCursor,"GET",admin)).status,400);
      assert.equal((await call(list+"/"+randomUUID(),"GET",admin)).status,404);
      assert.equal((await call(list,"GET",owner)).status,401);
      assert.equal((await call(list,"GET",bearer(f.manager,true))).status,403);
      await assert.rejects(lost(path,"POST",cmd,refundKey));
      assert.equal((await f.db.query("select count(*)::int n from payment_refunds where after_sale_id=$1",[sale])).rows[0].n,1);
    }
    const approved=await call(path,"POST",admin,cmd,refundKey);assert.equal(approved.status,200,approved.text);
    const id=entry==="dedicated"?approved.data.refundId:(await f.db.query("select id from payment_refunds where after_sale_id=$1",[sale])).rows[0]?.id;
    assert.ok(id);
    if(entry==="generic"){
      assert.equal(approved.ordinary,false);assert.equal(approved.data.id,sale);
      assert.equal(approved.data.request_no,"SALE-"+sale);assert.equal(approved.data.order_id,target.id);
      assert.equal(approved.data.fulfillment_id,target.fulfillment);assert.equal(approved.data.request_type,"cancel_refund");
      assert.equal(approved.data.status,"refund_processing");assert.equal(approved.data.store_name,"Synthetic");
      const submittedCase=decodeAfterSaleRequest(approved.data,target.id);
      for(const field of ["id","request_no","order_id","fulfillment_id","request_type","reason","requested_amount","created_at"]){
        assert.equal(submittedCase[field],openedCase[field],field);
      }
      assert.ok(submittedCase.version>openedCase.version);
      assert.equal(approved.data.requested_amount,100);assert.equal(approved.data.approved_amount,100);
      assert.ok(Date.parse(approved.data.updated_at));assert.ok(Date.parse(approved.data.refund_due_at));
      assert.deepEqual(Object.keys(approved.data).sort(),["id","request_no","order_id","fulfillment_id","request_type","status",
        "reason","reason_code","requested_amount","approved_amount","version","created_at","updated_at","response_due_at",
        "return_due_at","refund_due_at","refund_confirmed_at","resolved_at","store_name","fulfillment_status"].sort());
      const detail="/api/admin/after-sales/"+sale,proofPath=detail+"/action-receipts/"+refundKey;
      await assert.rejects(lost(proofPath,"GET"));
      const proof=await call(proofPath,"GET",admin),authority=await call(detail,"GET",admin);
      assert.equal(proof.status,200,proof.text);assert.equal(proof.ordinary,false);assert.equal(authority.status,200,authority.text);
      assert.equal(authority.ordinary,false);assert.equal(authority.data.id,sale);assert.equal(authority.data.order_id,target.id);
      assert.equal(authority.data.request_no,approved.data.request_no);assert.equal(authority.data.version,approved.data.version);
      assert.deepEqual(Object.keys(authority.data).sort(),Object.keys(approved.data).sort());
      assert.deepEqual(decodeAfterSaleRequest(authority.data,target.id),submittedCase);
      assert.equal(proof.data.request_fingerprint,afterSaleFingerprint({id:sale,requested:"platform",...normalizeAfterSaleAction(cmd,refundKey)}));
      assert.equal(proof.data.kind,"refund_command");assert.equal(proof.data.request_id,sale);assert.equal(proof.data.idempotency_key,refundKey);
      assert.deepEqual((await call(proofPath,"GET",admin)).data,proof.data);
      const second=randomUUID(),secondId=managementAccountId("platform",f.platformIssuer,second);
      await f.db.query("insert into profiles(id,identity_issuer,identity_subject,account_domain,display_name) values($1,$2,$3,'platform','Peer finance')",[secondId,f.platformIssuer,second]);
      await f.db.query("insert into management_accounts(id,account_domain,identity_subject,identity_issuer,display_name) values($1,'platform',$2,$3,'Peer finance')",[secondId,second,f.platformIssuer]);
      await f.db.query("insert into account_roles(user_id,role,active,source) values($1,'admin',true,'synthetic')",[secondId]);
      for(const role of ["order_operator","finance_operator"])await f.db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,$2,'active',$1,'synthetic')",[secondId,role]);
      const otherSigner=bearer(second,true,"aal2");
      const foreignProof=await call(proofPath,"GET",otherSigner);assert.equal(foreignProof.ordinary,true);assert.notEqual(foreignProof.status,200);
      const sharedCase=await call(detail,"GET",otherSigner);assert.equal(sharedCase.status,200,sharedCase.text);
      assert.deepEqual(Object.keys(sharedCase.data).sort(),Object.keys(approved.data).sort());
      const badCursor=await call("/api/admin/after-sales?limit=1&cursor="+pageCursor,"GET",otherSigner);
      assert.equal(badCursor.status,400,badCursor.text);
      const mismatched=await call(detail+"/action-receipts/"+randomUUID(),"GET",admin);
      assert.equal(mismatched.ordinary,true);assert.notEqual(mismatched.status,200);
      for(const role of ["finance_operator","order_operator"]){
        await f.db.query("update platform_admin_role_assignments set status='revoked',revoked_at=now() where user_id=$1 and role=$2",[f.managerId,role]);
        const denied=await call(proofPath,"GET",admin);assert.equal(denied.status,403,denied.text);assert.equal(denied.ordinary,false);
        for(const readPath of [detail,"/api/admin/after-sales"]){
          const view=await call(readPath,"GET",admin);assert.equal(view.status,role==="order_operator"?403:200,view.text);assert.equal(view.ordinary,false);
        }
        await f.db.query("update platform_admin_role_assignments set status='active',revoked_at=null where user_id=$1 and role=$2",[f.managerId,role]);
      }
      const duplicates=await Promise.all([call(path,"POST",admin,cmd,refundKey),call(path,"POST",admin,cmd,refundKey)]);
      for(const dup of duplicates){assert.equal(dup.status,200,dup.text);assert.equal(dup.data.id,sale);assert.equal(dup.ordinary,false);}
      const keyConflict=await call(path,"POST",admin,{...cmd,note:"changed"},refundKey);
      assert.equal(keyConflict.status,409,keyConflict.text);assert.equal(keyConflict.ordinary,false);
      const retryKey=randomUUID(),retry=await call(path,"POST",admin,{...cmd,action:"retry_refund",idempotency_key:retryKey},retryKey);
      assert.equal(retry.status,409,retry.text);assert.equal(retry.data.code,"ALIPAY_REFUND_RETRY_REQUIRES_RECHECK");assert.equal(retry.ordinary,false);
      const nonfinancial=await call(path,"POST",owner,{...cmd,action:"approve"},refundKey);
      assert.equal(nonfinancial.status,401,nonfinancial.text);
      const legacy=await call(path,"POST",admin,{...cmd,action:"approve"},refundKey);
      assert.equal(legacy.ordinary,true);assert.notEqual(legacy.status,200);
      const foreign=await f.order(),foreignSale=await f.refund(foreign),foreignKey=randomUUID();
      await f.db.query(`insert into payments(order_id,provider,amount,amount_minor,currency,status,idempotency_key,request_fingerprint)
        values($1,'stripe',100,10000,'CNY','succeeded',$2,$3)`,[foreign.id,randomUUID(),"d".repeat(64)]);
      const foreignResponse=await call("/api/admin/after-sales/"+foreignSale+"/actions","POST",admin,{...cmd,idempotency_key:foreignKey},foreignKey);
      assert.equal(foreignResponse.ordinary,true,foreignResponse.text);
      assert.equal((await f.db.query("select count(*)::int n from payment_refunds where after_sale_id=$1",[foreignSale])).rows[0].n,0);
      const unknownKey=randomUUID(),unknown=await call("/api/admin/after-sales/"+randomUUID()+"/actions","POST",admin,{...cmd,idempotency_key:unknownKey},unknownKey);
      assert.equal(unknown.status,409,unknown.text);assert.equal(unknown.ordinary,false);
      // A separate legacy reference has its pre-existing authority only on this disposable database.
      // Its positive nonfinancial transition checks the body survives classification, using actual auth and SQL.
      await verifyLegacyNonfinancial(f,auth,admin,url);

      assert.equal((await f.db.query("select count(*)::int n from payment_refunds where after_sale_id=$1",[sale])).rows[0].n,1);
      assert.equal((await f.db.query("select count(*)::int n from after_sale_events where request_id=$1 and action='prepare_refund'",[sale])).rows[0].n,1);
    }
    await until(async()=>calls.includes("alipay.trade.refund"),15000,()=>service.logs()+JSON.stringify(failures));
    await service.stop();service=child(env,payUid);
    await until(async()=>(await f.db.query("select status from payment_refunds where id=$1",[id])).rows[0]?.status==="succeeded",65000,async()=>JSON.stringify({methods:calls,failures,logs:service.logs(),status:(await f.db.query("select status from payment_refunds where id=$1",[id])).rows}));
    assert.deepEqual(calls.filter(m=>m!=="alipay.trade.query"),["alipay.trade.refund","alipay.trade.fastpay.refund.query"]);assert.deepEqual(failures,[]);
    assert.equal((await f.db.query("select count(*)::int n from store_settlement_entries where payment_refund_id=$1",[id])).rows[0].n,2);
    assert.equal(Number((await f.db.query("select stock from product_variants where id=$1",[target.variant])).rows[0].stock),11);
    if(entry==="generic"){
      const final=await call("/api/admin/after-sales/"+sale,"GET",admin);
      assert.equal(final.status,200,final.text);assert.equal(final.data.status,"refund_confirmed");
    }
    await service.stop();service=null;
    await until(async()=>!(await (await fetch(base+"/ready")).json()).workerReady,12000,web.logs);
    assert.equal((await post(signed)).status,503);
    if(entry==="generic"){
      const offline=await call("/api/admin/after-sales/"+sale+"/action-receipts/"+refundKey,"GET",admin);
      assert.equal(offline.status,503,offline.text);assert.equal(offline.ordinary,false);
      assert.equal((await call("/api/admin/after-sales","GET",admin)).status,200);
      await management.stop();management=null;
      for(const route of ["/api/admin/after-sales","/api/admin/after-sales/"+sale]){
        const unavailable=await call(route,"GET",admin);assert.equal(unavailable.status,503,unavailable.text);assert.equal(unavailable.ordinary,false);
      }
    }
  }finally{
    await web?.stop();await management?.stop();await service?.stop();await signer?.stop();
    if(channel){channel.closeAllConnections();await new Promise(resolve=>channel.close(resolve));}
    await f.close();rmSync(dir,{recursive:true,force:true});
  }
});
