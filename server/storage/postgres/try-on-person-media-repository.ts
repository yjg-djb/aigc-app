import {readSpecialistLibrary} from "./agent-specialist-read.ts";
import {specialistPhoto} from "./agent-specialist-media.ts";
import {isAgentSchedulerDatabase,isIsolatedAgentDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {claimSchedulerInput,finishSchedulerInput} from "./agent-scheduler-asset-cleanup.ts";
import { randomUUID } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { capturePersonPhotoSource, personPhotoError, personPhotoId, personPhotoReviewInput, personPhotoSnapshot,
  type PersonPhotoRecord, type PersonPhotoRepository, type PersonPhotoSource } from "../../context/try-on-person-media.ts";

type Row = { source_json: string; state: PersonPhotoRecord["state"]; claim_token: string | null;
  review_data_id: string | null; review_decision: PersonPhotoRecord["reviewDecision"];
  revoked_at: Date | string | null; last_absence_at: Date | string | null };
const iso = (value: Date | string | null) => value === null ? null : new Date(value).toISOString();
function decodeSource(json:string){
  const source=capturePersonPhotoSource(JSON.parse(json) as PersonPhotoSource);
  if(personPhotoSnapshot(source)!==json)throw personPhotoError("AI_PERSON_PHOTO_BINDING_INVALID",409);
  return source;
}
function capture(row?: Row): PersonPhotoRecord {
  if (!row) throw personPhotoError();
  const source = decodeSource(row.source_json);
  return { source, state: row.state, claimToken: row.claim_token, reviewDataId: row.review_data_id,
    reviewDecision: row.review_decision, revokedAt: iso(row.revoked_at), lastAbsenceAt: iso(row.last_absence_at) };
}
const active = "exists(select 1 from profiles p where p.id=m.owner_id and p.account_status='active')";
const live = `${active} and m.expires_at>clock_timestamp() and m.revoked_at is null`;
export function createPostgresTryOnPersonMediaRepository(database: Database): PersonPhotoRepository {
  const restrictedWeb=()=>isIsolatedAgentDatabase(database) && !isAgentSchedulerDatabase(database);
  async function ownRequest(actor:string,statement:string,args:readonly unknown[]){
    try{return capture(await readSpecialistLibrary(database,personPhotoId(actor),async tx=>
      (await tx.query<{entry:Row|null}>(statement,args)).rows[0]?.entry??undefined));}
    catch(cause){
      if(cause instanceof Error && (cause as {code?:string}).code==='P0001'){
        if(cause.message==='AI_PERSON_PHOTO_IDEMPOTENCY_CONFLICT')throw personPhotoError(cause.message,409);
        if(cause.message==='AI_PERSON_PHOTO_INPUT_INVALID')throw personPhotoError(cause.message,400);
        if(cause.message==='AI_PERSON_PHOTO_UPLOAD_CLOSED')throw personPhotoError(cause.message,409);
      }
      throw cause;
    }
  }
  async function get(ownerId: string, id: string, tx: QueryExecutor = database) {
    if(isIsolatedAgentDatabase(database))return capture(await specialistPhoto<Row>(database,personPhotoId(ownerId),personPhotoId(id)));
    return capture((await tx.query<Row>(`select m.* from ai_personal_try_on_media m where m.owner_id=$1::uuid and m.id=$2::uuid and ${active}`,
      [personPhotoId(ownerId), personPhotoId(id)])).rows[0]);
  }
  return {
    async begin(received) {
      const s = capturePersonPhotoSource(received);
      if(restrictedWeb())return ownRequest(s.ownerId,"select ido_personal_photo.begin_photo($1) entry",[personPhotoSnapshot(s)]);
      return database.run(async tx => {
        // The owner row lock also serializes deletion against beginning an upload.
        const owner = await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share", [s.ownerId]);
        if (!owner.rows.length) throw personPhotoError();
        await tx.query(`insert into ai_personal_try_on_media(id,owner_id,idempotency_key,request_fingerprint,source_json,
          sha256,byte_length,content_type,storage_identity,object_key,quarantine_key,created_at,expires_at,upload_expires_at,
          consent_version,consent_purpose,consent_accepted_at,review_scope_hash,review_policy_version,state)
          values($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12::timestamptz,$13::timestamptz,$14::timestamptz,
          $15,$16,$12::timestamptz,$17,$18,'uploading') on conflict(owner_id,idempotency_key) do nothing`,
        [s.id, s.ownerId, s.idempotencyKey, s.requestFingerprint, personPhotoSnapshot(s), s.sha256, s.byteLength, s.contentType,
          s.storageIdentity, s.objectKey, s.quarantineKey, s.createdAt, s.expiresAt, s.uploadExpiresAt,
          s.consentVersion, s.consentPurpose, s.reviewScopeHash, s.reviewPolicyVersion]);
        const row = capture((await tx.query<Row>("select * from ai_personal_try_on_media where owner_id=$1::uuid and idempotency_key=$2::uuid for update", [s.ownerId, s.idempotencyKey])).rows[0]);
        if (row.source.requestFingerprint !== s.requestFingerprint) throw personPhotoError("AI_PERSON_PHOTO_IDEMPOTENCY_CONFLICT", 409);
        return row;
      });
    },
    get,
    ...(restrictedWeb()?{enqueueReview:(user:string,id:string)=>ownRequest(user,"select ido_personal_photo.request($1,'enqueue') entry",[personPhotoId(id)])}:{}),
    async claimReview(source, token) {
      const result = await database.query(`update ai_personal_try_on_media m set state='reviewing',claim_token=$2::uuid
        where m.source_json=$1 and m.state='uploading' and m.upload_expires_at>clock_timestamp() and ${live}`,
      [personPhotoSnapshot(source), personPhotoId(token)]);
      return result.rowCount === 1;
    },
    async readCompletedReview(received, token) {
      const source = capturePersonPhotoSource(received), input = personPhotoReviewInput(source);
      const result = await database.query<{ data_id: string; decision: PersonPhotoRecord["reviewDecision"] }>(`
        select r.data_id,r.decision from ai_personal_try_on_media m
        join ai_agent_safety_reviews r on r.data_id=$3
        where m.source_json=$1 and m.claim_token=$2::uuid and m.state='reviewing' and ${live}
          and r.scope_hash=$4 and r.input_sha256=$5 and r.sha256=$6
          and r.purpose='personal_photo' and r.policy_version=$7 and r.state='completed'
          and r.decision in ('allow','review','block') and r.review_id is not null
          and r.completed_at is not null and r.completed_at<=clock_timestamp()`,
      [personPhotoSnapshot(source), personPhotoId(token), input.dataId, input.scopeHash, input.inputSha256, input.sha256, input.policyVersion]);
      const row = result.rows[0];
      if (!row) return null;
      if (row.data_id !== input.dataId || !row.decision || !["allow", "review", "block"].includes(row.decision))
        throw personPhotoError("AI_PERSON_PHOTO_REVIEW_INVALID", 502);
      return Object.freeze({ dataId: row.data_id, decision: row.decision });
    },
    async recordReview(source, token, dataId, decision) {
      const result = await database.query<Row>(`update ai_personal_try_on_media m set state=$4,review_data_id=$3,review_decision=$5
        where m.source_json=$1 and m.claim_token=$2::uuid and m.state='reviewing' and ${live} returning m.*`,
      [personPhotoSnapshot(source), personPhotoId(token), dataId, decision === "allow" ? "publishing" : "rejected", decision]);
      return capture(result.rows[0]);
    },
    async reviewUnknown(source, token) {
      await database.query(`update ai_personal_try_on_media set state='review_unknown'
        where source_json=$1 and claim_token=$2::uuid and state='reviewing'`, [personPhotoSnapshot(source), personPhotoId(token)]);
    },
    async publish(source) {
      const result = await database.query<Row>(`update ai_personal_try_on_media m set state='available'
        where m.source_json=$1 and m.state in ('publishing','available') and ${live} returning m.*`, [personPhotoSnapshot(source)]);
      return capture(result.rows[0]);
    },
    async revoke(ownerId, id) {
      if(restrictedWeb())return ownRequest(ownerId,"select ido_personal_photo.request($1,'revoke') entry",[personPhotoId(id)]);
      return capture((await database.query<Row>(`update ai_personal_try_on_media m set state='revoked',revoked_at=coalesce(m.revoked_at,clock_timestamp())
        where m.owner_id=$1::uuid and m.id=$2::uuid and ${active} returning m.*`, [personPhotoId(ownerId), personPhotoId(id)])).rows[0]);
    },
    async createReadGrant(ownerId, id, tokenSha256, expiresAt) {
      if (!/^[a-f0-9]{64}$/u.test(tokenSha256) || !Number.isFinite(Date.parse(expiresAt))) throw personPhotoError();
      if(isIsolatedAgentDatabase(database)){
        if(!await specialistPhoto<Row>(database,personPhotoId(ownerId),personPhotoId(id),tokenSha256,expiresAt))throw personPhotoError();return;
      }
      const inserted = await database.query(`insert into ai_personal_try_on_media_grants(token_sha256,photo_id,owner_id,source_json,expires_at)
        select $3,m.id,m.owner_id,m.source_json,$4::timestamptz from ai_personal_try_on_media m
        where m.owner_id=$1::uuid and m.id=$2::uuid and m.state='available' and ${live}`,
      [personPhotoId(ownerId), personPhotoId(id), tokenSha256, expiresAt]);
      if (inserted.rowCount !== 1) throw personPhotoError();
    },
    async authorizeReadGrant(tokenSha256) {
      if (!/^[a-f0-9]{64}$/u.test(tokenSha256)) throw personPhotoError();
      const row = isIsolatedAgentDatabase(database) ? (await database.query<{entry:(Row & {grant_expires_at:string})|null}>("select ido_agent_runtime.specialist_photo_grant($1) entry",[tokenSha256])).rows[0]?.entry??undefined : (await database.query<Row & { grant_expires_at: Date | string }>(`select m.*,g.expires_at grant_expires_at
        from ai_personal_try_on_media_grants g join ai_personal_try_on_media m on m.id=g.photo_id and m.owner_id=g.owner_id
        where g.token_sha256=$1 and g.source_json=m.source_json and g.expires_at>clock_timestamp()
        and g.expires_at<=m.expires_at and m.state='available' and ${live}`, [tokenSha256])).rows[0];
      return { source: capture(row).source, expiresAt: iso(row!.grant_expires_at)! };
    },
    async claimCleanup() {
      if(isAgentSchedulerDatabase(database))return claimSchedulerInput(database,"photo",decodeSource);
      return database.run(async tx => {
        const row = (await tx.query<Row>(`select m.* from ai_personal_try_on_media m
          where (m.state='revoked' or m.expires_at<=clock_timestamp() or not ${active})
          and m.cleanup_after<=clock_timestamp() order by m.cleanup_after,m.id for update of m skip locked limit 1`)).rows[0];
        if (!row) return null;
        const source = capture(row).source, token = randomUUID();
        await tx.query(`update ai_personal_try_on_media set state='revoked',revoked_at=coalesce(revoked_at,clock_timestamp()),
          cleanup_token=$2::uuid,cleanup_after=clock_timestamp()+interval '2 minutes' where id=$1::uuid`, [source.id, token]);
        return { source, token };
      });
    },
    async finishCleanup(source, token) {
      if(isAgentSchedulerDatabase(database)){
        if(!await finishSchedulerInput(database,"photo",source.id,personPhotoSnapshot(source),personPhotoId(token)))throw personPhotoError("AI_PERSON_PHOTO_CLEANUP_CONFLICT",409);
        return;
      }
      // Re-observe absence later: an in-flight conditional PUT may finish after
      // revocation. Authorization is already closed throughout this interval.
      // A second absence at least four minutes after the first outlasts any upload
      // timeout, so the photo is settled and never claimed again (infinity).
      const result = await database.query(`update ai_personal_try_on_media set last_absence_at=clock_timestamp(),
        cleanup_after=case when last_absence_at is not null and last_absence_at<=clock_timestamp()-interval '4 minutes' then 'infinity'::timestamptz else clock_timestamp()+interval '5 minutes' end,cleanup_token=null
        where source_json=$1 and cleanup_token=$2::uuid and state='revoked'`, [personPhotoSnapshot(source), personPhotoId(token)]);
      if (result.rowCount !== 1) throw personPhotoError("AI_PERSON_PHOTO_CLEANUP_CONFLICT", 409);
    },
  };
}
