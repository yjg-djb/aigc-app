import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, chmod, stat, link, symlink, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createHmac,createCipheriv,randomBytes } from 'node:crypto';
import { createFileAccountErasureJournal } from '../../server/storage/account-erasure-journal.ts';

const sourceId='synthetic-journal-source-20261102', key=Buffer.alloc(32,37);
const id='10000000-0000-4000-8000-000000000001', userId='20000000-0000-4000-8000-000000000001';
const identity={issuer:"https://identity.example.test/realms/ido-consumer",subject:"synthetic-keycloak-subject-DO-NOT-PRINT"};
const work={requestId:id,userId,identity}, now=()=>new Date().toISOString();
const code=expected=>error=>error?.code===`ACCOUNT_ERASURE_JOURNAL_${expected}`;
async function fixture(t,opts={}) {
  const root=await mkdtemp('/tmp/ido-erasure-journal-'); await chmod(root,0o700);
  const directory=join(root,'journal');await mkdir(directory,{mode:0o700});
  t.after(async()=>{assert.ok(root.startsWith('/tmp/ido-erasure-journal-'));await rm(root,{recursive:true,force:true});});
  const options={directory,sourceId,signingKey:key,expectedUid:process.getuid(),maximumBackupDays:1,...opts};
  return {root,directory,options,journal:await createFileAccountErasureJournal(options)};
}
const sealed=record=>{const text=JSON.stringify(record);return JSON.stringify({record:text,mac:createHmac('sha256',key).update(text).digest('hex')})+'\n';};
const encryptedIdentity=(requestId,owner=userId)=>{
 const k=createHmac('sha256',key).update('ido-erasure-identity-encryption-v2').digest(),nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',k,nonce);
 cipher.setAAD(Buffer.from(JSON.stringify([sourceId,requestId,owner])));
 const body=Buffer.concat([cipher.update(JSON.stringify(identity),'utf8'),cipher.final()]);return Buffer.concat([nonce,cipher.getAuthTag(),body]).toString('base64');
};
const acceptance=(requestId=id,acceptedAt=now())=>({format:'ido-erasure-journal-accepted-v2',sourceId,requestId,userId,acceptedAt,identitySealed:encryptedIdentity(requestId)});
const acceptedDigest=bytes=>createHmac('sha256',key).update('accepted-record:').update(bytes).digest('hex');
async function pair(directory,{requestId=id,acceptedAt,completedAt}) {
 const bytes=sealed(acceptance(requestId,acceptedAt));
 await writeFile(join(directory,requestId+'.accepted.json'),bytes,{mode:0o600});
 const journal=await createFileAccountErasureJournal({directory,sourceId,signingKey:key,expectedUid:process.getuid(),maximumBackupDays:1});
 await journal.sealObjectPlan({requestId,userId},0);const plan=await journal.objectPlan({requestId,userId});journal.close();
 const complete={format:'ido-erasure-journal-completed-v2' ,sourceId,requestId,userId,acceptedSha256:acceptedDigest(bytes),objectPlanSha256:plan.sha256,completedAt,
  expiresAt:new Date(Date.parse(completedAt)+2*86400000).toISOString(),backupDays:1};
 await writeFile(join(directory,requestId+'.completed.json'),sealed(complete),{mode:0o600});
}
async function lock(directory,pid=process.pid){
 const proc=await readFile('/proc/self/stat','utf8'),start=proc.slice(proc.lastIndexOf(') ')+2).split(' ')[19];
 const bytes=JSON.stringify({pid,bootId:(await readFile('/proc/sys/kernel/random/boot_id','utf8')).trim(),start,token:'a'.repeat(32)})+'\n';
 await writeFile(join(directory,'.'+id+'.lock'),bytes,{mode:0o600});return bytes;
}

