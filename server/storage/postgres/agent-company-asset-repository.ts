import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {claimSchedulerInput,finishSchedulerInput} from "./agent-scheduler-asset-cleanup.ts";
import { randomUUID } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { captureCompanyAsset, companyAssetSnapshot, type CompanyAssetRecord } from "../../context/agent-company-asset.ts";
import { privateResultError, privateResultId } from "../../context/ai-private-result.ts";
import { verifyManagedCompanyAssets } from "./managed-company-assets-candidate.ts";

interface AssetRow { source_json: string; state: "prepared" | "writing" | "available" | "revoked"; }
const unavailable = () => privateResultError("AI_COMPANY_ASSET_UNAVAILABLE", 404);
export function companyAssetFromJson(json: string): CompanyAssetRecord {
  const raw = JSON.parse(json) as CompanyAssetRecord, source = captureCompanyAsset(raw);
  if (companyAssetSnapshot(source) !== json) throw unavailable(); return source;
}
export async function lockCompanyAsset(transaction: QueryExecutor, source: CompanyAssetRecord) {
  const row = (await transaction.query<AssetRow>(`select a.source_json,a.state from ai_agent_company_assets a
    join profiles p on p.id=a.user_id where a.id=$1::uuid and a.user_id=$2::uuid
    and p.account_status='active' and (a.expires_at is null or a.expires_at>clock_timestamp()) for update of a for share of p`, [source.assetId, source.userId])).rows[0];
  if (!row || row.state === "revoked") throw unavailable();
  if (row.source_json !== companyAssetSnapshot(source)) throw privateResultError("AI_COMPANY_ASSET_CONFLICT", 409); return row;
}
export function createPostgresCompanyAssetRepository(database: Database) {
  async function authorize(userId: string, assetId: string) {
    const row = (await database.query<{ source_json: string }>(`select a.source_json from ai_agent_company_assets a
      join ai_agent_media_sources s on s.company_asset_id=a.id and s.user_id=a.user_id where a.id=$1::uuid and a.user_id=$2::uuid`, [privateResultId(assetId), privateResultId(userId)])).rows[0];
    if (!row) throw unavailable(); return companyAssetFromJson(row.source_json);
  }
  return {
    authorize,
    async prepare(source: CompanyAssetRecord) {
      return database.run(async tx => {
        if (source.expiresAt === null) await verifyManagedCompanyAssets(tx);
        await tx.query(`insert into ai_agent_company_assets(id,user_id,source_json,sha256,object_key,byte_length,content_type,storage_identity,rights_ref,expires_at,state)
          values($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9,$10::timestamptz,'prepared') on conflict(id) do nothing`,
        [source.assetId, source.userId, companyAssetSnapshot(source), source.sha256, source.objectKey, source.byteLength, source.contentType, source.storageIdentity, source.rightsRef, source.expiresAt]);
        return (await lockCompanyAsset(tx, source)).state;
      });
    },
    async beginWrite(source: CompanyAssetRecord, dataId: string) {
      return database.run(async tx => {
        const row = await lockCompanyAsset(tx, source);
        if (row.state !== "prepared") return false;
        await tx.query("update ai_agent_company_assets set state='writing',review_data_id=$2 where id=$1::uuid", [source.assetId, dataId]); return true;
      });
    },
    async publish(source: CompanyAssetRecord) {
      await database.run(async tx => {
        const row = await lockCompanyAsset(tx, source);
        if (row.state === "available") return;
        if (row.state !== "writing") throw unavailable();
        await tx.query("update ai_agent_company_assets set state='available' where id=$1::uuid", [source.assetId]);
      });
      return authorize(source.userId, source.assetId);
    },
    async revoke(userId: string, assetId: string) {
      const result = await database.query("update ai_agent_company_assets set state='revoked' where id=$1::uuid and user_id=$2::uuid", [privateResultId(assetId), privateResultId(userId)]);
      if (!result.rowCount) throw unavailable();
    },
    async claimCleanup() {
      if(isAgentSchedulerDatabase(database))return claimSchedulerInput(database,"company",companyAssetFromJson);
      return database.run(async tx => {
        const row = (await tx.query<{ source_json: string }>(`select a.source_json from ai_agent_company_assets a join profiles p on p.id=a.user_id
          where a.review_data_id is not null and (a.state='revoked' or a.expires_at<=clock_timestamp() or p.account_status<>'active')
          and a.cleanup_after<=clock_timestamp() order by a.cleanup_after,a.id for update of a skip locked limit 1`)).rows[0];
        if (!row) return null;
        const source = companyAssetFromJson(row.source_json), token = randomUUID();
        await tx.query("update ai_agent_company_assets set state='revoked',cleanup_token=$2::uuid,cleanup_after=clock_timestamp()+interval '2 minutes' where id=$1::uuid", [source.assetId, token]);
        return { source, token };
      });
    },
    async finishCleanup(source: CompanyAssetRecord, token: string) {
      if(isAgentSchedulerDatabase(database)){
        if(!await finishSchedulerInput(database,"company",source.assetId,companyAssetSnapshot(source),token))throw privateResultError("AI_COMPANY_CLEANUP_CLAIM_LOST",409);
        return;
      }
      // Repeat observations: a timed-out remote PUT can land after the first DELETE/HEAD.
      // A second absence at least four minutes after the first settles the asset for good (infinity).
      const result = await database.query(`update ai_agent_company_assets set cleanup_token=null,last_absence_at=clock_timestamp(),cleanup_after=case when last_absence_at is not null and last_absence_at<=clock_timestamp()-interval '4 minutes' then 'infinity'::timestamptz else clock_timestamp()+interval '5 minutes' end
        where id=$1::uuid and source_json=$2 and cleanup_token=$3::uuid and state='revoked'`, [source.assetId, companyAssetSnapshot(source), token]);
      if (result.rowCount !== 1) throw privateResultError("AI_COMPANY_CLEANUP_CLAIM_LOST", 409);
    },
  };
}
