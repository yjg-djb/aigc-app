import { describe,it,expect,vi } from "vitest";
import { captureDesignerDeliveryCopy } from "../../server/context/designer-delivery-copy.ts";
import type { RetentionExpiryClaim } from "../../server/context/account-retention-expiry.ts";
import { createAccountRetentionExpiryService } from "../../server/orchestration/account-retention-expiry-service.ts";
const signal=()=>new AbortController().signal,storageIdentity='s3-v1:'+'a'.repeat(64);
function claim():RetentionExpiryClaim {const ownerId=crypto.randomUUID(),versionId=crypto.randomUUID();return {requestId:crypto.randomUUID(),ownerId,versionId,token:crypto.randomUUID(),retainUntil:new Date(Date.now()-86400000).toISOString(),needsNativeProof:true,
 copy:captureDesignerDeliveryCopy({userId:ownerId,designVersionId:versionId,storageIdentity,sourceSha256:'b'.repeat(64),sha256:'c'.repeat(64),byteLength:1,contentType:'image/png'})};}
function fixture(claims=[claim()]){
 const repository={claim:vi.fn(async()=>claims),acknowledge:vi.fn(async()=>{}),finish:vi.fn(async()=>false),fail:vi.fn(async()=>{}),expireContacts:vi.fn(async()=>0),status:vi.fn(async()=>({remainingExpiredCopies:claims.length,remainingExpiredContactRecords:0,reviewRequired:0,nextCheckAt:null}))};
 const native={storageIdentity,removeUnusedDesignerCopy:vi.fn(async(c:RetentionExpiryClaim['copy'])=>({objectKey:c.objectKey,outcome:'absence_observed' as const}))};
 return {claims,repository,native,service:createAccountRetentionExpiryService(repository,new Map([[storageIdentity,native]]))};
}
describe('finite retained-copy expiry orchestration',()=>{
 it('acknowledges actual native absence without claiming final metadata removal on the first pass',async()=>{
  const f=fixture();expect(await f.service.runOnce(signal())).toMatchObject({claimedCopies:1,expiredCopies:0,remainingExpiredCopies:1});expect(f.native.removeUnusedDesignerCopy).toHaveBeenCalledOnce();expect(f.repository.acknowledge).toHaveBeenCalledWith(f.claims[0]);expect(f.repository.fail).not.toHaveBeenCalled();
 });
 it('uses an already-confirmed absence proof without issuing another native deletion',async()=>{
  const f=fixture([{...claim(),needsNativeProof:false}]);f.repository.finish.mockResolvedValue(true);expect((await f.service.runOnce(signal())).expiredCopies).toBe(1);expect(f.native.removeUnusedDesignerCopy).not.toHaveBeenCalled();expect(f.repository.acknowledge).not.toHaveBeenCalled();
 });
 it('binds every destination before any native mutation',async()=>{
  const other={...claim(),copy:captureDesignerDeliveryCopy({...claim().copy,storageIdentity:'oss-v1:'+'d'.repeat(64)})};Object.assign(other,{ownerId:other.copy.userId,versionId:other.copy.designVersionId});const f=fixture([claim(),other]);
  await expect(f.service.runOnce(signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RETENTION_ORIGINAL_STORE_REQUIRED'});expect(f.native.removeUnusedDesignerCopy).not.toHaveBeenCalled();
 });
 it('rejects future or malformed deadlines before native I/O',async()=>{
  for(const retainUntil of ['invalid',new Date(Date.now()+86400000).toISOString()]){const f=fixture([{...claim(),retainUntil}]);await expect(f.service.runOnce(signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RETENTION_BINDING_INVALID'});expect(f.native.removeUnusedDesignerCopy).not.toHaveBeenCalled();}
 });
 it('rejects another owner attached to an otherwise valid copy',async()=>{
  const f=fixture([{...claim(),ownerId:crypto.randomUUID()}]);await expect(f.service.runOnce(signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RETENTION_BINDING_INVALID'});expect(f.native.removeUnusedDesignerCopy).not.toHaveBeenCalled();
 });
 it('never treats a provider error or wrong object receipt as confirmed absence',async()=>{
  const f=fixture();f.native.removeUnusedDesignerCopy.mockResolvedValue({objectKey:'wrong-object',outcome:'absence_observed'});
  await expect(f.service.runOnce(signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RETENTION_BATCH_UNCONFIRMED'});expect(f.repository.acknowledge).not.toHaveBeenCalled();expect(f.repository.finish).not.toHaveBeenCalled();expect(f.repository.fail).toHaveBeenCalledOnce();expect(f.repository.expireContacts).not.toHaveBeenCalled();
 });
 it('reports outstanding legal/source review rather than quiet idle success',async()=>{
  const f=fixture([]);f.repository.status.mockResolvedValue({remainingExpiredCopies:1,remainingExpiredContactRecords:1,reviewRequired:2,nextCheckAt:null});expect(await f.service.runOnce(signal())).toMatchObject({status:'attention_required',reviewRequired:2});
 });
 it('does not acknowledge an absence after caller cancellation',async()=>{
  const f=fixture(),controller=new AbortController();f.native.removeUnusedDesignerCopy.mockImplementation(async copy=>{controller.abort();return {objectKey:copy.objectKey,outcome:'absence_observed'};});await expect(f.service.runOnce(controller.signal)).rejects.toThrow();expect(f.repository.acknowledge).not.toHaveBeenCalled();expect(f.repository.expireContacts).not.toHaveBeenCalled();
 });
});
