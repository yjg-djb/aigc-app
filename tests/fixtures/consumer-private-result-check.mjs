import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {createPostgresPrivateResultRepository} from "../../server/storage/postgres/ai-private-result-repository.ts";
import {createPrivateResultService} from "../../server/orchestration/ai-private-result-service.ts";
import {privateResultKey,privateResultPath} from "../../server/context/ai-private-result.ts";
import {syntheticStorageIdentity as storageIdentity} from "./private-result-s3.ts";

export async function checkConsumerPrivateResult(admin,webUrl){
  const web=createPostgresDatabase({connectionString:webUrl});
  try{
    const owner=randomUUID(),other=randomUUID(),id=randomUUID(),bytes=Buffer.from("isolated test-only private image");
    await admin.query("insert into profiles(id,display_name) values($1,'test owner'),($2,'test peer')",[owner,other]);
    const data={generationId:id,userId:owner,storageIdentity,sha256:createHash("sha256").update(bytes).digest("hex"),contentType:"image/png",expiresAt:new Date(Date.now()+60000).toISOString(),byteLength:bytes.length};
    const key=privateResultKey(data);
    await admin.query(`insert into ai_generation_jobs(id,user_id,kind,status,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits,
      provider_invoked,attempt_count,max_attempts,image_url,storage_path,retryable,started_at,completed_at)
      values($1,$2,'product','completed','contract','synthetic','live','synthetic','{}'::jsonb,repeat('a',64),'synthetic-private',1,true,1,3,$3,$4,false,now(),now())`,[id,owner,privateResultPath(id),key]);
    await createPostgresPrivateResultRepository(admin).register(data);
    const mode=process.env.WEB_CONSUMER_IDENTITY_SYNC;
    let repository;
    try{process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";repository=createPostgresPrivateResultRepository(web);}
    finally{if(mode===undefined)delete process.env.WEB_CONSUMER_IDENTITY_SYNC;else process.env.WEB_CONSUMER_IDENTITY_SYNC=mode;}
    let reads=0,withdraw=false;
    const service=createPrivateResultService(repository,{storageIdentity,read:async received=>{
      assert.equal(received,key);reads++;
      if(withdraw)await repository.revoke(owner,id);
      return bytes;
    }});
    const unavailable=async(operation,stage)=>assert.rejects(operation,error=>{
      assert.equal(error.statusCode,404,stage+" "+(error.cause?.code??error.code)+" "+(error.cause?.message??error.message));return true;
    });
    await unavailable(service.read(other,id),"foreign read");
    await unavailable(service.revoke(other,id),"foreign revoke");
    assert.equal(reads,0);assert.deepEqual((await service.read(owner,id)).bytes,bytes);
    withdraw=true;
    await unavailable(service.read(owner,id),"in-flight owner revoke");assert.equal(reads,2);
    await unavailable(service.read(owner,id),"owner read after revoke");assert.equal(reads,2);
    await service.revoke(owner,id);
    assert.deepEqual((await admin.query("select state from ai_private_results where generation_id=$1",[id])).rows,[{state:"revoked"}]);
  }finally{await web.close();}
}
