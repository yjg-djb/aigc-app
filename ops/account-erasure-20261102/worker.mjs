import {protectedConfiguration} from './configuration.mjs';
import {createAccountErasureResources} from '../../server/candidates/account-erasure-resources.ts';

let runtime;
try{
 const [mode,flag,path,...rest]=process.argv.slice(2);
 const acceptance=mode==='acceptance-once',request=acceptance&&rest.length===2&&rest[0]==='--request'?rest[1]:null;
 if(!['status','preflight','once','acceptance-once','repair-completions'].includes(mode)||flag!=='--configuration'||!path||(acceptance?(!request||!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(request)):rest.length>0))throw Error('ACCOUNT_ERASURE_USAGE_INVALID');
 const config=await protectedConfiguration(path);if(['once','acceptance-once','repair-completions'].includes(mode)&&!config.executionApproved)throw Error('ACCOUNT_ERASURE_EXECUTION_NOT_APPROVED');
 runtime=await createAccountErasureResources(config.resources,'normal',acceptance?{onlyRequestId:request}:undefined);
 const controller=new AbortController(),stop=()=>controller.abort();process.once('SIGTERM',stop);process.once('SIGINT',stop);
 const timer=setTimeout(stop,135000);let result;
 try{result=acceptance?await runtime.runAccountPhase(controller.signal):mode==='status'?{status:'account-erasure-status-observed',groups:await runtime.status()}:mode==='preflight'?await runtime.preflight(controller.signal):mode==='repair-completions'?await runtime.repairCompletionRecords(new Date().toISOString(),controller.signal):await runtime.runOnce(controller.signal);}finally{clearTimeout(timer);process.removeListener('SIGTERM',stop);process.removeListener('SIGINT',stop);}
 // All returned fields are bounded counts, status/error codes and dates; no identity/key/URL.
 console.log(JSON.stringify(result));
 if(result?.status==='attention_required'||result?.status==='completion_record_pending'||result?.account?.status==='attention_required'||result?.account?.status==='completion_record_pending'||result?.retention?.status==='attention_required'||result?.security?.status==='attention_required'||result?.operational?.status==='attention_required'||result?.cases?.status==='attention_required'||result?.proofs?.status==='attention_required'||result?.journal?.status==='attention_required'||result?.security?.reviewRequired===true||result?.operational?.reviewRequired===true||result?.pendingRequests>0)process.exitCode=2;
}catch{
 console.log(JSON.stringify({status:'account-erasure-command-refused',automaticRetry:false,accountDeletionCompleted:false}));process.exitCode=1;
}finally{await runtime?.close();}
