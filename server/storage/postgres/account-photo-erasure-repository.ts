import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { AccountErasureError, type AccountErasureClaim } from "../../context/account-erasure.ts";
import type { AccountPhotoErasureObject, AccountPhotoErasureProgress, AccountPhotoErasureRepository } from "../../context/account-photo-erasure.ts";
import { capturePersonPhotoSource, personPhotoSnapshot, type PersonPhotoSource } from "../../context/try-on-person-media.ts";
import { privateResultId } from "../../context/ai-private-result.ts";

const error = (code: string) => new AccountErasureError(`ACCOUNT_ERASURE_PHOTO_${code}`);
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const number = (value: string | number) => { const result = Number(value); if (!Number.isSafeInteger(result) || result < 0) throw error("COUNT_INVALID"); return result; };
type ProgressRow = { complete: boolean; photo_count: string; confirmed: string; next_check: Date | null };
type ObjectRow = { photo_id: string; owner_id: string; kind: AccountPhotoErasureObject["kind"]; object_key: string; storage_identity: string; source_sha256: string };
const view = (row: ObjectRow): AccountPhotoErasureObject => ({ photoId: row.photo_id, ownerId: row.owner_id, kind: row.kind,
  objectKey: row.object_key, storageIdentity: row.storage_identity, sourceSha256: row.source_sha256 });

