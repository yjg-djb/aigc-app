import assert from "node:assert/strict";
import test from "node:test";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {generateKeyPairSync,sign} from "node:crypto";
import {mkdirSync,chmodSync,chownSync,statSync,rmSync,writeFileSync} from "node:fs";
import {setTimeout as sleep} from "node:timers/promises";
import {accountingFixture} from "../fixtures/alipay-accounting-db.mjs";

const source=process.env.MANAGEMENT_PROCESS_TEST_ADMIN_URL;
function child(uid,env) {
  const handle=spawn(process.execPath,["tests/fixtures/management-read-child.mjs"],{uid,gid:uid,env:{PATH:process.env.PATH,...env},stdio:["ignore","pipe","pipe"]});
  const exit=once(handle,"exit");let output="";
  handle.stdout.on("data",v=>output+=v);handle.stderr.on("data",v=>output+=v);
  return {async wait(pattern){for(let i=0;i<100 && handle.exitCode===null;i++){const match=pattern.exec(output);if(match)return match;await sleep(100);}throw Error("Local management verifier did not start: "+output);},
    async stop(){if(handle.exitCode===null && handle.signalCode===null)handle.kill("SIGTERM");await exit;}};
}
test("a distinct Unix account authenticates registered management reports, and ordinary Web only forwards them",{skip:!source,timeout:90000},async()=>{
  assert.equal(process.platform,"linux");const f=await accountingFixture(source);
  const dir="/run/management-"+f.tag,webUid=65534,serviceUid=61005;
  let service,web;
  try{
    const {role,dsn}=await f.managementLogin();
    const order=await f.order(), keys=generateKeyPairSync("rsa",{modulusLength:2048}),publicKeys=JSON.stringify({keys:[{...keys.publicKey.export({format:"jwk"}),kid:"only-for-test",alg:"RS256",use:"sig"}]});
    mkdirSync(dir,{mode:0o711});const secretDir=dir+"/management",bridge=dir+"/bridge",socket=bridge+"/reports.sock";
    mkdirSync(secretDir);chownSync(secretDir,serviceUid,serviceUid);chmodSync(secretDir,0o700);
    mkdirSync(bridge);chownSync(bridge,serviceUid,webUid);chmodSync(bridge,0o2750);
    const sale=await f.refund(order);
    const creds=secretDir+"/database";writeFileSync(creds,dsn,{mode:0o400});chownSync(creds,serviceUid,serviceUid);
    const scopes={STORE_OIDC_ISSUER_URL:"https://store.fixture.test",PLATFORM_OIDC_ISSUER_URL:f.platformIssuer,STORE_OIDC_AUDIENCE:"store-api",PLATFORM_OIDC_AUDIENCE:"platform-api",STORE_OIDC_CLIENT_ID:"store-book",PLATFORM_OIDC_CLIENT_ID:"platform-book",STORE_OIDC_JWKS_URL:"https://store.fixture.test/keys",PLATFORM_OIDC_JWKS_URL:"https://platform.fixture.test/keys"};
    service=child(serviceUid,{...scopes,FIXTURE_COMPONENT:"management",FIXTURE_PUBLIC_JWKS:publicKeys,MANAGEMENT_READ_DATABASE:f.name,MANAGEMENT_READ_DB_ROLE:role,MANAGEMENT_READ_DATABASE_URL_FILE:creds,MANAGEMENT_READ_SOCKET:socket});
    await service.wait(/MANAGEMENT_BOOK_STARTED/u);
    assert.equal(statSync(bridge).mode & 0o7777,0o2750);assert.equal(statSync(socket).uid,serviceUid);assert.equal(statSync(socket).gid,webUid);assert.equal(statSync(socket).mode&0o777,0o660);
    for(const entry of ["companion","ordinary"]){
    web=child(webUid,{...scopes,DATABASE_URL:f.webDsn,FIXTURE_PUBLIC_JWKS:publicKeys,FIXTURE_ENTRY:entry,FIXTURE_COMPONENT:"web",FIXTURE_DENIED_FILE:creds,WEB_CONSUMER_IDENTITY_SYNC:"restricted-v1",MANAGEMENT_READ_SOCKET:socket});
    const port=(await web.wait(/"fixturePort":(\d+)/u))[1],base="http://127.0.0.1:"+port,path="/api/admin/orders/"+order.id;
    const anonymous=await fetch(base+path);assert.equal(anonymous.status,401,await anonymous.text());assert.equal(anonymous.headers.get("x-ratelimit-limit"),"200");
    const now=Math.floor(Date.now()/1000), encode=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
    const unsigned=encode({alg:"RS256",kid:"only-for-test"})+"."+encode({iss:f.platformIssuer,sub:f.manager,aud:scopes.PLATFORM_OIDC_AUDIENCE,azp:scopes.PLATFORM_OIDC_CLIENT_ID,iat:now,exp:now+300,auth_time:now,aal:"aal2"});
    const authorization="Bearer "+unsigned+"."+sign("RSA-SHA256",Buffer.from(unsigned),keys.privateKey).toString("base64url");
    const good=await fetch(base+path,{headers:{authorization,"x-request-id":"unix-scope-verification"}});
    assert.equal(good.status,200);assert.equal(good.headers.get("x-ratelimit-limit"),"101");assert.equal(good.headers.get("x-trace-id"),"unix-scope-verification");assert.ok(JSON.stringify(await good.json()).includes(order.id));
    assert.equal((await fetch(base+"/api/admin/settlement-reconciliations/export.csv",{headers:{authorization}})).status,200);
    for(const route of ["/api/admin/after-sales","/api/admin/after-sales/"+sale]){
      const result=await fetch(base+route,{headers:{authorization}});
      assert.equal(result.status,200,await result.text());assert.equal(result.headers.get("cache-control"),"no-store");
    }
    await f.db.query("update management_accounts set status='suspended' where id=$1",[f.managerId]);
    assert.equal((await fetch(base+path,{headers:{authorization}})).status,403);
    assert.equal((await fetch(base+"/api/admin/after-sales/"+sale,{headers:{authorization}})).status,403);
    await f.db.query("update management_accounts set status='active' where id=$1",[f.managerId]);
    const unclaimed=await fetch(base+"/api/admin/settlement-batches",{method:"POST",headers:{authorization}});
    assert.equal(unclaimed.headers.get("x-local-original-gate"),entry);assert.ok(unclaimed.status>=400);
    if(entry==="ordinary"){
      await service.stop();service=undefined;
      const offline=await fetch(base+path,{headers:{authorization}});assert.equal(offline.status,503);assert.equal(offline.headers.get("x-local-original-gate"),null);
    }
    await web.stop();web=undefined;
    }
  }finally{
    try{await web?.stop();await service?.stop();}finally{rmSync(dir,{force:true,recursive:true});await f.close();}
  }
});

