import { readFile } from 'node:fs/promises';
import { activationWorkerPlanSha, runActivationWorker, type ActivationWorkerPlan } from './ai-operations-activation-worker.ts';

// The verified owner supplies public plan JSON, its independently fixed digest,
// and a read-only original PNG mount. Credentials arrive only on inherited stdin.
try {
  if(process.argv.length!==4 || !process.argv[2] || Buffer.byteLength(process.argv[2])>8192)throw Error();
  const plan:ActivationWorkerPlan=JSON.parse(process.argv[2]);
  if(activationWorkerPlanSha(plan)!==process.argv[3])throw Error();
  const image=await readFile('/candidate/ai-digital-model-v1.png');
  const result=await runActivationWorker(process.stdin,process.stdout,plan,image,AbortSignal.timeout(110000));
  if(result.status!=='activated')throw Error();
}catch { process.exitCode=1; }
finally{process.stdin.destroy();}
