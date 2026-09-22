import { randomBytes } from 'node:crypto';
import type { Readable, Writable } from 'node:stream';
import type { ActivationReviewRequest } from '../../server/candidates/ai-operations-review-bridge.ts';

/** Parent owns the Linux lock through child exit; this channel does not acquire
 * one. Responses are bound to the exact activation+backup plan and this process. */
export function createActivationChannel(input:Readable,output:Writable,planSha256:string) {
  if(!/^[a-f0-9]{64}$/u.test(planSha256))throw Error('AI_ACTIVATION_CHANNEL_PLAN_REQUIRED');
  const session=randomBytes(16).toString('hex');let sequence=0,poisoned=false,active=false,used=false,buffer=Buffer.alloc(0);
  let pending:{resolve:(v:unknown)=>void;reject:(e:Error)=>void;dispose:()=>void}|undefined;
  const fail=()=>{
    poisoned=true;
    if(pending){const item=pending;pending=undefined;item.dispose();item.reject(Error('AI_ACTIVATION_CHANNEL_LOST'));}
    input.destroy();output.destroy();
  };
  input.on('error',fail);output.on('error',fail);input.on('end',fail);input.on('close',fail);
  input.on('data',(chunk:Buffer)=>{
    if(poisoned)return;
    if(!Buffer.isBuffer(chunk)){fail();return;}
    buffer=Buffer.concat([buffer,chunk]);if(buffer.length>8192){fail();return;}
    const newline=buffer.indexOf(10);if(newline<0)return;
    try{
      if(newline!==buffer.length-1 || !pending)throw Error();
      const v=JSON.parse(buffer.toString('utf8'));
      if(!v || Object.keys(v).sort().join(',')!=='ok,planSha256,result,sequence,session'
        || v.ok!==true || v.session!==session || v.sequence!==sequence || v.planSha256!==planSha256)throw Error();
      const item=pending;pending=undefined;buffer=Buffer.alloc(0);item.dispose();item.resolve(v.result);
    }catch{fail();}
  });
  const request=(operation:string,args:unknown,signal:AbortSignal):Promise<unknown>=>{
    signal.throwIfAborted();
    if(poisoned || pending || !active && operation!=='begin'){fail();return Promise.reject(Error('AI_ACTIVATION_CHANNEL_INACTIVE'));}
    const raw=JSON.stringify({session,sequence:++sequence,planSha256,operation,args})+'\n';
    if(Buffer.byteLength(raw)>8192){fail();return Promise.reject(Error('AI_ACTIVATION_CHANNEL_LIMIT'));}
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(fail,operation==='review'?65000:10000);
      pending={resolve,reject,dispose:()=>{clearTimeout(timer);signal.removeEventListener('abort',fail);}};
      signal.addEventListener('abort',fail,{once:true});
      if(signal.aborted){fail();return;}
      try{output.write(raw,error=>{if(error)fail();});}catch{fail();}
    });
  };
  input.resume();
  return {
    async run<T>(work:()=>Promise<T>,signal:AbortSignal):Promise<T>{
      if(used)throw Error('AI_ACTIVATION_CHANNEL_USED');used=true;
      try{
        if(await request('begin',null,signal)!==true)throw Error('AI_ACTIVATION_CHANNEL_ACK');active=true;
        const value=await work();
        if(await request('end',null,signal)!==true)throw Error('AI_ACTIVATION_CHANNEL_ACK');
        return value;
      }finally{active=false;fail();}
    },
    async assertClosed(signal:AbortSignal){if(await request('inspect',null,signal)!==true)throw Error('AI_ACTIVATION_HOST_REFUSED');},
    review:(intent:ActivationReviewRequest,signal:AbortSignal)=>request('review',intent,signal),
  };
}
