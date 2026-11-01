import { captureErasureObject,type AccountErasureObjectSnapshot } from "../context/account-erasure-object-plan.ts";
import { createHmac,createCipheriv,createDecipheriv,randomBytes,timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { open,lstat,realpath,rename,unlink,readdir } from "node:fs/promises";
import { resolve,join,parse } from "node:path";
import { AccountErasureError,type AccountErasureIdentity } from "../context/account-erasure.ts";

const fail=(code:string)=>new AccountErasureError("ACCOUNT_ERASURE_JOURNAL_"+code);
const uuid=(value:unknown):string=>{if(typeof value!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(value))throw fail("IDENTIFIER_INVALID");return value.toLowerCase();};
const keys=(value:unknown,names:readonly string[]):value is Record<string,unknown>=>typeof value==="object"&&value!==null&&!Array.isArray(value)
 &&Object.keys(value).length===names.length&&Object.keys(value).every(key=>names.includes(key));
const instant=(value:unknown):string=>{if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)throw fail("RECORD_INVALID");return value;};
const errno=(error:unknown,name:string)=>typeof error==="object"&&error!==null&&"code" in error&&error.code===name;
interface Accepted {format:"ido-erasure-journal-accepted-v2";sourceId:string;requestId:string;userId:string;acceptedAt:string;identitySealed:string;}
interface Completed {format:"ido-erasure-journal-completed-v2";sourceId:string;requestId:string;userId:string;acceptedSha256:string;objectPlanSha256:string;completedAt:string;expiresAt:string;backupDays:number;}
type Entry=Accepted|Completed;
interface Work {readonly requestId:string;readonly userId:string;}
interface AcceptedWork extends Work {readonly identity:AccountErasureIdentity;}
export interface AccountErasureRestoreWork extends AcceptedWork {readonly state:"accepted"|"completed";}
export interface AccountErasureJournal {
 accept(work:AcceptedWork):Promise<void>;
 /** Call only AFTER the final database tombstone transaction commits. A failed seal leaves acceptance requiring replay. */
 complete(work:Work):Promise<void>;
 /** At most 100 exact descriptors per encrypted immutable page. All pages precede first deletion. */
 appendObjectPage(work:Work,index:number,objects:readonly AccountErasureObjectSnapshot[]):Promise<void>;
 sealObjectPlan(work:Work,pageCount:number):Promise<void>;
 objectPlanState(work:Work):Promise<{readonly sealed:boolean;readonly pageCount:number}>;
 objectPlan(work:Work):Promise<{readonly pageCount:number;readonly sha256:string}>;
 pendingObjectPage(work:Work,index:number):Promise<readonly AccountErasureObjectSnapshot[]>;
 objectPage(work:Work,index:number):Promise<readonly AccountErasureObjectSnapshot[]>;
 /** This is a replay input, NEVER permission to reopen an old database. */
 restoreWork(snapshotCreatedAt:string):Promise<readonly AccountErasureRestoreWork[]>;
 /** Only completed records outside the maximum permitted backup window may expire. */
 prune():Promise<number>;
 close():void;
}
/** Linux-only, independent of the business DB/its backup. Directory and key belong to a dedicated
 * worker identity. The operator must provision this directory outside database restore paths.
 * The exact issuer/subject is encrypted for replay if a restored DB predates the profile.
 * Entries contain no plaintext subject, phone, password, prompt, file path or lease token. */
