import {startCommerceMaintenance} from "./candidates/commerce-maintenance.ts";

const abort=new AbortController();
let runtime,closing;
function stop(failed=false){
  if(failed)process.exitCode=1;
  abort.abort();
  if(runtime&&!closing)closing=runtime.stop().catch(()=>{process.exitCode=1;});
  return closing;
}
process.once("SIGTERM",()=>{void stop();});
process.once("SIGINT",()=>{void stop();});
let lastFailure="";
try{
  runtime=await startCommerceMaintenance(process.env,()=>{void stop(true);},abort.signal,{
    ready(){lastFailure="";console.log(JSON.stringify({code:"COMMERCE_MAINTENANCE_READY"}));},
    unhealthy(errors){
      const notice=JSON.stringify({code:"COMMERCE_MAINTENANCE_NOT_READY",errors});
      if(notice!==lastFailure){lastFailure=notice;console.error(notice);}
    },
  });
  if(abort.signal.aborted)await stop();
}catch(error){
  const message=error instanceof Error?error.message:"";
  const code=/^COMMERCE_MAINTENANCE_[A-Z_]+$/u.test(message)?message:"COMMERCE_MAINTENANCE_START_FAILED";
  console.error(JSON.stringify({code}));process.exitCode=1;
}