test('durable acceptance and completion are idempotent and contain no supplied private extras',async t=>{
 const {directory,journal}=await fixture(t);await journal.accept({...work,phone:'DO_NOT_SERIALIZE',token:'PRIVATE_TOKEN'});
 const a=await readFile(join(directory,id+'.accepted.json'),'utf8');await journal.accept(work);
 assert.equal(await readFile(join(directory,id+'.accepted.json'),'utf8'),a);
 assert.deepEqual(await journal.restoreWork(now()),[{...work,state:'accepted'}]);
 await journal.sealObjectPlan(work,0);await journal.complete(work);const b=await readFile(join(directory,id+'.completed.json'),'utf8');await journal.complete(work);
 assert.equal(await readFile(join(directory,id+'.completed.json'),'utf8'),b);
 assert.deepEqual(await journal.restoreWork(now()),[{...work,state:'completed'}]);
 assert.equal((await stat(join(directory,id+'.accepted.json'))).mode&0o777,0o600);
 assert.ok(!a.includes('DO_NOT_SERIALIZE')&&!a.includes('PRIVATE_TOKEN')&&!a.includes(identity.subject)&&!a.includes(identity.issuer));
 journal.close();await assert.rejects(journal.restoreWork(now()),code('CLOSED'));
});
test('wrong keys and tampered bytes cannot be used as deletion receipts',async t=>{
 const {directory,journal,options}=await fixture(t);await journal.accept(work);
 const other=await createFileAccountErasureJournal({...options,signingKey:Buffer.alloc(32,38)});
 await assert.rejects(other.restoreWork(now()),code('SIGNATURE_INVALID'));
 const path=join(directory,id+'.accepted.json'),text=await readFile(path,'utf8');await writeFile(path,text.replace(userId,'30000000-0000-4000-8000-000000000001'));
 await assert.rejects(journal.restoreWork(now()),code('SIGNATURE_INVALID'));
});
test('request identifiers cannot be reassigned and completion needs acceptance',async t=>{
 const {journal}=await fixture(t);await assert.rejects(journal.complete(work),code('ACCEPTANCE_MISSING'));
 await journal.accept(work);await assert.rejects(journal.accept({...work,userId:'30000000-0000-4000-8000-000000000001'}),code('OWNER_MISMATCH'));
});
test('live process locks are never treated as expired writers',async t=>{
 const {directory,journal}=await fixture(t),bytes=await lock(directory);
 await assert.rejects(journal.accept(work),code('BUSY'));
 assert.equal(await readFile(join(directory,'.'+id+'.lock'),'utf8'),bytes);
});
test('only a proven dead process lock may be recovered',async t=>{
 const {directory,journal}=await fixture(t);await lock(directory,2147483647);await journal.accept(work);
 assert.deepEqual(await journal.restoreWork(now()),[{...work,state:'accepted'}]);
 assert.ok(!(await readdir(directory)).some(f=>f.endsWith('.lock')));
});
test('concurrent acceptance never duplicates or overwrites the winning record',async t=>{
 const {directory,journal}=await fixture(t);const results=await Promise.allSettled(Array.from({length:8},()=>journal.accept(work)));
 assert.ok(results.some(x=>x.status==='fulfilled'));
 for(const r of results.filter(x=>x.status==='rejected'))assert.ok(['ACCOUNT_ERASURE_JOURNAL_BUSY','ACCOUNT_ERASURE_JOURNAL_LOCK_INVALID'].includes(r.reason.code));
 assert.equal((await readdir(directory)).filter(x=>x.endsWith('.accepted.json')).length,1);
 await journal.accept(work);
});
test('symlinks, hardlinks and public record permissions are refused',async t=>{
 for(const kind of ['symlink','hardlink','permissions']){
  const {root,directory,journal}=await fixture(t);const outside=join(root,'outside'),path=join(directory,id+'.accepted.json');await writeFile(outside,sealed(acceptance()),{mode:0o600});
  if(kind==='symlink')await symlink(outside,path);else if(kind==='hardlink')await link(outside,path);else{await writeFile(path,sealed(acceptance()),{mode:0o644});}
  await assert.rejects(journal.restoreWork(now()),code(kind==='symlink'?'RECORD_UNREADABLE':'RECORD_UNSAFE'));
 }
});
test('only completed records expire; unfinished acceptance survives indefinitely',async t=>{
 const {directory,journal}=await fixture(t),days=n=>new Date(Date.now()-n*86400000).toISOString();
 await pair(directory,{acceptedAt:days(4),completedAt:days(3)});
 const second='10000000-0000-4000-8000-000000000002';await writeFile(join(directory,second+'.accepted.json'),sealed(acceptance(second,days(10))),{mode:0o600});
 assert.equal(await journal.prune(),1);assert.deepEqual(await journal.restoreWork(now()),[{requestId:second,userId,identity,state:'accepted'}]);
 await assert.rejects(journal.restoreWork(days(2)),code('BACKUP_OUTSIDE_PERMITTED_WINDOW'));
});
test('invalid completion ordering and orphan completion cannot be pruned or restored',async t=>{
 const {directory,journal}=await fixture(t);await pair(directory,{acceptedAt:now(),completedAt:new Date(Date.now()-86400000).toISOString()});
 await assert.rejects(journal.prune(),code('RECORD_INVALID'));await assert.rejects(journal.restoreWork(now()),code('RECORD_INVALID'));
 await rm(join(directory,id+'.accepted.json'));await assert.rejects(journal.restoreWork(now()),code('ACCEPTANCE_MISSING'));
});
test('unknown directory entries and unsafe directories cannot silently produce empty replay work',async t=>{
 const {directory,journal,options}=await fixture(t);await writeFile(join(directory,'unreviewed.json'),'{}',{mode:0o600});
 await assert.rejects(journal.restoreWork(now()),code('DIRECTORY_CONTENT_UNCONFIRMED'));
 await chmod(directory,0o755);await assert.rejects(createFileAccountErasureJournal(options),code('DIRECTORY_UNSAFE'));
 await assert.rejects(createFileAccountErasureJournal({...options,expectedUid:process.getuid()+1}),code('LINUX_WORKER_IDENTITY_REQUIRED'));
});
test('crash temporary files are cleaned only when their writer is absent',async t=>{
 const {directory,journal}=await fixture(t),temp=join(directory,'.'+id+'.'+'b'.repeat(32)+'.tmp');
 await writeFile(temp,'partial JSON',{mode:0o600});await lock(directory);assert.equal(await journal.prune(),0);assert.equal(await readFile(temp,'utf8'),'partial JSON');
 await rm(join(directory,'.'+id+'.lock'));await lock(directory,2147483647);assert.equal(await journal.prune(),0);
 assert.deepEqual(await readdir(directory),[]);
});

