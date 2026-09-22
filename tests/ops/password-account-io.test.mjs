import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtemp, readFile, readdir, chmod, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readAccountFrame, privateAccountJournal, accountTransport } from '../../ops/management/password-account-io.mjs';

const input={consumer:'13800000001',store:'13800000002',platform:'owner@example.test',platformDisplayName:'Owner'};
const adminName='alipay-recovery-'+'a'.repeat(24),secret='b'.repeat(64),password='Aa1!'+'x'.repeat(32);
const frame={input,adminName,secret,passwords:{consumer:password,store:password,platform:password}};

test('bounded stdin accepts approved shape; input bytes are wiped',async()=>{
  const bytes=Buffer.from(JSON.stringify(frame));
  const result=await readAccountFrame(Readable.from([bytes]));
  assert.deepEqual(result,frame); assert.ok(bytes.every(byte=>byte===0));
  const oversized=Buffer.alloc(8193,77);
  await assert.rejects(readAccountFrame(Readable.from([oversized])));
  assert.ok(oversized.every(byte=>byte===0));
  await assert.rejects(readAccountFrame(Readable.from([Buffer.from(JSON.stringify({...frame,unexpected:secret}))])));
  const recovery={input,adminName,secret};
  assert.deepEqual(await readAccountFrame(Readable.from([Buffer.from(JSON.stringify(recovery))]),true),recovery);
  await assert.rejects(readAccountFrame(Readable.from([Buffer.from(JSON.stringify(frame))]),true));
});
test('transport pins loopback and rejects redirects instead of forwarding tokens',async()=>{
  let called=false;
  const request=accountTransport(async(url,options)=>{
    called=true;assert.equal(url,'http://127.0.0.1:8080/admin/realms/master/clients');
    assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer synthetic');
    return new Response('[]',{status:200});
  });
  assert.deepEqual(await request('/admin/realms/master/clients','GET',undefined,'synthetic'),{status:200,value:[]});
  assert.equal(called,true);
  await assert.rejects(request('//elsewhere/path')); await assert.rejects(request('/admin/../outside'));
});

const linux = process.platform==='linux' && process.getuid()===0;
test('Linux journal persists each claim once and refuses rerun, symlinks and unsafe mode',{skip:!linux},async()=>{
  const folder=await mkdtemp(join(tmpdir(),'ido-account-journal-'));
  const link=folder+'-link'; let journal;
  try {
    journal=await privateAccountJournal(folder,input,adminName);
    const claim={realm:'ido-store',username:'+8613800000002',maximumCreates:1};
    assert.equal(await journal.claim(claim),true);
    await assert.rejects(journal.claim(claim));
    await assert.rejects(journal.claim({...claim,username:'+8613800000003'}));
    await journal.receipt({status:'synthetic',adminRevoked:true});
    await assert.rejects(journal.receipt({status:'overwrite'}));
    await journal.close();journal=undefined;
    assert.deepEqual((await readdir(folder)).sort(),['receipt.json','run.json','store-create-intent.json']);
    const saved=await readFile(join(folder,'store-create-intent.json'),'utf8');
    assert.deepEqual(JSON.parse(saved),claim);assert.ok(!saved.includes(password));
    await assert.rejects(privateAccountJournal(folder,input,adminName));
    journal=await privateAccountJournal(folder,input,adminName,true);
    assert.deepEqual(await journal.readClaim('store-create-intent.json'),claim);
    assert.equal(await journal.readClaim('platform-create-intent.json'),null);
    await assert.rejects(journal.claim(claim));await assert.rejects(journal.readClaim('../run.json'));
    await journal.receipt({status:'observed'});await journal.close();journal=undefined;
    assert.deepEqual(JSON.parse(await readFile(join(folder,'receipt.json'),'utf8')),{status:'synthetic',adminRevoked:true});
    await assert.rejects(privateAccountJournal(folder,{...input,platform:'different@example.test'},adminName,true));
    await symlink(folder,link); await assert.rejects(privateAccountJournal(link,input,adminName));
    await chmod(folder,0o777); await assert.rejects(privateAccountJournal(folder,input,adminName));
  } finally {await journal?.close();await rm(link,{force:true});await rm(folder,{recursive:true,force:true});}
});
