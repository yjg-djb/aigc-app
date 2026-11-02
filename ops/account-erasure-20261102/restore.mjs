import {setTimeout as pause} from 'node:timers/promises';
import {protectedConfiguration} from './configuration.mjs';
import {createAccountErasureResources} from '../../server/candidates/account-erasure-resources.ts';
let resources;
try{
 const [flag,path,timeFlag,time,shaFlag,sha,...rest]=process.argv.slice(2);
 if(flag!=='--configuration'||!path||timeFlag!=='--snapshot-time'||shaFlag!=='--snapshot-sha256'||rest.length||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(time??'')||new Date(time).toISOString()!==time||!/^[a-f0-9]{64}$/u.test(sha??''))throw Error('ACCOUNT_ERASURE_RESTORE_USAGE_INVALID');
 const config=await protectedConfiguration(path);if(!config.executionApproved)throw Error('ACCOUNT_ERASURE_EXECUTION_NOT_APPROVED');
 resources=await createAccountErasureResources(config.resources,'restore');
 const controller=new AbortController(),signal=controller.signal,stop=()=>controller.abort();process.once('SIGTERM',stop);process.once('SIGINT',stop);
 const timer=setTimeout(stop,3600000);
 try{
  // Establish the sole maintenance connection while connections are still allowed.
  // The DBA then closes new connections from another DB and ends all other sessions.
  // This program has no ALTER DATABASE, session termination or reopening privilege.
  await resources.preflight(signal);console.log(JSON.stringify({status:'restore-awaiting-database-isolation',admissionOpened:false}));
  const isolationDeadline=Date.now()+120000;
  for(;;){signal.throwIfAborted();try{await resources.restoreGate();break;}catch(e){if(e?.code!=='ACCOUNT_ERASURE_RESTORE_ISOLATION_REQUIRED'||Date.now()>=isolationDeadline)throw e;}await pause(2000,undefined,{signal});}
  console.log(JSON.stringify(await resources.restorePrepare(time,sha,signal)));
  for(;;){signal.throwIfAborted();const result=await resources.restoreOnce(signal);console.log(JSON.stringify(result));
   if(result.status==='attention_required'){process.exitCode=2;break;}
   if(result.status==='restore-replay-verified')break;
   const next=result.nextCheckAt?Date.parse(result.nextCheckAt):Date.now()+1000;if(!Number.isFinite(next))throw Error('ACCOUNT_ERASURE_RESTORE_PROGRESS_INVALID');
   // Keep the pinned session and assert isolation during waiting; no repeated full
   // source scans, private file decryption or native DELETE before the due time.
   while(Date.now()<next){await pause(Math.min(10000,next-Date.now()),undefined,{signal});await resources.restoreGate();}
  }
 }finally{clearTimeout(timer);process.removeListener('SIGTERM',stop);process.removeListener('SIGINT',stop);}
}catch{
 console.log(JSON.stringify({status:'account-erasure-restore-refused',automaticRetry:false,admissionOpened:false,restoreVerified:false}));process.exitCode=1;
}finally{await resources?.close();}
