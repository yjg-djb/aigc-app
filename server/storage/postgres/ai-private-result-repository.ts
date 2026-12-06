import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import {readConsumerAsset,revokeConsumerResult} from "./consumer-private-result.ts";
import { savedWorkReadTable } from "./saved-work-retention-schema.ts";
import { requirePrivateStorageIdentity, assertPrivateStorageIdentity } from "../../context/ai-private-storage-identity.ts";
import { privateResultError, privateResultId, privateResultKey, privateResultPath, validatePrivateResult, type PrivateResultRecord, type PrivateResultRepository } from "../../context/ai-private-result.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";

async function owner(tx: QueryExecutor, userId: string, id: string) {
  const found = await tx.query("select j.id from profiles p join ai_generation_jobs j on j.user_id=p.id where p.id=$1::uuid and p.account_status='active' and j.id=$2::uuid for share of p,j", [userId, id]);
  if (!found.rows.length) throw privateResultError();
}
async function locked(tx: QueryExecutor, userId: string, id: string) {
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-private-result:${id}`]);
  await owner(tx, userId, id);
}
export function createPostgresPrivateResultRepository(database: Database): PrivateResultRepository {
  const ordinaryWeb=process.env.WEB_CONSUMER_IDENTITY_SYNC==="restricted-v1"&&!isAgentSchedulerDatabase(database);
  return {
    async register(input) {
      const value = validatePrivateResult(input), key = privateResultKey(value);
      requirePrivateStorageIdentity(value.storageIdentity);
      await database.run(async tx => {
        await locked(tx, value.userId, value.generationId);
        const prior = (await tx.query("select * from ai_private_results where generation_id=$1::uuid", [value.generationId])).rows[0];
        if (prior) {
          assertPrivateStorageIdentity(prior.storage_identity, value.storageIdentity);
          if (prior.state !== "active" || prior.user_id !== value.userId || prior.object_key !== key || Number(prior.byte_length) !== value.byteLength || prior.content_type !== value.contentType || new Date(prior.expires_at as string).toISOString() !== value.expiresAt) throw privateResultError("AI_PRIVATE_RESULT_REGISTRATION_CONFLICT", 409);
          return;
        }
        await tx.query(`insert into ai_private_results(generation_id,user_id,state,object_key,sha256,byte_length,content_type,expires_at,storage_identity)
          values($1::uuid,$2::uuid,'active',$3,$4,$5,$6,$7::timestamptz,$8)`, [value.generationId, value.userId, key, value.sha256, value.byteLength, value.contentType, value.expiresAt, value.storageIdentity]);
      });
    },
    async authorize(user, generation) {
      const userId = privateResultId(user), id = privateResultId(generation);
      const row = isAgentSchedulerDatabase(database)
        ? (await database.query<{asset:Record<string,unknown>|null}>("select ido_agent_execution.display_asset($1,$2,$3,$4,$5,$6,$7) asset",[...agentExecutionLease(userId),id])).rows[0]?.asset
        : ordinaryWeb?await readConsumerAsset(database,userId,id):(await database.query(`select r.* from ${await savedWorkReadTable(database)} r join profiles p on p.id=r.user_id join ai_generation_jobs j on j.id=r.generation_id and j.user_id=r.user_id
        where r.generation_id=$1::uuid and r.user_id=$2::uuid and r.state='active' and r.expires_at>clock_timestamp() and p.account_status='active'
        and j.status='completed' and j.image_url=$3 and j.storage_path=r.object_key`, [id, userId, privateResultPath(id)])).rows[0];
      if (!row) throw privateResultError();
      const value = validatePrivateResult({ storageIdentity: requirePrivateStorageIdentity(row.storage_identity), generationId: id, userId, sha256: String(row.sha256), byteLength: Number(row.byte_length), contentType: row.content_type as PrivateResultRecord["contentType"], expiresAt: new Date(row.expires_at as string).toISOString() });
      if (row.object_key !== privateResultKey(value)) throw privateResultError();
      return { ...value, objectKey: String(row.object_key) };
    },
    async revoke(user, generation) {
      const userId = privateResultId(user), id = privateResultId(generation);
      if(ordinaryWeb)return revokeConsumerResult(database,userId,id);
      await database.run(async tx => {
        await locked(tx, userId, id);
        const prior = (await tx.query("select state from ai_private_results where generation_id=$1::uuid", [id])).rows[0];
        if (!prior) await tx.query("insert into ai_private_results(generation_id,user_id,state,revoked_at) values($1::uuid,$2::uuid,'revoked',clock_timestamp())", [id, userId]);
        else if (prior.state !== "revoked") await tx.query("update ai_private_results set state='revoked',revoked_at=clock_timestamp() where generation_id=$1::uuid", [id]);
      });
    },
  };
}
