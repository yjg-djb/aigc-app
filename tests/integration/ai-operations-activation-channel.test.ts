// @vitest-environment node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { createActivationChannel } from '../../ops/management/ai-operations-activation-channel.ts';
const python=process.env.AI_MAINTENANCE_TEST_PYTHON;
describe.skipIf(!python)('real inherited Node/Python pipes with explicitly synthetic host evidence',()=>{
  const intent={maintenanceId:'synthetic',activationFingerprint:'b'.repeat(64),dataId:'c'.repeat(64),scopeHash:'d'.repeat(64),
    inputSha256:'e'.repeat(64),sha256:'f'.repeat(64),policyVersion:'synthetic-policy',dispatchToken:'synthetic'};
  const start=(mode:string)=>{
    const child=spawn(python!,['-B','tests/fixtures/ai-activation-channel-host.py',mode],{stdio:['pipe','pipe','pipe'],windowsHide:true});
    const done=once(child,'exit');
    return {child,done,channel:createActivationChannel(child.stdout,child.stdin,'a'.repeat(64))};
  };
  for(const mode of ['success','lost-review','missing-completion'])it(mode,async()=>{
    const {child,done,channel}=start(mode);const signal=AbortSignal.timeout(10000);
    try{
      const work=channel.run(async()=>{
        await channel.assertClosed(signal);
        const value=await channel.review(intent,signal);
        expect(value).toMatchObject({dataId:intent.dataId,moderationPosts:1,reviewId:'synthetic-review'});
        return 'finished';
      },signal);
      if(mode==='success')await expect(work).resolves.toBe('finished');else await expect(work).rejects.toThrow();
      expect((await done)[0]).toBe(mode==='success'?0:2);
      await expect(channel.run(async()=>true,signal)).rejects.toThrow('AI_ACTIVATION_CHANNEL_USED');
    }finally{if(child.exitCode===null)child.kill();}
  });
});
