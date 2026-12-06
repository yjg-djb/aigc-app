import { Client } from "pg";

import type { QueryExecutor } from "../core/database.ts";
import { ACCOUNT_DELETION_EXECUTION, type DeletionClaim, type ErasureCounts } from "../context/account-deletion-execution.ts";
import { assertDeletionCompletion, assertDeletionIntent, type DeletionCompletion } from "../context/account-deletion-recovery.ts";
import { createAccountDeletionWorker, type AccountDeletionEvent } from "../orchestration/account-deletion-worker.ts";
import { identityChannel,identityReady,privateText,socketCall } from "./native-identity-channel.ts";
import { loadAccountDeletionRecovery } from "./account-deletion-recovery-runtime.ts";
import { verifyDeletionLogin, workerDeletionBinding, type DeletionEnvironment } from "./account-deletion-process-binding.ts";

/** A single database session owns the process lock and all fixed operation calls. Losing it stops this executor. */
export async function startIsolatedDeletionWorker(env: DeletionEnvironment, report: (event:AccountDeletionEvent)=>void,
  disconnected: () => void) {
  const expected = workerDeletionBinding(env);
  const connectionString = privateText(env.ACCOUNT_DELETION_WORKER_DATABASE_URL_FILE!,8192);
  const target = new URL(connectionString);
  if (!["postgres:","postgresql:"].includes(target.protocol) || decodeURIComponent(target.username)!==expected.workerRole
      || decodeURIComponent(target.pathname)!=="/"+expected.database) throw Error("DELETION_WORKER_DATABASE_MISMATCH");
  const channel=identityChannel(env,"WORKER");
  await identityReady(channel,expected);
  const client = new Client({connectionString,application_name:"ido-account-deletion-worker",connectionTimeoutMillis:5000,statement_timeout:30_000});
  let closing = false;
  client.on("error",()=>{ if (!closing) disconnected(); });
  await client.connect();
  const db:QueryExecutor = {async query<Row extends object>(sql:string,parameters?:readonly unknown[]) {
    const result = await client.query(sql,parameters ? [...parameters] : undefined);
    return {rows:result.rows as Row[],rowCount:result.rowCount ?? 0};
  }};
  try {
    await verifyDeletionLogin(db,expected,true);
    const lock = (await db.query<{ok:boolean}>("select pg_try_advisory_lock(hashtextextended('ido-isolated-deletion-worker-v1',0)) ok")).rows[0];
    if (!lock?.ok) throw Error("DELETION_WORKER_ALREADY_ACTIVE");
    const check = (await db.query<{ok:boolean}>("select account_deletion_runtime.ready() ok")).rows[0];
    if (check?.ok!==true) throw Error("DELETION_WORKER_DATABASE_NOT_READY");
    const recovery = loadAccountDeletionRecovery(env, async intent => {
      assertDeletionIntent(intent);
      const result = (await db.query<{fact:DeletionCompletion|null}>("select account_deletion_runtime.inspect($1::uuid,$2::uuid) fact",
        [intent.requestId,intent.userId])).rows[0];
      if(!result) throw Error("DELETION_JOURNAL_DATABASE_REQUEST_MISSING");
      if(result.fact!==null) assertDeletionCompletion(result.fact);
      return result.fact;
    });
    if(!recovery) throw Error("DELETION_WORKER_JOURNAL_REQUIRED");
    const worker = createAccountDeletionWorker({
      async claim() {
        const row = (await db.query<{claim:DeletionClaim}>("select account_deletion_runtime.claim() claim")).rows[0];
        if(!row?.claim || !["busy","none","deferred","blocked","execute"].includes(row.claim.kind)) throw Error("DELETION_WORKER_INVALID_CLAIM");
        return row.claim;
      },
      async erase(requestId,userId) {
        const row = (await db.query<{counts:ErasureCounts}>("select account_deletion_runtime.erase($1::uuid,$2::uuid) counts",[requestId,userId])).rows[0];
        if(!row?.counts || typeof row.counts!=="object" || Array.isArray(row.counts) ||
          !Object.values(row.counts).every(value=>Number.isSafeInteger(value)&&value>=0)) throw Error("DELETION_WORKER_INVALID_ERASURE_RESULT");
        return row.counts;
      },
      async defer(id) { await db.query("select account_deletion_runtime.defer($1::uuid)",[id]); },
      async removeForRequest(requestId,userId) {
        const response=await socketCall(channel,"POST","/remove-due",Buffer.from(JSON.stringify({requestId,userId})),"application/json");
        const {outcome}=JSON.parse(response.body.toString());
        if(response.status!==200 || (outcome!=="removed" && outcome!=="absent" && outcome!=="unlinked")) throw Error("DELETION_IDENTITY_UNCONFIRMED");
        return outcome;
      },issuer:expected.issuer,report,recovery,
    });
    const heartbeat = (healthy:boolean)=>db.query("select account_deletion_runtime.report_health($1,$2,$3)",
      [expected.release,expected.issuer,healthy]);
    await heartbeat(false);
    worker.start();
    let publishing: Promise<void> | null = null;
    function publish() {
      if (closing || publishing) return;
      const state=worker.snapshot();
      const healthy=(state.lastResult==="idle" || state.lastResult==="worked") && Date.now()-state.lastFinishedAt < 2*ACCOUNT_DELETION_EXECUTION.intervalMs;
      publishing=(healthy?identityReady(channel,expected).then(()=>true,()=>false):Promise.resolve(false)).then(heartbeat).then(()=>{}).catch(()=>{
        if (!closing) disconnected();
      }).finally(()=>{publishing=null;});
    }
    const timer=setInterval(publish,10000);
    let stopping: Promise<void> | null=null;
    return {stop() {
      if(stopping) return stopping;
      closing=true;clearInterval(timer);
      stopping=(async()=>{
        const stopped=worker.stop();
        try { await publishing;await heartbeat(false); }
        finally { try { await stopped; } finally { await client.end(); } }
      })();
      return stopping;
    }};
  } catch(error) { closing=true;await client.end();throw error; }
}
