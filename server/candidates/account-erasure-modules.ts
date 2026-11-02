import {installAccountErasureAdmission} from "../storage/postgres/account-erasure-admission.ts";
import {installAccountProofRetention,sealAccountProofRetention} from "../storage/postgres/account-proof-retention.ts";
import {installAccountCaseErasure} from "../storage/postgres/account-case-erasure.ts";
import {installAccountOperationalRetention} from "../storage/postgres/account-operational-retention.ts";
import {installAccountErasureRestore} from "../storage/postgres/account-erasure-restore.ts";
import type {Database} from "../core/database.ts";
import {accountErasureSql} from "../storage/postgres/account-erasure-repository.ts";
import {verifyAccountFullSchemaShape} from "../storage/postgres/account-full-erasure-shape.ts";
import {installAccountArtifactErasureSchema} from "../storage/postgres/account-artifact-erasure-schema.ts";
import {installAccountPhotoErasureSchema} from "../storage/postgres/account-photo-erasure-schema.ts";
import {installAccountPersonalDataErasure} from "../storage/postgres/account-personal-data-erasure.ts";
import {installAccountPurchaseErasure} from "../storage/postgres/account-purchase-erasure-schema.ts";
import {installAccountHistoryErasure} from "../storage/postgres/account-history-erasure.ts";
import {installAccountContentErasure} from "../storage/postgres/account-content-erasure.ts";
import {installAccountDatabaseErasure} from "../storage/postgres/account-database-erasure.ts";
import {installAccountAuxiliaryErasure} from "../storage/postgres/account-auxiliary-erasure.ts";
import {installAccountSecurityErasure} from "../storage/postgres/account-security-erasure.ts";
import {installAccountErasureCoordinator} from "../storage/postgres/account-erasure-coordinator.ts";
import {installAccountErasureObjectPlan} from "../storage/postgres/account-erasure-object-plan.ts";
/** Explicit migration operator ONLY. No consumer data, schema bypass, live-worker start,
 * login creation or automatic service admission. Caller keeps entry and writers closed and
 * owns a verified backup/rollback. Each installation rechecks the owning source catalog. */
export async function installAccountErasureWorkerModules(db:Database){
 await db.run(async tx=>{await tx.query("set local lock_timeout='3s';set local statement_timeout='30s'");await verifyAccountFullSchemaShape(tx);
  if(!(await tx.query<{present:boolean}>("select to_regnamespace('account_erasure') is not null present")).rows[0]?.present)await tx.query(accountErasureSql);
 });
 // Artifact install owns its exact role; no permissive substitute role is provisioned here.
 for(const install of [installAccountArtifactErasureSchema,installAccountPersonalDataErasure,installAccountPurchaseErasure,installAccountHistoryErasure,installAccountContentErasure,installAccountDatabaseErasure,installAccountAuxiliaryErasure,installAccountPhotoErasureSchema,installAccountSecurityErasure,installAccountCaseErasure,installAccountOperationalRetention,installAccountErasureRestore,installAccountProofRetention,installAccountErasureAdmission,installAccountErasureCoordinator,installAccountErasureObjectPlan])await install(db);
 await sealAccountProofRetention(db);
}
