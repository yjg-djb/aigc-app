import {startNativeIdentityService} from "./candidates/native-identity-service.ts";

let runtime;
let close;
let requested=false;
function stop() {
  requested=true;
  if(runtime && !close) close=runtime.stop().catch(()=>{process.exitCode=1;});
  return close;
}
process.once("SIGTERM",()=>{void stop();});
process.once("SIGINT",()=>{void stop();});
try {
  runtime=await startNativeIdentityService(process.env);
  if(requested)await stop();
  else console.log(JSON.stringify({code:"NATIVE_IDENTITY_SERVICE_STARTED"}));
} catch(error) {
  const msg=error instanceof Error?error.message:"";
  console.error(JSON.stringify({code:/^(IDENTITY|DELETION|MOBILE_NATIVE_AUTH)_[A-Z0-9_]{1,100}$/u.test(msg)?msg:"IDENTITY_STARTUP_FAILED"}));
  process.exitCode=1;
}
