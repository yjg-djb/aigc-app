// Runs only inside the isolated fixture network with its synthetic identities.
import assert from 'node:assert/strict';
import https from 'node:https';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {managementAccountId} from '/app/server/context/management-account.ts';
import {createPostgresDatabase} from '/app/server/storage/postgres/database.ts';
import {createPostgresAiGenerationRepository} from '/app/server/storage/postgres/ai-generation-repository.ts';
const db=createPostgresDatabase({connectionString:'postgresql://postgres:'+'1'.repeat(64)+'@app-db:5432/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'});
const host='https://staging.fcztcx.com/mobile-candidate/auth/realms/',issuer=host+'ido-candidate-34bcd68236c945dcaa6c181b1d505867',adminIssuer=host+'ido-platform';
const legacy=randomUUID(),fresh=randomUUID(),subject=randomUUID(),admin=managementAccountId('platform',adminIssuer,subject),now=Math.floor(Date.now()/1000);
const claims=(sub,platform=false)=>({iss:platform?adminIssuer:issuer,sub,aud:platform?'ido-platform-api':'ido-app-api',azp:platform?'ido-platform':'ido-mobile',iat:now,exp:now+600,auth_time:now,acr:'2',amr:['pwd','otp'],name:'Synthetic quota verification'});
const token=async c=>(await (await fetch('http://identity:8080/__fixture/token?claims='+encodeURIComponent(JSON.stringify(c)))).json()).token;
async function call(path,bearer,method='GET',body){
 return new Promise((resolve,reject)=>{const b=body===undefined?undefined:JSON.stringify(body);const q=https.request({hostname:'staging.fcztcx.com',ca:readFileSync('/fixture/ca.pem'),path:'/mobile-candidate/app-api'+path,method,headers:{Authorization:'Bearer '+bearer,'Content-Type':'application/json',...(body?.idempotency_key?{'Idempotency-Key':body.idempotency_key}:{})}},r=>{let chunks=[];r.on('data',x=>chunks.push(x));r.on('end',()=>resolve({status:r.statusCode,body:JSON.parse(Buffer.concat(chunks).toString())}));});q.on('error',reject);q.end(b);});
}
try{
 await db.query("insert into profiles(id,identity_issuer,identity_subject,display_name) values($1::uuid,$2,$3,'Historical quota fixture')",[legacy,issuer,legacy]);
 await db.query("insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'Quota fixture administrator')",[admin,adminIssuer,subject]);
 await db.query("insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'Quota fixture administrator')",[admin,adminIssuer,subject]);
 await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'Synthetic local quota verification')",[admin]);
 const at=await token(claims(subject,true)),lt=await token(claims(legacy)),ft=await token(claims(fresh));
 const detail=await call('/api/admin/users/'+legacy,at);assert.equal(detail.status,200,JSON.stringify(detail));assert.equal(detail.body.quota.available_credits,100);
 const mutation={action:'quota',expected_version:1,reason:'Synthetic local quota verification',idempotency_key:randomUUID(),daily_limit:4,active_limit:2,credit_delta:5,expires_at:new Date(Date.now()+7*86400000).toISOString()};
 for(let i=0;i<2;i++){const v=await call('/api/admin/users/'+legacy,at,'PATCH',mutation);assert.equal(v.status,200,JSON.stringify(v));}
 const again=await call('/api/admin/users/'+legacy,at);assert.equal(again.body.quota.available_credits,105);assert.equal(again.body.quota.quota_version,2);
 const credits=await call('/api/ai/designer/sessions/credits',lt);assert.equal(credits.status,200,JSON.stringify(credits));assert.equal(credits.body.availableCredits,105);
 const account=await call('/api/account',ft);assert.equal(account.status,200,JSON.stringify(account));assert.equal((await db.query('select available_credits from ai_credit_accounts where user_id=$1',[fresh])).rows[0]?.available_credits,100);
 assert.notEqual((await call('/api/admin/users/'+legacy,lt)).status,200);
 assert.equal((await db.query('select count(*)::int n from ai_credit_accounts where user_id=$1',[admin])).rows[0].n,0);
 const ai=createPostgresAiGenerationRepository(db);const admission=kind=>({id:randomUUID(),kind,prompt:'local fixture',input:{},fingerprint:'a'.repeat(64),priceVersion:'local-quota',estimatedCredits:1,provider:'synthetic',model:'no-provider-call',mode:'live',safety:{decision:'allow',categories:[],ruleIds:[],policyVersion:'local',fingerprint:'a'.repeat(64)}});
 await ai.admit(legacy,admission('product'));await ai.admit(legacy,admission('scene'));
 await assert.rejects(ai.admit(legacy,admission('product')),e=>e.code==='AI_ACTIVE_LIMIT_EXCEEDED');
 const final=await call('/api/admin/users/'+legacy,at);assert.equal(final.body.quota.available_credits,103);assert.equal(final.body.quota.reserved_credits,2);assert.equal(final.body.quota.active_count,2);
 console.log(JSON.stringify({status:'quota-real-http-and-0148-smoke-passed',freshIdentity:true,historicalAdminRead:true,versionedEdit:true,idempotentReplay:true,appCredits:true,consumerCannotAdmin:true,managementDomainIsolated:true,creationAndDisplayShareAccount:true,activeLimitEnforced:true,realApi:true,realEdge:true,syntheticIdentity:true,providerCalls:0,serverChanged:false}));
}finally{await db.close();}
