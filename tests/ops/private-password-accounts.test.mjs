import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { provisionPrivateAccounts } from '../../ops/management/private-password-accounts.mjs';

const adminName = 'alipay-recovery-' + 'a'.repeat(24), secret = 'b'.repeat(64);
const password = 'Aa1!' + 'x'.repeat(32);
const input = { consumer:'13800000001', store:'13800000002', platform:'owner@example.test', platformDisplayName:'Owner' };
const options = { input, adminName, secret, passwords:{ consumer:password, store:password, platform:password } };
function fixture({ collision=false, lostPost=false, revokeFails=false, staleToken=false }={}) {
  const rows = new Map(), events = [], claims=new Map(); let revoked=false, waited=0;
  let profile = {attributes:[{name:'email',required:{roles:['user']},validations:{email:{}}},{name:'firstName',required:{roles:['user']}}],groups:[]};
  const adminId=randomUUID();
  const request=async(path,method='GET',data)=>{
    if (path.endsWith('/token')) return revoked ? {status:401} : {status:200,value:{access_token:'PRIVATE_TOKEN',expires_in:60}};
    if (revoked && (!staleToken || waited>=62000)) return {status:401};
    if (path.includes('/master/clients')) {
      if (method==='DELETE') { events.push('revoke'); if(revokeFails)throw Error('unknown'); revoked=true; return {status:204}; }
      return {status:200,value:[{id:adminId,clientId:adminName}]};
    }
    const key=path.split('?')[0];
    if(path.endsWith('/users/profile')) {
      if(method==='PUT'){events.push('profile');profile=structuredClone(data);}
      return {status:200,value:structuredClone(profile)};
    }
    if(method==='POST') {
      events.push('POST'); rows.set(key,{...data,id:randomUUID()});
      if(lostPost)throw Error('response lost after commit');
      return {status:201};
    }
    if(collision && path.includes('ido-platform'))return {status:200,value:[{id:randomUUID()}]};
    return {status:200,value:rows.has(key)?[rows.get(key)]:[]};
  };
  return {request,events,rows,claims,reviveAdmin:()=>{revoked=false;waited=0;},profile:()=>structuredClone(profile),
    readClaim:async name=>claims.get(name)??null,
    claim:async intent=>{events.push('claim');const domain=intent.realm==='ido-store'?'store':intent.realm==='ido-platform'?'platform':'consumer';
      claims.set(intent.operation?'consumer-profile-intent.json':`${domain}-create-intent.json`,structuredClone(intent));return true;},
    now:()=>0,sleep:async ms=>{assert.ok(ms<=30000);waited+=ms;}};
}
test('all identities are created after durable claims; admin token and credentials excluded from receipt',async()=>{
  const f=fixture(),r=await provisionPrivateAccounts({...options,...f});
  assert.equal(r.handoffRequired,false); assert.equal(r.accounts.length,3);
  assert.deepEqual(f.events,['claim','profile','claim','POST','claim','POST','claim','POST','revoke']);
  for(const value of [secret,password,'PRIVATE_TOKEN'])assert.ok(!JSON.stringify(r).includes(value));
  assert.equal(r.businessRolesGranted,false); assert.equal(r.authenticatedAcceptance,false);
  assert.deepEqual(f.profile(),{attributes:[{name:'email',validations:{email:{}}},{name:'firstName',required:{roles:['user']}}],groups:[]});
});
test('collision in last domain prevents every account POST and still revokes admin',async()=>{
  const f=fixture({collision:true}),r=await provisionPrivateAccounts({...options,...f});
  assert.deepEqual(f.events,['revoke']); assert.equal(r.adminRevoked,true); assert.equal(r.handoffRequired,true);
});
test('lost create response leaves actual account for reconciliation, with no retry or deletion',async()=>{
  const f=fixture({lostPost:true}),r=await provisionPrivateAccounts({...options,...f});
  assert.deepEqual(f.events,['claim','profile','claim','POST','revoke']); assert.equal(f.rows.size,1);
  assert.equal(r.accounts.length,0); assert.equal(r.adminRevoked,true); assert.equal(r.handoffRequired,true);
});
test('failed revocation prevents success even when all three accounts were acknowledged',async()=>{
  const f=fixture({revokeFails:true}),r=await provisionPrivateAccounts({...options,...f});
  assert.equal(r.accounts.length,3); assert.equal(r.adminRevoked,false); assert.equal(r.handoffRequired,true);
});
test('previous token must be rejected after bounded expiry wait',async()=>{
  const r=await provisionPrivateAccounts({...options,...fixture({staleToken:true})});
  assert.equal(r.oldAdminTokenRejected,true); assert.equal(r.adminRevoked,true);
});
test('invalid account input is rejected before authentication',async()=>{
  await assert.rejects(provisionPrivateAccounts({...options,input:{...input,platform:'arbitrary-name'},
    request:()=>assert.fail('network called'),claim:async()=>true}));
});
test('profile intent failure makes no profile or account write but still revokes temporary admin',async()=>{
  const f=fixture(),r=await provisionPrivateAccounts({...options,...f,claim:async()=>false});
  assert.deepEqual(f.events,['revoke']); assert.equal(r.failedStage,'consumer-email-profile');
  assert.equal(r.adminRevoked,true); assert.equal(r.consumerEmailOptional,false);
});
test('recovery of lost POST observes the committed account without any user/profile writes',async()=>{
  const f=fixture({lostPost:true});
  await provisionPrivateAccounts({...options,...f});
  f.reviveAdmin();f.events.length=0;
  const r=await provisionPrivateAccounts({...options,...f,passwords:undefined,reconcileOnly:true});
  assert.deepEqual(f.events,['revoke']);assert.equal(r.reconciliationComplete,true);
  assert.equal(r.accounts.length,0);assert.equal(r.hostAuditRequired,true);assert.equal(r.adminRevoked,true);
  assert.deepEqual(r.observations.map(row=>[row.domain,row.outcome,row.claimed]),[
    ['consumer','present',true],['store','absent',false],['platform','absent',false]]);
});
test('recovery rejects unclaimed existing accounts while still revoking its admin',async()=>{
  const f=fixture({lostPost:true});await provisionPrivateAccounts({...options,...f});
  f.claims.delete('consumer-create-intent.json');f.reviveAdmin();f.events.length=0;
  const r=await provisionPrivateAccounts({...options,...f,reconcileOnly:true});
  assert.equal(r.reconciliationComplete,false);assert.equal(r.handoffRequired,true);
  assert.deepEqual(f.events,['revoke']);assert.equal(r.adminRevoked,true);
});
