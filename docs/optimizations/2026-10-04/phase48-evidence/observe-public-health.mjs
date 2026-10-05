import {createHash} from 'node:crypto';
const base='https://staging.fcztcx.com/mobile-candidate/app-api';
const startedAt=new Date().toISOString();
const checks=await Promise.all(['/api/health/ready','/api/agent-runtime/api/v1/health/ready'].map(async path=>{
  try {
    const response=await fetch(base+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});
    let size=0;const chunks=[];
    for await(const chunk of response.body){size+=chunk.byteLength;if(size>1048576)throw Error('RESPONSE_LIMIT');chunks.push(Buffer.from(chunk));}
    const raw=Buffer.concat(chunks),body=JSON.parse(raw.toString('utf8'));
    return {path,status:response.status,bytes:size,sha256:createHash('sha256').update(raw).digest('hex'),cacheControl:response.headers.get('cache-control'),
      ...(path==='/api/health/ready'?{ok:body.ok===true,schemaCompatible:body.schemaCompatible===true,
        schema0138:body.databaseSchemaVersion==='0138_designer_order_intents',postgresReachable:body.postgres?.reachable===true,
        designerAdmissionReady:body.designerOrders?.ready===true,agentAppReady:body.agentApp?.ok===true,
        reportedReleaseSha:typeof body.releaseSha==='string'&&/^[a-f0-9]{40}$/.test(body.releaseSha)?body.releaseSha:null,
        releaseLabelIsImageIdentity:false}:{ok:body.status==='ok',postgresReady:Array.isArray(body.dependencies)&&body.dependencies.some(item=>item.name==='postgres'&&item.status==='ok')})};
  } catch {return {path,status:'not_confirmed',code:'PUBLIC_HEALTH_READ_FAILED'};}
}));
console.log(JSON.stringify({scope:'phase48_anonymous_public_health_observation',startedAt,finishedAt:new Date().toISOString(),base,
  checks,purchaseSchemaVerified:false,businessFlowsTested:false,deviceAccepted:false,releaseReady:false,
  businessWrites:0,modelCalls:0,mobileBuilds:0},null,2));
if(checks.some(check=>check.status!==200||check.ok!==true))process.exitCode=1;
