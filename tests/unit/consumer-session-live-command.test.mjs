import assert from 'node:assert/strict';
import test from 'node:test';
import { runSessionCommand } from '../../ops/mobile-candidate/consumer-session-live-command.mjs';

function fixture() {
  const runId='a'.repeat(24), adminId='00000000-0000-4000-8000-000000000001';
  const target='ido-candidate-34bcd68236c945dcaa6c181b1d505867';
  const rows=[target,'master','ido-store','ido-platform'].map((name,i)=>({
    realm:{realm:name,id:'realm-'+i,enabled:true,ssoSessionIdleTimeout:300,ssoSessionMaxLifespan:600,
      accessTokenLifespan:60,revokeRefreshToken:true,refreshTokenMaxReuse:0},
    clients:[{id:'client-'+i,clientId:i===0?'ido-mobile':'fixture-'+i,enabled:true,attributes:{}}],
  }));
  rows[1].clients.push({id:adminId,clientId:'session-maintenance-'+runId,enabled:true});
  const f={rows,files:new Map(),deleted:false,puts:0,lost:false,drift:false};
  f.input={mode:'apply',runId,secret:'01'.repeat(32),key:'02'.repeat(32),deadline:Date.now()+300000,
    binding:{runtimeSha256:'b'.repeat(64),manifestSha256:'c'.repeat(64),identityVolume:'synthetic-volume'}};
  f.io={
    writeNew:async(name,bytes)=>{if(f.files.has(name))throw Object.assign(Error(),{code:'EEXIST'});f.files.set(name,Buffer.from(bytes));},
    read:async name=>{if(!f.files.has(name))throw Object.assign(Error(),{code:'ENOENT'});return f.files.get(name);},
    adminAbsent:async()=>f.deleted,
    transport:async(path,method,body)=>{
      if(path.endsWith('/token'))return f.deleted?{status:401,value:{error:'invalid_client'}}:{status:200,value:{access_token:'synthetic',expires_in:60}};
      if(path.includes('?clientId='))return {status:200,value:[{id:adminId,clientId:'session-maintenance-'+runId}]};
      if(method==='DELETE'){f.deleted=true;return {status:204};}
      if(f.deleted)return {status:401};
      const u=new URL(path,'http://fixture.invalid'),p=u.pathname.split('/'),row=rows.find(x=>x.realm.realm===p[3]);
      assert.ok(row);
      if(method==='PUT'){
        assert.equal(row.realm.realm,target);assert.deepEqual(body,{ssoSessionIdleTimeout:2592000,ssoSessionMaxLifespan:7776000});
        f.puts++;Object.assign(row.realm,body);
        if(f.drift)rows[2].realm.enabled=false;
        if(f.lost)throw Error('lost response');return {status:204};
      }
      const value=p.length===4?row.realm:p.length===6?row.clients.find(c=>c.id===p[5]):row.clients.slice(Number(u.searchParams.get('first')),Number(u.searchParams.get('first'))+100);
      return {status:200,value:structuredClone(value)};
    },
  };return f;
}
test('live command seals baseline, changes only the approved fields and revokes the temporary admin',async()=>{
  const f=fixture();const r=await runSessionCommand(f.input,f.io);
  assert.deepEqual(r,{policyState:'applied',adminRevoked:true,handoffRequired:false});assert.equal(f.puts,1);
  assert.ok(f.files.has('put-intent.json'));assert.equal(f.files.get('baseline.enc').includes(Buffer.from('ido-mobile')),false);
});
test('lost successful PUT response is read back without repeating the write',async()=>{
  const f=fixture();f.lost=true;
  assert.equal((await runSessionCommand(f.input,f.io)).policyState,'applied');assert.equal(f.puts,1);
});
test('an unrelated realm change prevents claiming completion even when admin retirement succeeds',async()=>{
  const f=fixture();f.drift=true;const r=await runSessionCommand(f.input,f.io);
  assert.equal(r.policyState,'unknown');assert.equal(r.adminRevoked,true);assert.equal(r.handoffRequired,true);
});
test('an existing baseline prevents a fresh apply from repeating a previous operation',async()=>{
  const f=fixture();f.files.set('baseline.enc',Buffer.from('existing'));
  assert.equal((await runSessionCommand(f.input,f.io)).handoffRequired,true);assert.equal(f.puts,0);
});
test('cleanup reconciles a previously applied baseline and issues no new PUT',async()=>{
  const f=fixture();await runSessionCommand(f.input,f.io);f.deleted=false;
  const r=await runSessionCommand({...f.input,mode:'cleanup'},f.io);
  assert.equal(r.policyState,'applied');assert.equal(r.handoffRequired,false);assert.equal(f.puts,1);
});
test('expired maintenance does not issue a policy write',async()=>{
  const f=fixture();const r=await runSessionCommand({...f.input,deadline:0},f.io);
  assert.equal(r.handoffRequired,true);assert.equal(f.puts,0);
});
