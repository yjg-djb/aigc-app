import { createHash,randomUUID } from "node:crypto";
import { describe,expect,it } from "vitest";
import { createRetainedDesignerCopyVerifier } from "../../server/orchestration/account-retained-copy-verifier.ts";
import { captureDesignerDeliveryCopy } from "../../server/context/designer-delivery-copy.ts";
import { createOssPrivateResultStorage } from "../../server/engines/oss-private-result-storage.ts";
import { ossStorageFixture } from "../fixtures/oss-private-storage.ts";
import { syntheticPrivateS3 } from "../fixtures/private-result-s3.ts";

const signal=()=>new AbortController().signal;
describe('retained formal design copy verification',()=>{
 for(const kind of ['oss','s3'] as const){
  const setup=()=>{
   const fixture=kind==='oss'?ossStorageFixture():syntheticPrivateS3();
   const store='storage' in fixture?fixture.storage:createOssPrivateResultStorage(fixture.config,fixture.fetcher);
   const bytes=Buffer.from('Synthetic final order design, not private draft history');
   const copy=captureDesignerDeliveryCopy({userId:randomUUID(),designVersionId:randomUUID(),sourceSha256:'a'.repeat(64),storageIdentity:store.storageIdentity!,sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length,contentType:'image/png'});
   return {fixture,store,bytes,copy,key:kind==='s3'?'/synthetic-ai-private/'+copy.objectKey:copy.objectKey,verifier:createRetainedDesignerCopyVerifier(new Map([[copy.storageIdentity,store]]))};
  };
  it(`${kind}: verifies actual bytes in the original private store and performs no writes`,async()=>{
   const f=setup();try{await f.store.writeDesignerDeliveryCopy(f.copy,f.bytes,{signal:signal()});f.fixture.calls.length=0;
    expect(await f.verifier.verify(f.copy,signal())).toEqual({...f.copy,outcome:'retained_copy_verified'});
    expect(f.fixture.calls.length).toBeGreaterThan(1);
    for(const call of f.fixture.calls){const method='method' in call?call.method:call.request.method;expect(['GET','HEAD']).toContain(method);}
    expect(f.fixture.objects.has(f.key)).toBe(true);
   }finally{f.store.close();}
  });
  it(`${kind}: refuses a missing copy even if its staged source remains in the database`,async()=>{
   const f=setup();try{await expect(f.verifier.verify(f.copy,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RETAINED_COPY_CONTENT_UNCONFIRMED'});}finally{f.store.close();}
  });
  it(`${kind}: rejects an altered object key before network access`,async()=>{
   const f=setup();try{await expect(f.verifier.verify({...f.copy,objectKey:f.copy.objectKey.replace('designer-delivery-copies/','ai-private-results/')},signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RETAINED_COPY_BINDING_INVALID'});expect(f.fixture.calls).toHaveLength(0);}finally{f.store.close();}
  });
  it(`${kind}: never falls back to the current bucket when the original identity is missing`,async()=>{
   const f=setup();try{await expect(createRetainedDesignerCopyVerifier(new Map()).verify(f.copy,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RETAINED_COPY_ORIGINAL_STORE_REQUIRED'});expect(f.fixture.calls).toHaveLength(0);}finally{f.store.close();}
  });
  it(`${kind}: rejects corrupted or truncated bytes rather than trusting a successful read status`,async()=>{
   const f=setup();try{await f.store.writeDesignerDeliveryCopy(f.copy,f.bytes,{signal:signal()});const object=f.fixture.objects.get(f.key)!;object.bytes=Buffer.alloc(f.bytes.length);
    await expect(f.verifier.verify(f.copy,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RETAINED_COPY_CONTENT_UNCONFIRMED'});
   }finally{f.store.close();}
  });
  it(`${kind}: refuses public storage policy changes before accepting retention evidence`,async()=>{
   const f=setup();try{await f.store.writeDesignerDeliveryCopy(f.copy,f.bytes,{signal:signal()});if(typeof f.fixture.controls.public==='string')f.fixture.controls.public='true';else f.fixture.controls.public=true;
    await expect(f.verifier.verify(f.copy,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RETAINED_COPY_CONTENT_UNCONFIRMED'});
   }finally{f.store.close();}
  });
  it(`${kind}: an already aborted job cannot read or verify a copy`,async()=>{
   const f=setup();try{const controller=new AbortController();controller.abort();await expect(f.verifier.verify(f.copy,controller.signal)).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RETAINED_COPY_ABORTED'});expect(f.fixture.calls).toHaveLength(0);}finally{f.store.close();}
  });
 }
 it('sanitizes arbitrary adapter errors without leaking private response bodies',async()=>{
  const copy=captureDesignerDeliveryCopy({userId:randomUUID(),designVersionId:randomUUID(),sourceSha256:'a'.repeat(64),storageIdentity:'oss-v1:'+'b'.repeat(64),sha256:'c'.repeat(64),byteLength:1,contentType:'image/png'});
  const verifier=createRetainedDesignerCopyVerifier(new Map([[copy.storageIdentity,{storageIdentity:copy.storageIdentity,read:async()=>{throw Error('synthetic private contact and token');}}]]));
  await expect(verifier.verify(copy,signal())).rejects.toMatchObject({message:'ACCOUNT_ERASURE_RETAINED_COPY_CONTENT_UNCONFIRMED'});
 });
});
