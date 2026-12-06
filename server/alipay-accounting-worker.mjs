import {startAlipayAccountingService} from "./candidates/alipay-accounting-service.ts";

let runtime;
let stopRequested=false;
let closing;
function stop(failed=false){
  if(failed)process.exitCode=1;
  stopRequested=true;
  if(runtime&&!closing)closing=runtime.stop().catch(()=>{process.exitCode=1;});
  return closing;
}
process.once("SIGTERM",()=>{void stop();});
process.once("SIGINT",()=>{void stop();});
try{
  runtime=await startAlipayAccountingService(process.env,()=>{void stop(true);});
  if(stopRequested)await stop();
  else console.log(JSON.stringify({code:"PAYMENT_RUNTIME_STARTED"}));
}catch(error){
  const message=error instanceof Error?error.message:"";
  console.error(JSON.stringify({code:/^PAYMENT_RUNTIME_[A-Z_]+$/u.test(message)?message:"PAYMENT_RUNTIME_STARTUP_FAILED"}));
  process.exitCode=1;
}
