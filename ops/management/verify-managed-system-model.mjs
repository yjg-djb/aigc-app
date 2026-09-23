/** Read-only reconciliation after a committed import; no review or import API. */
import {createHash} from 'node:crypto';
export async function verify(input) {
  const {readApiFrame,applyApiFrame}=await import('/candidate-start.mjs');
  const env={...process.env};applyApiFrame(await readApiFrame(input),env);
  const {loadAgentAppResourceConfiguration}=await import('/app/server/candidates/agent-app-resource-configuration.ts');
  const {loadAgentAppMediaConfiguration}=await import('/app/server/candidates/agent-app-media-configuration.ts');
  const {createPostgresDatabase}=await import('/app/server/storage/postgres/database.ts');
  const {createOssPrivateResultStorage}=await import('/app/server/engines/oss-private-result-storage.ts');
  const {createPostgresAgentMediaRepository}=await import('/app/server/storage/postgres/agent-app-media-repository.ts');
  const {createAgentMediaService}=await import('/app/server/orchestration/agent-app-media-service.ts');
  const config=loadAgentAppResourceConfiguration(env),url=new URL(config.databaseUrl);
  url.searchParams.set('options','-c default_transaction_read_only=on -c statement_timeout=10000');
  const db=createPostgresDatabase({connectionString:url.href,maxConnections:1,connectionTimeoutMs:5000});
  let storage;
  try {
    const id='041ac550-aac7-41de-a7ab-749637d4193a',asset='af7997c6-4352-4c85-9b0c-127966391154',owner='7a448f33-f112-447b-9f7a-2623cfd5ee69';
    const rows=(await db.query(`select a.state,a.expires_at,a.source_json::jsonb->>'retention' retention,r.data_id,r.state review_state,r.decision,r.purpose
      from ai_agent_company_assets a join ai_agent_safety_reviews r on r.data_id=a.review_data_id where a.id=$1::uuid`,[asset])).rows;
    const row=rows[0];
    if(rows.length!==1||row.state!=='available'||row.expires_at!==null||row.retention!=='until_revoked'||row.review_state!=='completed'||row.decision!=='allow'||row.purpose!=='company_asset')throw Error('MODEL_RECONCILE_REFUSED');
    storage=createOssPrivateResultStorage(config.storage);
    const media=createAgentMediaService(createPostgresAgentMediaRepository(db),storage,{...loadAgentAppMediaConfiguration(env),timeoutMs:config.timeoutMs});
    const models=await media.listModels(owner);
    if(!models.some(m=>m.id===id))throw Error('MODEL_NOT_RESOLVABLE');
    const read=await media.readModel(owner,id,AbortSignal.timeout(30000)),sha256=createHash('sha256').update(read.bytes).digest('hex');
    if(read.bytes.length!==1839859||sha256!=='079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847')throw Error('MODEL_BYTES_CHANGED');
    return {status:'model-import-authoritatively-verified',modelId:id,assetId:asset,review:row,bytes:read.bytes.length,sha256,availableModels:models.length,paidCalls:0,readOnly:true,userDisplayAccepted:false};
  } finally {await db.close();storage?.close();}
}
