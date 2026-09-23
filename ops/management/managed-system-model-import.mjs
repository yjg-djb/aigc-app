/** Trusted, single-image operator. Runs only after explicit new review approval.
 * Credentials and original PNG arrive on inherited stdin, never argv or logs.
 */
import { createHash } from 'node:crypto';
export const PLAN = Object.freeze({
  ownerId:'7a448f33-f112-447b-9f7a-2623cfd5ee69', originalAsset:'c27069be-f6d6-4bea-a2a1-32b42052029d',
  assetId:'af7997c6-4352-4c85-9b0c-127966391154', modelId:'041ac550-aac7-41de-a7ab-749637d4193a',
  batchId:'f0813018-3b03-4a58-b3ed-14f08fdc65ae', title:'数字人模特 · 灰衣正面',
  rightsRef:'user-authorized-digital-model-20260910', bytes:1839859,
  sha256:'079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847',
  storageIdentity:'oss-v1:bb1abf4352c739fab4274af35a85bb72783683f2a15a81e92888ba23e7e8a606',
  maximumReviews:1, retention:'until_revoked', imageGenerations:0,
});
const require = ok => { if (ok !== true) throw Error('MANAGED_MODEL_IMPORT_REFUSED'); };
const hash = b => createHash('sha256').update(b).digest('hex');

export async function importManagedModel({database, storage, review, createOperations, createMedia, image, signal}) {
  require(Buffer.isBuffer(image) && image.length===PLAN.bytes && hash(image)===PLAN.sha256 && storage.storageIdentity===PLAN.storageIdentity);
  const rows=(await database.query(`select a.user_id,a.rights_ref,a.sha256,a.byte_length,a.storage_identity,a.state,p.account_status
    from ai_agent_company_assets a join profiles p on p.id=a.user_id where a.id=$1`,[PLAN.originalAsset])).rows;
  require(rows.length===1);
  const original=rows[0];
  require(original.user_id===PLAN.ownerId && original.rights_ref===PLAN.rightsRef && original.sha256===PLAN.sha256
    && original.byte_length===PLAN.bytes && original.storage_identity===PLAN.storageIdentity && original.state==='revoked' && original.account_status==='active');
  const source={assetId:PLAN.assetId,userId:PLAN.ownerId,rightsRef:PLAN.rightsRef,sha256:PLAN.sha256,byteLength:PLAN.bytes,
    contentType:'image/png',storageIdentity:PLAN.storageIdentity,expiresAt:null,retention:PLAN.retention};
  const ops=createOperations(database,storage,review);
  await ops.ingest(source,image,signal);
  const manifest={version:1,batchId:PLAN.batchId,ownerId:PLAN.ownerId,models:[{id:PLAN.modelId,title:PLAN.title,
    approvalRef:PLAN.rightsRef,assetId:PLAN.assetId,sha256:PLAN.sha256}]};
  const plan=await ops.prepareImport(manifest,signal);
  await ops.executeImport(manifest,plan.planSha256,signal);
  const media=createMedia(database,storage);
  require((await media.listModels(PLAN.ownerId)).some(m=>m.id===PLAN.modelId));
  const originalRead=await media.readModel(PLAN.ownerId,PLAN.modelId,signal);
  require(hash(originalRead.bytes)===PLAN.sha256);
  return {status:'model-imported',modelId:PLAN.modelId,assetId:PLAN.assetId,bytes:originalRead.bytes.length,
    sha256:PLAN.sha256,retention:PLAN.retention,userDisplayAccepted:false};
}

export async function run(input) {
  let database,storage; const chunks=[];let length=0;let posts=0;
  const signal=AbortSignal.timeout(90000);
  try {
    for await(const chunk of input){const b=Buffer.from(chunk);chunks.push(b);length+=b.length;require(length<=2600000);}
    const raw=Buffer.concat(chunks);let received;
    try {received=JSON.parse(raw.toString('utf8'));} finally {raw.fill(0);}
    require(Object.keys(received).sort().join(',')==='frame,image');
    const {parseApiFrame,applyApiFrame}=await import('/candidate-start.mjs');
    const frame=Buffer.from(received.frame,'ascii'), env={...process.env};
    try {applyApiFrame(parseApiFrame(frame),env);} finally {frame.fill(0);received.frame=undefined;}
    require(env.AI_OPERATIONS_ENABLED==='true');
    const {loadAgentAppResourceConfiguration}=await import('/app/server/candidates/agent-app-resource-configuration.ts');
    const {loadAgentSafetyConfiguration}=await import('/app/server/candidates/agent-safety-configuration.ts');
    const {createPostgresDatabase}=await import('/app/server/storage/postgres/database.ts');
    const {verifyManagedCompanyAssets}=await import('/app/server/storage/postgres/managed-company-assets-candidate.ts');
    const {createOssPrivateResultStorage}=await import('/app/server/engines/oss-private-result-storage.ts');
    const {createAgentSafetyProvider}=await import('/app/server/candidates/agent-safety-provider.ts');
    const {createPostgresSafetyReviewJournal}=await import('/app/server/storage/postgres/agent-safety-review-repository.ts');
    const {createAgentSafetyReviewService}=await import('/app/server/orchestration/agent-safety-review-service.ts');
    const {createAgentCompanyAssetOperations}=await import('/app/server/candidates/agent-company-model-import.ts');
    const {createAgentMediaService}=await import('/app/server/orchestration/agent-app-media-service.ts');
    const {createPostgresAgentMediaRepository}=await import('/app/server/storage/postgres/agent-app-media-repository.ts');
    const {loadAgentAppMediaConfiguration}=await import('/app/server/candidates/agent-app-media-configuration.ts');
    const config=loadAgentAppResourceConfiguration(env),reviewConfig=loadAgentSafetyConfiguration(env);
    require(config.storage.provider==='aliyun-oss' && reviewConfig.provider==='aliyun-green');
    const address=new URL(config.databaseUrl);
    address.searchParams.set('options','-c statement_timeout=10000 -c lock_timeout=5000');
    database=createPostgresDatabase({connectionString:address.href,maxConnections:2,connectionTimeoutMs:5000});
    await verifyManagedCompanyAssets(database);
    storage=createOssPrivateResultStorage(config.storage);
    const provider=createAgentSafetyProvider(reviewConfig,async(url,init)=>{
      if(new URLSearchParams(typeof init?.body==='string'?init.body:'').get('Action')==='ImageModeration'){
        require(posts===0);posts++;
      }
      return fetch(url,{...init,redirect:'error'});
    });
    const review=createAgentSafetyReviewService(createPostgresSafetyReviewJournal(database,true),provider,reviewConfig);
    const result=await importManagedModel({database,storage,review,createOperations:createAgentCompanyAssetOperations,
      createMedia:(db,s)=>createAgentMediaService(createPostgresAgentMediaRepository(db),s,{...loadAgentAppMediaConfiguration(env),timeoutMs:config.timeoutMs}),
      image:Buffer.from(received.image,'base64'),signal});
    return {...result,moderationPosts:posts};
  } finally {for(const b of chunks)b.fill(0);await database?.close();storage?.close();}
}