export async function createFileAccountErasureJournal(options:{readonly directory:string;readonly sourceId:string;readonly signingKey:Uint8Array;readonly expectedUid:number;readonly maximumBackupDays:number}):Promise<AccountErasureJournal>{
 if(process.platform!=="linux"||!Number.isSafeInteger(options.expectedUid)||options.expectedUid!==process.getuid?.())throw fail("LINUX_WORKER_IDENTITY_REQUIRED");
 if(!/^[A-Za-z0-9_-]{16,96}$/u.test(options.sourceId)||options.signingKey.length!==32||!Number.isInteger(options.maximumBackupDays)||options.maximumBackupDays<1||options.maximumBackupDays>365)throw fail("CONFIGURATION_INVALID");
 const directory=resolve(options.directory),sourceId=options.sourceId,key=Buffer.from(options.signingKey),uid=options.expectedUid,backupDays=options.maximumBackupDays;
 const objectKey=createHmac("sha256",key).update("ido-erasure-objects-encryption-v1").digest();
 const encryptionKey=createHmac("sha256",key).update("ido-erasure-identity-encryption-v2").digest();
 function identity(value:AccountErasureIdentity):AccountErasureIdentity {
  if(!value||typeof value.issuer!=="string"||typeof value.subject!=="string"||value.issuer.length>1024||!/^[\x21-\x7e]{1,256}$/u.test(value.subject))throw fail("IDENTITY_INVALID");
  let u:URL;try{u=new URL(value.issuer);}catch{throw fail("IDENTITY_INVALID");}
  if(u.protocol!=="https:"||u.username||u.password||u.search||u.hash||u.href!==value.issuer)throw fail("IDENTITY_INVALID");
  return {issuer:value.issuer,subject:value.subject};
 }
 const associated=(requestId:string,userId:string)=>Buffer.from(JSON.stringify([sourceId,requestId,userId]),"utf8");
 function sealIdentity(work:AcceptedWork):string {
  const nonce=randomBytes(12),cipher=createCipheriv("aes-256-gcm",encryptionKey,nonce);cipher.setAAD(associated(work.requestId,work.userId));
  const encrypted=Buffer.concat([cipher.update(JSON.stringify(identity(work.identity)),"utf8"),cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),encrypted]).toString("base64");
 }
 function openIdentity(record:Accepted):AccountErasureIdentity {
  try {
   if(!/^[A-Za-z0-9+/]+={0,2}$/u.test(record.identitySealed)||record.identitySealed.length>2400)throw fail("IDENTITY_INVALID");
   const packed=Buffer.from(record.identitySealed,"base64");if(packed.length<30||packed.toString("base64")!==record.identitySealed)throw fail("IDENTITY_INVALID");
   const decipher=createDecipheriv("aes-256-gcm",encryptionKey,packed.subarray(0,12));decipher.setAAD(associated(record.requestId,record.userId));decipher.setAuthTag(packed.subarray(12,28));
   const result:unknown=JSON.parse(Buffer.concat([decipher.update(packed.subarray(28)),decipher.final()]).toString("utf8"));
   if(!keys(result,["issuer","subject"]))throw fail("IDENTITY_INVALID");return identity(result as unknown as AccountErasureIdentity);
  }catch{throw fail("IDENTITY_UNCONFIRMED");}
 }
 let closed=false;
 const live=()=>{if(closed)throw fail("CLOSED");};
 const signature=(bytes:string)=>createHmac("sha256",key).update(bytes).digest("hex");
 const name=(id:string,kind:"accepted"|"completed")=>`${uuid(id)}.${kind}.json`;
 async function directorySafe(){
  live();if(await realpath(directory)!==directory)throw fail("DIRECTORY_UNSAFE");
  const parts=directory.slice(parse(directory).root.length).split("/").filter(Boolean);let path=parse(directory).root;
  for(const part of parts){path=join(path,part);const s=await lstat(path);if(!s.isDirectory()||s.isSymbolicLink()||![0,uid].includes(s.uid))throw fail("DIRECTORY_UNSAFE");
   if(path===directory){if(s.uid!==uid||(s.mode&0o777)!==0o700)throw fail("DIRECTORY_UNSAFE");}
   else if((s.mode&0o022)!==0&&!((s.mode&0o1000)!==0&&s.uid===0))throw fail("DIRECTORY_UNSAFE");
  }
 }
 const pageName=(id:string,index:number)=>`${uuid(id)}.objects.${String(index).padStart(4,"0")}.json`;
 const planName=(id:string)=>`${uuid(id)}.object-plan.json`;
 const pageIndex=(index:number)=>{if(!Number.isSafeInteger(index)||index<0||index>=4096)throw fail("OBJECT_PAGE_INVALID");return index;};
 const allowedFile=(name:string)=>/^[a-f0-9-]{36}\.(?:accepted|completed)\.json$/u.test(name)||/^[a-f0-9-]{36}\.(?:object-plan|objects\.[0-9]{4})\.json$/u.test(name)||/^\.[a-f0-9-]{36}\.lock$/u.test(name)||/^\.[a-f0-9-]{36}\.[a-f0-9]{32}\.tmp$/u.test(name);
 async function inventory(){const names=await readdir(directory);if(names.some(name=>!allowedFile(name)))throw fail("DIRECTORY_CONTENT_UNCONFIRMED");return names;}
 async function syncDirectory(){const h=await open(directory,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{await h.sync();}finally{await h.close();}}
 async function readPrivate(file:string,missing=false,maximum=4096):Promise<{bytes:string;ino:bigint;dev:bigint}|null>{
  await directorySafe();let h;
  try{h=await open(join(directory,file),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);}catch(error){if(missing&&errno(error,"ENOENT"))return null;throw fail("RECORD_UNREADABLE");}
  try{const s=await h.stat({bigint:true});if(!s.isFile()||s.nlink!==1n||s.uid!==BigInt(uid)||(s.mode&0o777n)!==0o600n||s.size>BigInt(maximum))throw fail("RECORD_UNSAFE");
   const bytes=await h.readFile({encoding:"utf8"}),after=await h.stat({bigint:true}),path=await lstat(join(directory,file),{bigint:true});
   if(Buffer.byteLength(bytes)>maximum||s.ino!==after.ino||s.dev!==after.dev||s.size!==after.size||s.mtimeNs!==after.mtimeNs||s.ctimeNs!==after.ctimeNs||path.ino!==s.ino||path.dev!==s.dev||path.isSymbolicLink())throw fail("RECORD_CHANGED");
   return {bytes,ino:s.ino,dev:s.dev};
  }finally{await h.close();}
 }
 async function unlinkSame(file:string,expected:{ino:bigint;dev:bigint}){const s=await lstat(join(directory,file),{bigint:true});if(s.ino!==expected.ino||s.dev!==expected.dev||s.isSymbolicLink())throw fail("RECORD_CHANGED");await unlink(join(directory,file));await syncDirectory();}
 function unpack(bytes:string):Entry{
  let parsed:unknown;try{parsed=JSON.parse(bytes);}catch{throw fail("RECORD_INVALID");}
  if(!keys(parsed,["record","mac"])||typeof parsed.record!=="string"||typeof parsed.mac!=="string"||!/^[a-f0-9]{64}$/u.test(parsed.mac))throw fail("RECORD_INVALID");
  const expected=Buffer.from(signature(parsed.record),"hex"),actual=Buffer.from(parsed.mac,"hex");if(!timingSafeEqual(expected,actual))throw fail("SIGNATURE_INVALID");
  let r:unknown;try{r=JSON.parse(parsed.record);}catch{throw fail("RECORD_INVALID");}
  if(!r||typeof r!=="object"||Array.isArray(r)||!("format" in r))throw fail("RECORD_INVALID");
  const entry=r as Record<string,unknown>;
  if(entry.format==="ido-erasure-journal-accepted-v2"){
   if(!keys(entry,["format","sourceId","requestId","userId","acceptedAt","identitySealed"])||typeof entry.identitySealed!=="string"||entry.sourceId!==sourceId||uuid(entry.requestId)!==entry.requestId||uuid(entry.userId)!==entry.userId||Date.parse(instant(entry.acceptedAt))>Date.now()+30000)throw fail("RECORD_INVALID");
   openIdentity(entry as unknown as Accepted);
  }else if(entry.format==="ido-erasure-journal-completed-v2"){
   if(!keys(entry,["format","sourceId","requestId","userId","acceptedSha256","objectPlanSha256","completedAt","expiresAt","backupDays"])||entry.sourceId!==sourceId||uuid(entry.requestId)!==entry.requestId||uuid(entry.userId)!==entry.userId
    ||typeof entry.objectPlanSha256!=="string"||!/^[a-f0-9]{64}$/u.test(entry.objectPlanSha256)||typeof entry.acceptedSha256!=="string"||!/^[a-f0-9]{64}$/u.test(entry.acceptedSha256)||entry.backupDays!==backupDays||Date.parse(instant(entry.completedAt))>Date.now()+30000
    ||Date.parse(instant(entry.expiresAt))-Date.parse(entry.completedAt as string)!==(backupDays+1)*86400000)throw fail("RECORD_INVALID");
  }else throw fail("RECORD_INVALID");
  return entry as unknown as Entry;
 }
 const digest=(bytes:string)=>createHmac("sha256",key).update("accepted-record:").update(bytes).digest("hex");
 async function read(id:string,kind:"accepted"|"completed"){const raw=await readPrivate(name(id,kind),true);if(!raw)return null;const r=unpack(raw.bytes);
  if(r.requestId!==uuid(id)||(kind==="accepted")!==(r.format==="ido-erasure-journal-accepted-v2"))throw fail("RECORD_INVALID");return {...raw,record:r};}
 async function write(file:string,record:Entry|ObjectPage|ObjectPlan){
  await directorySafe();const temporary=`.${record.requestId}.${randomBytes(16).toString("hex")}.tmp`,bytes=JSON.stringify(record),sealed=JSON.stringify({record:bytes,mac:signature(bytes)})+"\n";
  if(Buffer.byteLength(sealed)>524288)throw fail("OBJECT_PAGE_TOO_LARGE");
  const h=await open(join(directory,temporary),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{await h.writeFile(sealed,"utf8");await h.sync();}finally{await h.close();}
  try{if(await readPrivate(file,true))throw fail("RECORD_ALREADY_EXISTS");await rename(join(directory,temporary),join(directory,file));await syncDirectory();}
  catch(error){try{await unlink(join(directory,temporary));}catch(cleanup){if(!errno(cleanup,"ENOENT"))throw fail("TEMPORARY_FILE_UNCONFIRMED");}throw error;}
 }

 interface ObjectPage {format:"ido-erasure-object-page-v1";sourceId:string;requestId:string;userId:string;acceptedSha256:string;index:number;objectsSealed:string;}
 interface ObjectPlan {format:"ido-erasure-object-plan-v1";sourceId:string;requestId:string;userId:string;acceptedSha256:string;pageDigests:string[];sealedAt:string;}
 function signedData(bytes:string):unknown{
  let p:unknown;try{p=JSON.parse(bytes);}catch{throw fail("OBJECT_PLAN_INVALID");}
  if(!keys(p,["record","mac"])||typeof p.record!=="string"||typeof p.mac!=="string"||!/^[a-f0-9]{64}$/u.test(p.mac)||!timingSafeEqual(Buffer.from(p.mac,"hex"),Buffer.from(signature(p.record),"hex")))throw fail("SIGNATURE_INVALID");
  try{return JSON.parse(p.record);}catch{throw fail("OBJECT_PLAN_INVALID");}
 }
 async function acceptanceFor(work:Work){const accepted=await read(uuid(work.requestId),"accepted");if(!accepted||accepted.record.userId!==uuid(work.userId))throw fail("ACCEPTANCE_MISSING");return accepted;}
 const objectAAD=(work:Work,index:number)=>Buffer.from(JSON.stringify([sourceId,uuid(work.requestId),uuid(work.userId),index]));
 function packObjects(work:Work,index:number,objects:readonly AccountErasureObjectSnapshot[]){
  const nonce=randomBytes(12),cipher=createCipheriv("aes-256-gcm",objectKey,nonce);cipher.setAAD(objectAAD(work,index));
  const body=Buffer.concat([cipher.update(JSON.stringify(objects),"utf8"),cipher.final()]);return Buffer.concat([nonce,cipher.getAuthTag(),body]).toString("base64");
 }
 function openObjects(work:Work,page:ObjectPage):readonly AccountErasureObjectSnapshot[]{
  try{const b=Buffer.from(page.objectsSealed,"base64");if(b.length<30||b.toString("base64")!==page.objectsSealed)throw fail("OBJECT_PLAN_INVALID");
   const decipher=createDecipheriv("aes-256-gcm",objectKey,b.subarray(0,12));decipher.setAAD(objectAAD(work,page.index));decipher.setAuthTag(b.subarray(12,28));
   const list:unknown=JSON.parse(Buffer.concat([decipher.update(b.subarray(28)),decipher.final()]).toString("utf8"));
   if(!Array.isArray(list)||list.length<1||list.length>100)throw fail("OBJECT_PLAN_INVALID");return list.map(v=>captureErasureObject(v,work.userId));
  }catch{throw fail("OBJECT_PLAN_INVALID");}
 }
 async function readPage(work:Work,index:number,missing=false){
  pageIndex(index);const raw=await readPrivate(pageName(work.requestId,index),missing,524288);if(!raw)return null;
  const p=signedData(raw.bytes),accepted=await acceptanceFor(work);
  if(!keys(p,["format","sourceId","requestId","userId","acceptedSha256","index","objectsSealed"])||p.format!=="ido-erasure-object-page-v1"||p.sourceId!==sourceId||p.requestId!==uuid(work.requestId)||p.userId!==uuid(work.userId)||p.index!==index||p.acceptedSha256!==digest(accepted.bytes)||typeof p.objectsSealed!=="string")throw fail("OBJECT_PLAN_INVALID");
  const page=p as unknown as ObjectPage;return {...raw,record:page,objects:openObjects(work,page)};
 }
 async function readPlan(work:Work,missing=false){
  const raw=await readPrivate(planName(work.requestId),missing,524288);if(!raw)return null;const p=signedData(raw.bytes),accepted=await acceptanceFor(work);
  if(!keys(p,["format","sourceId","requestId","userId","acceptedSha256","pageDigests","sealedAt"])||p.format!=="ido-erasure-object-plan-v1"||p.sourceId!==sourceId||p.requestId!==uuid(work.requestId)||p.userId!==uuid(work.userId)||p.acceptedSha256!==digest(accepted.bytes)||!Array.isArray(p.pageDigests)||p.pageDigests.length>4096||p.pageDigests.some(x=>typeof x!=="string"||!/^[a-f0-9]{64}$/u.test(x))||Date.parse(instant(p.sealedAt))>Date.now()+30000)throw fail("OBJECT_PLAN_INVALID");
  return {...raw,record:p as unknown as ObjectPlan};
 }
 async function verifiedPlan(work:Work){const p=await readPlan(work,true);if(!p)throw fail("OBJECT_PLAN_REQUIRED");
  const names=(await inventory()).filter(n=>n.startsWith(uuid(work.requestId)+".objects."));if(names.length!==p.record.pageDigests.length)throw fail("OBJECT_PLAN_INCOMPLETE");
  const seen=new Set<string>();for(let i=0;i<p.record.pageDigests.length;i++){const page=await readPage(work,i,true);if(!page||digest(page.bytes)!==p.record.pageDigests[i])throw fail("OBJECT_PLAN_INCOMPLETE");for(const object of page.objects){const k=object.storageIdentity+":"+object.objectKey;if(seen.has(k))throw fail("OBJECT_PLAN_DUPLICATE");seen.add(k);}}
  return p;
 }
 async function processStamp(pid:number):Promise<{bootId:string;start:string}|null>{
  if(!Number.isSafeInteger(pid)||pid<=0)throw fail("LOCK_INVALID");
  try{const h=await open(`/proc/${pid}/stat`,constants.O_RDONLY|constants.O_NOFOLLOW);let stat:string;try{stat=await h.readFile("utf8");}finally{await h.close();}
   const end=stat.lastIndexOf(") "),start=stat.slice(end+2).split(" ")[19];if(end<0||!start||!/^\d+$/u.test(start))throw fail("LOCK_INVALID");
   const boot=await open("/proc/sys/kernel/random/boot_id",constants.O_RDONLY|constants.O_NOFOLLOW);let bootId:string;try{bootId=(await boot.readFile("utf8")).trim();}finally{await boot.close();}return {bootId:uuid(bootId),start};
  }catch(error){if(errno(error,"ENOENT"))return null;if(error instanceof AccountErasureError)throw error;throw fail("LOCK_OWNER_UNCONFIRMED");}
 }
 async function locked<T>(id:string,work:()=>Promise<T>):Promise<T>{
  await directorySafe();const file=`.${uuid(id)}.lock`,stamp=await processStamp(process.pid);if(!stamp)throw fail("LOCK_OWNER_UNCONFIRMED");
  const token=randomBytes(16).toString("hex"),payload=JSON.stringify({pid:process.pid,...stamp,token})+"\n";
  for(let attempt=0;attempt<2;attempt++){
   let handle;
   try{handle=await open(join(directory,file),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);}
   catch(error){if(!errno(error,"EEXIST"))throw fail("LOCK_UNAVAILABLE");const old=await readPrivate(file);if(!old)throw fail("LOCK_UNCONFIRMED");let parsed:unknown;try{parsed=JSON.parse(old.bytes);}catch{throw fail("LOCK_INVALID");}
    if(!keys(parsed,["pid","bootId","start","token"])||typeof parsed.pid!=="number"||typeof parsed.start!=="string"||typeof parsed.token!=="string"||!/^[a-f0-9]{32}$/u.test(parsed.token))throw fail("LOCK_INVALID");
    uuid(parsed.bootId);const owner=await processStamp(parsed.pid);if(owner&&owner.bootId===parsed.bootId&&owner.start===parsed.start)throw fail("BUSY");await unlinkSame(file,old);continue;
   }
   try{await handle.writeFile(payload,"utf8");await handle.sync();}finally{await handle.close();}
   await syncDirectory();const lock=await readPrivate(file);if(!lock||lock.bytes!==payload)throw fail("LOCK_CHANGED");
   try{return await work();}finally{const current=await readPrivate(file);if(!current||current.bytes!==payload)throw fail("LOCK_CHANGED");await unlinkSame(file,lock);}
  }
  throw fail("BUSY");
 }
 await directorySafe();
 return {
  async appendObjectPage(work,index,objects){pageIndex(index);const exact=objects.map(o=>captureErasureObject(o,uuid(work.userId)));if(exact.length<1||exact.length>100)throw fail("OBJECT_PAGE_INVALID");
   await locked(uuid(work.requestId),async()=>{const accepted=await acceptanceFor(work),old=await readPage(work,index,true);if(old){if(JSON.stringify(old.objects)!==JSON.stringify(exact))throw fail("OBJECT_PLAN_CHANGED");return;}
    if(await readPlan(work,true)||await read(uuid(work.requestId),"completed"))throw fail("OBJECT_PLAN_SEALED");
    const pages=(await inventory()).filter(n=>n.startsWith(uuid(work.requestId)+".objects."));if(pages.length!==index||(index>0&&!await readPage(work,index-1,true)))throw fail("OBJECT_PAGE_ORDER_INVALID");
    await write(pageName(work.requestId,index),{format:"ido-erasure-object-page-v1",sourceId,requestId:uuid(work.requestId),userId:uuid(work.userId),acceptedSha256:digest(accepted.bytes),index,objectsSealed:packObjects(work,index,exact)});
   });
  },
  async sealObjectPlan(work,pageCount){if(!Number.isSafeInteger(pageCount)||pageCount<0||pageCount>4096)throw fail("OBJECT_PAGE_INVALID");await locked(uuid(work.requestId),async()=>{
   const accepted=await acceptanceFor(work),prior=await readPlan(work,true);if(prior){if(prior.record.pageDigests.length!==pageCount)throw fail("OBJECT_PLAN_CHANGED");await verifiedPlan(work);return;}
   const names=(await inventory()).filter(n=>n.startsWith(uuid(work.requestId)+".objects."));if(names.length!==pageCount)throw fail("OBJECT_PLAN_INCOMPLETE");const pageDigests:string[]=[],seen=new Set<string>();
   for(let i=0;i<pageCount;i++){const page=await readPage(work,i,true);if(!page)throw fail("OBJECT_PLAN_INCOMPLETE");for(const o of page.objects){const k=o.storageIdentity+":"+o.objectKey;if(seen.has(k))throw fail("OBJECT_PLAN_DUPLICATE");seen.add(k);}pageDigests.push(digest(page.bytes));}
   await write(planName(work.requestId),{format:"ido-erasure-object-plan-v1",sourceId,requestId:uuid(work.requestId),userId:uuid(work.userId),acceptedSha256:digest(accepted.bytes),pageDigests,sealedAt:new Date().toISOString()});
  });},
  async objectPlanState(work){await acceptanceFor(work);const plan=await readPlan(work,true);const names=(await inventory()).filter(n=>n.startsWith(uuid(work.requestId)+".objects.")).sort();
   if(names.length>4096||names.some((name,index)=>name!==pageName(work.requestId,index)))throw fail("OBJECT_PLAN_INCOMPLETE");
   if(plan&&plan.record.pageDigests.length!==names.length)throw fail("OBJECT_PLAN_INCOMPLETE");
   if(names.length&&!await readPage(work,names.length-1,true))throw fail("OBJECT_PLAN_INCOMPLETE");return {sealed:!!plan,pageCount:names.length};
  },
  async objectPlan(work){const p=await verifiedPlan(work);return {pageCount:p.record.pageDigests.length,sha256:digest(p.bytes)};},
  async pendingObjectPage(work,index){const page=await readPage(work,index,true);if(!page)throw fail("OBJECT_PAGE_INVALID");return page.objects;},
  async objectPage(work,index){const p=await readPlan(work);if(!p||index>=p.record.pageDigests.length)throw fail("OBJECT_PAGE_INVALID");const page=await readPage(work,index,true);if(!page||digest(page.bytes)!==p.record.pageDigests[index])throw fail("OBJECT_PLAN_INCOMPLETE");return page.objects;},
  async accept(work){const id=uuid(work.requestId),owner=uuid(work.userId),exactIdentity=identity(work.identity);await locked(id,async()=>{
   const existing=await read(id,"accepted");if(existing){if(existing.record.userId!==owner)throw fail("OWNER_MISMATCH");if(existing.record.format!=="ido-erasure-journal-accepted-v2"||JSON.stringify(openIdentity(existing.record))!==JSON.stringify(exactIdentity))throw fail("IDENTITY_MISMATCH");return;}
   if(await read(id,"completed"))throw fail("ACCEPTANCE_MISSING");
   await write(name(id,"accepted"),{format:"ido-erasure-journal-accepted-v2",sourceId,requestId:id,userId:owner,acceptedAt:new Date().toISOString(),identitySealed:sealIdentity({requestId:id,userId:owner,identity:exactIdentity})});
  });},
  async complete(work){const id=uuid(work.requestId),owner=uuid(work.userId);await locked(id,async()=>{
   const accepted=await read(id,"accepted");if(!accepted||accepted.record.userId!==owner)throw fail("ACCEPTANCE_MISSING");
   const objectPlan=await verifiedPlan(work),planSha=digest(objectPlan.bytes);
   const prior=await read(id,"completed");if(prior){if(prior.record.format!=="ido-erasure-journal-completed-v2"||prior.record.userId!==owner||prior.record.acceptedSha256!==digest(accepted.bytes)||prior.record.objectPlanSha256!==planSha)throw fail("RECORD_INVALID");return;}
   const now=Math.max(Date.now(),Date.parse((accepted.record as Accepted).acceptedAt));await write(name(id,"completed"),{format:"ido-erasure-journal-completed-v2",sourceId,requestId:id,userId:owner,acceptedSha256:digest(accepted.bytes),objectPlanSha256:planSha,
    completedAt:new Date(now).toISOString(),expiresAt:new Date(now+(backupDays+1)*86400000).toISOString(),backupDays});
  });},
  async restoreWork(snapshotCreatedAt){await directorySafe();const snapshot=Date.parse(instant(snapshotCreatedAt)),now=Date.now();
   if(snapshot>now+30000||now-snapshot>backupDays*86400000)throw fail("BACKUP_OUTSIDE_PERMITTED_WINDOW");
   const files=await inventory(),acceptedNames=files.filter(f=>/^[a-f0-9-]{36}\.accepted\.json$/u.test(f)).sort();
   if(files.some(f=>f.endsWith(".completed.json")&&!files.includes(f.replace(".completed.json",".accepted.json"))))throw fail("ACCEPTANCE_MISSING");
   const result:AccountErasureRestoreWork[]=[];
   for(const file of acceptedNames){const id=uuid(file.slice(0,36)),accepted=await read(id,"accepted");if(!accepted)throw fail("RECORD_CHANGED");const completed=await read(id,"completed");
    if(completed&&(completed.record.format!=="ido-erasure-journal-completed-v2"||completed.record.userId!==accepted.record.userId||completed.record.acceptedSha256!==digest(accepted.bytes)
     ||Date.parse(completed.record.completedAt)<Date.parse((accepted.record as Accepted).acceptedAt)))throw fail("RECORD_INVALID");
    if(completed&&completed.record.format==="ido-erasure-journal-completed-v2"&&completed.record.objectPlanSha256!==digest((await verifiedPlan({requestId:id,userId:accepted.record.userId})).bytes))throw fail("OBJECT_PLAN_CHANGED");
    if(completed?.record.format==="ido-erasure-journal-completed-v2"&&Date.parse(completed.record.expiresAt)<=now)continue;
    if(accepted.record.format!=="ido-erasure-journal-accepted-v2")throw fail("IDENTITY_UNCONFIRMED");
    result.push({requestId:id,userId:accepted.record.userId,identity:openIdentity(accepted.record),state:completed?"completed":"accepted"});
   }
   return result;
  },
  async prune(){await directorySafe();const names=await inventory();let removed=0;
   for(const id of [...new Set(names.filter(f=>f.endsWith(".tmp")).map(f=>uuid(f.slice(1,37))))]){
    try{await locked(id,async()=>{for(const file of (await inventory()).filter(f=>f.startsWith("."+id+".")&&f.endsWith(".tmp"))){const raw=await readPrivate(file,true);if(raw)await unlinkSame(file,raw);}});}catch(error){if(!(error instanceof AccountErasureError&&error.code==="ACCOUNT_ERASURE_JOURNAL_BUSY"))throw error;}
   }
   for(const file of (await inventory()).filter(f=>/^[a-f0-9-]{36}\.completed\.json$/u.test(f)).sort()){
   const id=uuid(file.slice(0,36));await locked(id,async()=>{const completed=await read(id,"completed"),accepted=await read(id,"accepted");if(!completed||!accepted||completed.record.format!=="ido-erasure-journal-completed-v2"
    ||completed.record.userId!==accepted.record.userId||completed.record.acceptedSha256!==digest(accepted.bytes)||Date.parse(completed.record.completedAt)<Date.parse((accepted.record as Accepted).acceptedAt))throw fail("RECORD_INVALID");
    if(Date.parse(completed.record.expiresAt)>Date.now())return;
    // Completion is removed first. A crash conservatively leaves acceptance requiring replay.
    await unlinkSame(name(id,"completed"),completed);
    for(const f of (await inventory()).filter(n=>n.startsWith(id+".objects.")||n===planName(id))){const page=await readPrivate(f,true,524288);if(page)await unlinkSame(f,page);}
    await unlinkSame(name(id,"accepted"),accepted);removed++;
   });
  }return removed;},
  close(){closed=true;key.fill(0);encryptionKey.fill(0);objectKey.fill(0);},
 };
}