test('exact encrypted identity cannot be reassigned, moved to a different request, or read as legacy acceptance',async t=>{
 const {directory,journal}=await fixture(t);await journal.accept(work);
 await assert.rejects(journal.accept({...work,identity:{...identity,subject:'different-subject'}}),code('IDENTITY_MISMATCH'));
 const original=JSON.parse((JSON.parse(await readFile(join(directory,id+'.accepted.json'),'utf8'))).record);
 const second='10000000-0000-4000-8000-000000000002';await writeFile(join(directory,second+'.accepted.json'),sealed({...original,requestId:second}),{mode:0o600});
 await assert.rejects(journal.restoreWork(now()),code('IDENTITY_UNCONFIRMED'));await rm(join(directory,second+'.accepted.json'));
 const legacy={format:'ido-erasure-journal-accepted-v1',sourceId,requestId:id,userId,acceptedAt:now()};await writeFile(join(directory,id+'.accepted.json'),sealed(legacy));
 await assert.rejects(journal.restoreWork(now()),code('RECORD_INVALID'));
});

const privateObject=(resourceId='30000000-0000-4000-8000-000000000001')=>({kind:'private_result',resourceId,objectKey:`ai-private-results/${userId}/${resourceId}/${'a'.repeat(64)}.png`,storageIdentity:'oss-v1:'+'b'.repeat(64),sourceSha256:'c'.repeat(64)});
test('all object pages are encrypted, immutable and required before completion',async t=>{
 const {directory,journal}=await fixture(t),object=privateObject();await journal.accept(work);
 await assert.rejects(journal.complete(work),code('OBJECT_PLAN_REQUIRED'));
 await journal.appendObjectPage(work,0,[object]);const name=id+'.objects.0000.json',before=await readFile(join(directory,name),'utf8');
 assert.ok(!before.includes(object.objectKey)&&!before.includes(object.storageIdentity)&&!before.includes(identity.subject));
 await journal.appendObjectPage(work,0,[object]);assert.equal(await readFile(join(directory,name),'utf8'),before);
 await assert.rejects(journal.appendObjectPage(work,0,[privateObject('30000000-0000-4000-8000-000000000002')]),code('OBJECT_PLAN_CHANGED'));
 await journal.sealObjectPlan(work,1);await journal.complete(work);assert.equal((await journal.objectPlan(work)).pageCount,1);assert.deepEqual(await journal.objectPage(work,0),[object]);
 await assert.rejects(journal.appendObjectPage(work,1,[privateObject('30000000-0000-4000-8000-000000000002')]),code('OBJECT_PLAN_SEALED'));
});
test('missing, reassigned or modified pages prevent completion and restore acceptance',async t=>{
 const {directory,journal}=await fixture(t);await journal.accept(work);await journal.appendObjectPage(work,0,[privateObject()]);await journal.sealObjectPlan(work,1);await journal.complete(work);
 const path=join(directory,id+'.objects.0000.json'),bytes=await readFile(path,'utf8');await rm(path);
 await assert.rejects(journal.restoreWork(now()),code('OBJECT_PLAN_INCOMPLETE'));await writeFile(path,bytes,{mode:0o600});
 const raw=JSON.parse(JSON.parse(bytes).record);await writeFile(path,sealed({...raw,index:1}),{mode:0o600});await assert.rejects(journal.objectPage(work,0),code('OBJECT_PLAN_INVALID'));
});
test('rejects foreign keys, traversal, protected namespaces and duplicate objects',async t=>{
 const {journal}=await fixture(t);await journal.accept(work);
 for(const object of [{...privateObject(),objectKey:'ai-private-results/../foreign.png'},{...privateObject(),objectKey:privateObject().objectKey.replace(userId,id)},{...privateObject(),kind:'purchase_copy'},{...privateObject(),objectKey:'platform-ip/secret.png'}])await assert.rejects(journal.appendObjectPage(work,0,[object]),code('OBJECT_BINDING_INVALID'));
 await assert.rejects(journal.appendObjectPage(work,1,[privateObject()]),code('OBJECT_PAGE_ORDER_INVALID'));
 await journal.appendObjectPage(work,0,[privateObject()]);await journal.appendObjectPage(work,1,[privateObject()]);await assert.rejects(journal.sealObjectPlan(work,2),code('OBJECT_PLAN_DUPLICATE'));
});
test('paginated plans resume from disk without overwriting existing pages',async t=>{
 const {directory,journal,options}=await fixture(t);await journal.accept(work);await journal.appendObjectPage(work,0,[privateObject()]);journal.close();
 const reopened=await createFileAccountErasureJournal(options);await reopened.appendObjectPage(work,0,[privateObject()]);await reopened.appendObjectPage(work,1,[privateObject('30000000-0000-4000-8000-000000000002')]);await reopened.sealObjectPlan(work,2);
 assert.equal((await reopened.objectPlan(work)).pageCount,2);assert.equal((await reopened.objectPage(work,1))[0].resourceId,'30000000-0000-4000-8000-000000000002');
 assert.equal((await stat(join(directory,id+'.object-plan.json'))).mode&0o777,0o600);
});
