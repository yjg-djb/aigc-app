import {open,realpath,lstat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {resolve,dirname,parse} from 'node:path';
/** Explicit Linux service entry; no HTTP server, DDL, ambient credentials or deployment. */
export async function protectedConfiguration(path){
 if(process.platform!=='linux'||typeof process.getuid!=='function'||process.getuid()===0)throw Error('ACCOUNT_ERASURE_DEDICATED_LINUX_USER_REQUIRED');
 const absolute=resolve(path),uid=process.getuid();if(await realpath(absolute)!==absolute)throw Error('ACCOUNT_ERASURE_CONFIGURATION_PATH_UNSAFE');
 let parent=dirname(absolute);while(parent!==parse(parent).root){const st=await lstat(parent);if(!st.isDirectory()||st.isSymbolicLink()||![0,uid].includes(st.uid)||(st.mode&0o022)!==0)throw Error('ACCOUNT_ERASURE_CONFIGURATION_DIRECTORY_UNSAFE');parent=dirname(parent);}
 const fd=await open(absolute,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const before=await fd.stat({bigint:true});if(!before.isFile()||before.nlink!==1n||![0n,BigInt(uid)].includes(before.uid)||(before.mode&0o777n)!==0o600n||before.size>131072n)throw Error('ACCOUNT_ERASURE_CONFIGURATION_FILE_UNSAFE');
  const bytes=await fd.readFile(),after=await fd.stat({bigint:true}),named=await lstat(absolute,{bigint:true});if(before.ino!==after.ino||before.dev!==after.dev||before.size!==after.size||before.mtimeNs!==after.mtimeNs||before.ctimeNs!==after.ctimeNs||before.ino!==named.ino||before.dev!==named.dev||named.isSymbolicLink())throw Error('ACCOUNT_ERASURE_CONFIGURATION_CHANGED');
  const value=JSON.parse(bytes.toString('utf8'));bytes.fill(0);if(!value||value.format!=='ido-account-erasure-control-v1'||typeof value.executionApproved!=='boolean'||!value.resources||Object.keys(value).some(k=>!['format','executionApproved','resources'].includes(k)))throw Error('ACCOUNT_ERASURE_CONFIGURATION_INVALID');return value;
 }finally{await fd.close();}
}
