import {startCrowdfundingSettler} from "./candidates/crowdfunding-settlement.ts";

let runtime,closing;
const abort=new AbortController();
function stop(failed=false){
  if(failed)process.exitCode=1;
  abort.abort();
  if(runtime&&!closing)closing=runtime.stop().catch(()=>{process.exitCode=1;});
  return closing;
}
process.once("SIGTERM",()=>{void stop();});
process.once("SIGINT",()=>{void stop();});
try{
  runtime=await startCrowdfundingSettler(process.env,()=>{void stop(true);},abort.signal);
  if(abort.signal.aborted)await stop();
  else console.log(JSON.stringify({code:"CROWDFUNDING_SETTLER_READY"}));
}catch(error){
  const code=error instanceof Error&&/^CROWDFUNDING_SETTLER_[A-Z_]+$/u.test(error.message)?error.message:"CROWDFUNDING_SETTLER_START_FAILED";
  console.error(JSON.stringify({code}));process.exitCode=1;
}
