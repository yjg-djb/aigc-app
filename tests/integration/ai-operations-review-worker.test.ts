// @vitest-environment node
import { Readable } from 'node:stream';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgentSafetyProvider } from '../../server/candidates/agent-safety-provider.ts';
import { readReviewCredentials, REVIEW, runReviewWorker } from '../../ops/management/ai-operations-review-worker.mjs';

const secret=()=>Readable.from([Buffer.from(JSON.stringify({accessKeyId:'LTAIsynthetic',secretAccessKey:'synthetic_only_123'}))]);
// Provider scope is explicitly synthetic here. The production CLI uses the real
// loader to derive it from the pinned identity before making any HTTP request.
const configuration=()=>({provider:'aliyun-green' as const,region:'cn-shenzhen' as const,service:'baselineCheck' as const,
  credentials:{accessKeyId:'LTAIsynthetic',secretAccessKey:'synthetic_only_123'},scopeHash:REVIEW.scopeHash,policyVersion:REVIEW.policyVersion,timeoutMs:30000});
const json=(body:unknown)=>new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}});
describe.skipIf(!existsSync('.tmp/phone-login-runtime-20260922-v1/operations/ai-digital-model-v1.png'))('isolated activation review: real provider logic, synthetic HTTP only',()=>{
  it('sends the exact original once and returns only the actual provider decision',async()=>{
    const image=await readFile('.tmp/phone-login-runtime-20260922-v1/operations/ai-digital-model-v1.png');
    const actions:string[]=[];
    const fetcher:typeof fetch=async(_url,init)=>{
      if(init?.method==='PUT'){actions.push('PUT');expect(init.body).toEqual(image);return new Response(null,{status:200});}
      const action=new URLSearchParams(String(init?.body)).get('Action')!;actions.push(action);
      if(action==='DescribeUploadToken')return json({Code:200,Data:{BucketName:'synthetic-bucket',FileNamePrefix:'test/',
        OssInternetEndPoint:'oss-cn-shenzhen.aliyuncs.com',Expiration:Math.floor(Date.now()/1000)+3600,
        AccessKeyId:'STS.synthetic123',AccessKeySecret:'synthetic_temporary_secret',SecurityToken:'synthetic-token'}});
      expect(JSON.parse(new URLSearchParams(String(init?.body)).get('ServiceParameters')!).dataId).toBe(REVIEW.dataId);
      return json({Code:200,RequestId:'synthetic-review',Data:{DataId:REVIEW.dataId,RiskLevel:'none',Result:[{Label:'nonLabel'}]}});
    };
    expect(await runReviewWorker(secret(),image,createAgentSafetyProvider,configuration,fetcher)).toEqual({
      dataId:REVIEW.dataId,scopeHash:REVIEW.scopeHash,moderationPosts:1,decision:'allow',sha256:REVIEW.sha256,
      policyVersion:REVIEW.policyVersion,reviewId:'synthetic-review'});
    expect(actions).toEqual(['DescribeUploadToken','PUT','ImageModeration']);
  });
  it('rejects a changed image before credentials or HTTP',async()=>{
    let calls=0;
    await expect(runReviewWorker(secret(),Buffer.alloc(16),createAgentSafetyProvider,configuration,async()=>{calls++;throw Error();})).rejects.toThrow();
    expect(calls).toBe(0);
  });
  it('rejects an unbound scope without HTTP',async()=>{
    const image=await readFile('.tmp/phone-login-runtime-20260922-v1/operations/ai-digital-model-v1.png');let calls=0;
    await expect(runReviewWorker(secret(),image,createAgentSafetyProvider,()=>({...configuration(),scopeHash:'a'.repeat(64)}),async()=>{calls++;throw Error();})).rejects.toThrow();
    expect(calls).toBe(0);
  });
  it('refuses arbitrary endpoints and repeated provider RPCs before forwarding',async()=>{
    const image=await readFile('.tmp/phone-login-runtime-20260922-v1/operations/ai-digital-model-v1.png');
    for(const target of ['https://unrelated.example/','https://green-cip.cn-shenzhen.aliyuncs.com/']){
      let calls=0;
      const factory=(_config:unknown,wire:typeof fetch)=>({...configuration(),async review(){
        await wire(target,{method:'POST',body:'Action=DescribeUploadToken'});
        await wire(target,{method:'POST',body:'Action=DescribeUploadToken'});throw Error('unreachable');
      }});
      await expect(runReviewWorker(secret(),image,factory,configuration,async()=>{calls++;return json({});})).rejects.toThrow();
      expect(calls).toBe(target.includes('unrelated')?0:1);
    }
  });
  it('limits the private credential frame and rejects unrelated keys',async()=>{
    await expect(readReviewCredentials(Readable.from([Buffer.alloc(2049)]))).rejects.toThrow();
    await expect(readReviewCredentials(Readable.from([Buffer.from('{"databasePassword":"synthetic"}')]))).rejects.toThrow();
  });
});
