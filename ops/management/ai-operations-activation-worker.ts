import type { Readable, Writable } from 'node:stream';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { readMaintenancePassword } from '../designer-orders/maintenance-input.ts';
import { readDesignerMaintenanceDatabaseIdentity } from '../designer-orders/maintenance-readback.ts';
import { designerMigrationPlanSha, type MigrationPlan } from '../designer-orders/maintenance-migration.ts';
import { designerFingerprint } from '../../server/context/designer-session.ts';
import { activateAiOperationsCandidate, type AiActivationPlan } from '../../server/candidates/ai-operations-activation.ts';
import { createActivationReviewBridge } from '../../server/candidates/ai-operations-review-bridge.ts';
import { createActivationChannel } from './ai-operations-activation-channel.ts';

export interface ActivationWorkerPlan { database:MigrationPlan; activation:AiActivationPlan; policyVersion:string }
export function activationWorkerPlanSha(plan:ActivationWorkerPlan){
  return designerFingerprint([designerMigrationPlanSha(plan.database),plan.activation,plan.policyVersion]);
}

/** Invoke inside the owned network=container:<isolated-maintenance-db> worker.
 * Supervisor pins this module, all mounted dependencies, plan and original PNG.
 * No environment-discovered database, public listener, provider key or paid HTTP. */
export async function runActivationWorker(input:Readable,output:Writable,received:ActivationWorkerPlan,image:Uint8Array,signal:AbortSignal){
  const plan:ActivationWorkerPlan=JSON.parse(JSON.stringify(received)),sha=activationWorkerPlanSha(plan);
  const password=await readMaintenancePassword(input,sha);
  let database;
  try{database=createPostgresDatabase({connectionString:`postgresql://postgres:${password.toString('ascii')}@127.0.0.1:5432/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867`,
    maxConnections:1,connectionTimeoutMs:5000,applicationName:'ido-ai-activation-maintenance'});}
  finally{password.fill(0);}
  try{
    if(await readDesignerMaintenanceDatabaseIdentity(database)!==plan.database.databaseIdentity)throw Error('AI_ACTIVATION_DATABASE_CHANGED');
    const channel=createActivationChannel(input,output,sha);
    const provider=createActivationReviewBridge(database,plan.activation,plan.policyVersion,channel.review);
    return await channel.run(()=>activateAiOperationsCandidate(database,plan.activation,provider,image,()=>channel.assertClosed(signal),signal),signal);
  }finally{await database.close();}
}
