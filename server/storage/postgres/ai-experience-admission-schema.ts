import type { QueryExecutor } from "../../core/database.ts";
import { governanceError } from "../../context/platform-governance.ts";
import { aiExperienceAdmissionMigration, aiExperienceAdmissionFunctionSha256 } from "./ai-experience-admission-migration.ts";
/** Older isolated designer test profiles have no platform trigger. A managed platform must install 0149 first. */
export async function verifyExperienceAdmission(tx: QueryExecutor): Promise<void> {
 const row=(await tx.query<{digest:string}>("select encode(sha256(convert_to(prosrc,'UTF8')),'hex') digest from pg_proc where oid=to_regprocedure('public.enforce_platform_ai_admission()')")).rows[0];
 if(!row)return;
 const ledger=(await tx.query<{checksum:string}>("select checksum from app_schema_migrations where id=$1",[aiExperienceAdmissionMigration.id])).rows[0];
 if(ledger?.checksum!==aiExperienceAdmissionMigration.checksum||row.digest!==aiExperienceAdmissionFunctionSha256)
  throw governanceError("启用免费次数前须完成 0149 额度兼容发布，请勿在旧数据库上直接开启",409,"AI_EXPERIENCE_ADMISSION_MIGRATION_REQUIRED");
}
