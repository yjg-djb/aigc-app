import {agentProcessBinding,schedulerConnection,acquireAgentScheduler} from "./candidates/agent-scheduler-binding.ts";
import {startConfiguredAgentAppHost} from "./candidates/agent-app-resources.ts";

let host,owner,stopping,requested=false;
async function stop(failed=false) {
  if(failed)process.exitCode=1;
  requested=true;
  if(stopping)return stopping;
  if(host)stopping=(async()=>{try{await host.shutdown("scheduler-stop");}finally{await owner?.close();}})();
  return stopping;
}
process.once("SIGTERM",()=>{void stop();});
process.once("SIGINT",()=>{void stop();});
try{
  const binding=agentProcessBinding(process.env);
  if(binding?.mode!=="worker")throw Error("AGENT_SCHEDULER_MODE_REQUIRED");
  const connection=schedulerConnection(process.env,binding);
  owner=await acquireAgentScheduler(connection,binding,()=>{void stop(true);});
  const configured={...process.env,DATABASE_URL:connection,API_HOST:"127.0.0.1",API_PORT:"0"};
  if(configured.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE==="display-products-0149"){
    const aliases={DATABASE_URL:"DATABASE_URL",OIDC_ISSUER_URL:"OIDC_ISSUER_URL",OIDC_AUDIENCE:"OIDC_AUDIENCE",
      OIDC_JWKS_URL:"OIDC_JWKS_URL",STORAGE_PROVIDER:"AGENT_APP_STORAGE_PROVIDER",STORAGE_IDENTITY:"AGENT_APP_STORAGE_IDENTITY"};
    for(const name of ["REGION","BUCKET","EXPECTED_OWNER","INTERNAL","TIMEOUT_MS","ACCESS_KEY_ID","SECRET_ACCESS_KEY","SESSION_TOKEN"]){
      aliases["OSS_"+name]="AGENT_APP_OSS_"+name;
    }
    for(const [suffix,source] of Object.entries(aliases)){
      const target="DESIGNER_ORDERS_"+suffix;
      if(Object.hasOwn(configured,target) && configured[target]!==configured[source])throw Error("DESIGNER_RESOURCE_BINDING_REFUSED");
      if(configured[source]!==undefined)configured[target]=configured[source];
    }
  }
  const environment=Object.freeze(configured);
  host=await startConfiguredAgentAppHost({environment,services:{},schedulerOwner:owner});
  if(requested)await stop();else console.log(JSON.stringify({code:"AGENT_SCHEDULER_STARTED"}));
}catch(error){
  if(host)await stop(true);else if(owner)await owner.close();
  console.error(JSON.stringify({code:"AGENT_SCHEDULER_STARTUP_FAILED",reason:/^[A-Z0-9_]{1,80}$/.test(error?.code??"")?error.code:"UNCLASSIFIED"}));
  process.exitCode=1;
}