export function createPostgresAccountPhotoErasureRepository(database: Database): AccountPhotoErasureRepository {
  async function run<T>(claim: AccountErasureClaim, operation: (tx: QueryExecutor) => Promise<T>) {
    const owner = privateResultId(claim.userId), request = privateResultId(claim.requestId), token = privateResultId(claim.token);
    if (claim.nextStep !== "private_data") throw error("PHASE_INVALID");
    return database.run(async tx => {
      await tx.query("SET LOCAL lock_timeout='2s'"); await tx.query("SET LOCAL statement_timeout='10s'");
      await tx.query("SET LOCAL ROLE ido_account_erasure_worker");
      await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)", [owner, request, token]);
      // Serialize with cancellation, identity rebinding and all new-upload admission through the profile row.
      const profile = (await tx.query<{ identity_issuer: string; identity_subject: string }>("select identity_issuer,identity_subject from public.profiles where id=$1::uuid for update", [owner])).rows[0];
      if (!profile || profile.identity_issuer !== claim.identity.issuer || profile.identity_subject !== claim.identity.subject
        || !(await tx.query<{ allowed: boolean }>("select account_erasure.photo_context($1::uuid) allowed", [owner])).rows[0]?.allowed) throw error("AUTHORITY_REQUIRED");
      return operation(tx);
    });
  }
  async function progress(tx: QueryExecutor, claim: AccountErasureClaim): Promise<AccountPhotoErasureProgress> {
    const row = (await tx.query<ProgressRow>(`select b.completed_at is not null complete,b.photo_count,
      (select count(*) from account_erasure.photo_objects o where o.request_id=b.request_id and o.confirmed_absence_at is not null) confirmed,
      (select min(next_check_at) from account_erasure.photo_objects o where o.request_id=b.request_id and o.confirmed_absence_at is null) next_check
      from account_erasure.photo_batches b where b.request_id=$1::uuid and b.owner_id=$2::uuid`, [claim.requestId, claim.userId])).rows[0];
    if (!row) throw error("MANIFEST_REQUIRED");
    const total = number(row.photo_count) * 2;
    if (!Number.isSafeInteger(total)) throw error("COUNT_INVALID");
    return { complete: row.complete, photos: number(row.photo_count), objectsTotal: total,
      objectsConfirmed: row.complete ? total : number(row.confirmed), nextCheckAt: row.next_check?.toISOString() ?? null };
  }
  return {
    async prepare(claim, originalStorageIdentities) {
      return run(claim, async tx => {
        // Check the entire frozen owner set before the first native operation, not only the next three files.
        if ((await tx.query("select 1 from public.ai_personal_try_on_media where owner_id=$1::uuid and not(storage_identity=any($2::text[])) limit 1",[claim.userId,originalStorageIdentities])).rows.length) throw error("STORAGE_UNBOUND");
        let batch = (await tx.query<{ completed_at: Date | null }>("select completed_at from account_erasure.photo_batches where request_id=$1::uuid for update", [claim.requestId])).rows[0];
        if (batch?.completed_at) {
          if ((await tx.query("select id from public.ai_personal_try_on_media where owner_id=$1::uuid limit 1", [claim.userId])).rows.length) throw error("SOURCE_REAPPEARED");
          return progress(tx, claim);
        }
        if (!batch) await tx.query(`insert into account_erasure.photo_batches(request_id,owner_id,photo_count)
          select $1::uuid,$2::uuid,count(*) from public.ai_personal_try_on_media where owner_id=$2::uuid`, [claim.requestId, claim.userId]);
        // Snapshot/revoke at most 100 sources per call; large accounts are continued, not rejected by a row cap.
        const sources = (await tx.query<{ source_json: string }>(`select m.source_json from public.ai_personal_try_on_media m
          where m.owner_id=$1::uuid and not exists(select 1 from account_erasure.photo_objects o
            where o.request_id=$2::uuid and o.owner_id=m.owner_id and o.photo_id=m.id)
          order by m.id limit 100 for update of m`, [claim.userId, claim.requestId])).rows;
        const objects: AccountPhotoErasureObject[] = [];
        for (const row of sources) {
          const source = capturePersonPhotoSource(JSON.parse(row.source_json) as PersonPhotoSource);
          if (source.ownerId !== claim.userId || personPhotoSnapshot(source) !== row.source_json) throw error("SOURCE_INVALID");
          for (const [kind, key] of [["original", source.objectKey], ["quarantine", source.quarantineKey]] as const) {
            objects.push({ ownerId: source.ownerId, photoId: source.id, kind, objectKey: key, storageIdentity: source.storageIdentity, sourceSha256: sha(row.source_json) });
          }
        }
        if (objects.length) {
          await tx.query(`update public.ai_personal_try_on_media set state='revoked',revoked_at=coalesce(revoked_at,clock_timestamp())
            where owner_id=$1::uuid and id=any($2::uuid[]) and state<>'revoked'`, [claim.userId, [...new Set(objects.map(object => object.photoId))]]);
          await tx.query(`insert into account_erasure.photo_objects(request_id,owner_id,photo_id,kind,object_key,storage_identity,source_sha256,next_check_at)
            select $1::uuid,x."ownerId",x."photoId",x.kind,x."objectKey",x."storageIdentity",x."sourceSha256",account_erasure.photo_clock()
            from jsonb_to_recordset($2::jsonb) as x("ownerId" uuid,"photoId" uuid,kind text,"objectKey" text,"storageIdentity" text,"sourceSha256" text)`, [claim.requestId, JSON.stringify(objects)]);
        }
        return progress(tx, claim);
      });
    },
    async pending(claim, limit) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 3) throw error("BATCH_INVALID");
      return run(claim, async tx => (await tx.query<ObjectRow>(`select * from account_erasure.photo_objects
        where request_id=$1::uuid and owner_id=$2::uuid and confirmed_absence_at is null and next_check_at<=account_erasure.photo_clock()
        order by next_check_at,photo_id,kind limit $3`, [claim.requestId, claim.userId, limit])).rows.map(view));
    },
    async acknowledge(claim, object) {
      if (object.ownerId !== claim.userId) throw error("BINDING_INVALID");
      await run(claim, async tx => {
        const result = await tx.query(`update account_erasure.photo_objects set first_absence_at=account_erasure.photo_clock()
          where request_id=$1::uuid and owner_id=$2::uuid and photo_id=$3::uuid and kind=$4 and object_key=$5
          and storage_identity=$6 and source_sha256=$7 and confirmed_absence_at is null and next_check_at<=account_erasure.photo_clock()`,
        [claim.requestId, claim.userId, object.photoId, object.kind, object.objectKey, object.storageIdentity, object.sourceSha256]);
        if (result.rowCount !== 1) throw error("PROOF_INVALID");
      });
    },
    async finish(claim) {
      return run(claim, async tx => {
        const before = await progress(tx, claim); if (before.complete) return before;
        const ids = (await tx.query<{ id: string }>(`select m.id from public.ai_personal_try_on_media m
          where m.owner_id=$1::uuid and account_erasure.photo_delete_authorized(m.owner_id,m.id)
          order by m.id limit 100 for update of m`, [claim.userId])).rows.map(row => row.id);
        if (ids.length) {
          await tx.query("delete from public.ai_personal_try_on_media_grants where owner_id=$1::uuid and photo_id=any($2::uuid[])", [claim.userId, ids]);
          await tx.query("delete from public.ai_personal_try_on_media where owner_id=$1::uuid and id=any($2::uuid[])", [claim.userId, ids]);
        }
        const remaining = (await tx.query("select id from public.ai_personal_try_on_media where owner_id=$1::uuid limit 1", [claim.userId])).rows.length;
        if (!remaining) {
          await tx.query("update account_erasure.photo_batches set completed_at=account_erasure.photo_clock() where request_id=$1::uuid and completed_at is null", [claim.requestId]);
          // Scrub temporary paths/hashes after successful purge; preserve only the minimal request/count receipt.
          await tx.query("delete from account_erasure.photo_objects where request_id=$1::uuid and owner_id=$2::uuid", [claim.requestId, claim.userId]);
        }
        return progress(tx, claim);
      });
    },
  };
}
