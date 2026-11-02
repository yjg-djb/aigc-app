import {installAccountCaseErasure} from "../../server/storage/postgres/account-case-erasure.ts";
import {installAccountOperationalRetention} from "../../server/storage/postgres/account-operational-retention.ts";
import {installAccountErasureRestore} from "../../server/storage/postgres/account-erasure-restore.ts";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import type {Database} from "../../server/core/database.ts";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {designerOrderIntentsMigrations} from "../../server/candidates/designer-order-intents-migrations.ts";
import {installDesignerGenerationSchema} from "../../server/storage/postgres/designer-generation-schema.ts";
import {installDesignerWorkspaceSchema} from "../../server/storage/postgres/designer-workspace-schema.ts";
import {installDesignerCart} from "../../server/storage/postgres/designer-cart-schema.ts";
import {installDesignerOrderInvalidationSchema} from "../../server/storage/postgres/designer-order-invalidation-schema.ts";
import {installContentRecommendationSchema} from "../../server/storage/postgres/content-recommendation-schema.ts";
import {installViewingHistorySchema} from "../../server/storage/postgres/viewing-history-schema.ts";
import {installSavedWorkRetentionSchema} from "../../server/storage/postgres/saved-work-retention-schema.ts";
import {installSavedWorkPurchaseSchema} from "../../server/storage/postgres/saved-work-purchase-schema.ts";
import {installCreativeMaterialSchema} from "../../server/storage/postgres/creative-material-migration.ts";
import {installMaterialProvenanceSchema} from "../../server/storage/postgres/creative-material-provenance.ts";
import {installOutputReviewSchema} from "../../server/storage/postgres/agent-output-review-schema.ts";
import {installContentMutationReceiptSchema} from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import {installAiOperationsSchema} from "../../server/storage/postgres/ai-operations-schema.ts";
import {installManagedCompanyAssets} from "../../server/storage/postgres/managed-company-assets-candidate.ts";
import {accountErasureSql} from "../../server/storage/postgres/account-erasure-repository.ts";
import {installAccountArtifactErasureSchema} from "../../server/storage/postgres/account-artifact-erasure-schema.ts";
import {installAccountPhotoErasureSchema} from "../../server/storage/postgres/account-photo-erasure-schema.ts";
import {installAccountPersonalDataErasure} from "../../server/storage/postgres/account-personal-data-erasure.ts";
import {installAccountPurchaseErasure} from "../../server/storage/postgres/account-purchase-erasure-schema.ts";
import {installAccountHistoryErasure} from "../../server/storage/postgres/account-history-erasure.ts";
import {installAccountContentErasure} from "../../server/storage/postgres/account-content-erasure.ts";
import {installAccountDatabaseErasure} from "../../server/storage/postgres/account-database-erasure.ts";
import {installAccountAuxiliaryErasure} from "../../server/storage/postgres/account-auxiliary-erasure.ts";
import {installAccountSecurityErasure} from "../../server/storage/postgres/account-security-erasure.ts";
import {installAccountErasureCoordinator} from "../../server/storage/postgres/account-erasure-coordinator.ts";
import {installAccountErasureObjectPlan} from "../../server/storage/postgres/account-erasure-object-plan.ts";
/** Fresh isolated local DB only. The one metadata ledger below is explicitly modelled from
 * the observation, not represented as verified production migration/DDL. No source rows. */
export async function installAccountErasureRuntimeFixture(db:Database){
 for(const file of ['0001_phase5_knowledge.sql','0002_creative_profiles.sql','0003_durable_creative_tasks.sql','0005_model_invocation_allowances.sql'])await db.query((await readFile('ido-ai-engine/backend/migrations/'+file,'utf8')).replaceAll('\r\n','\n'));
 await applyPostgresMigrations(db,designerOrderIntentsMigrations);
 for(const install of [installDesignerGenerationSchema,installDesignerWorkspaceSchema,installDesignerCart,installDesignerOrderInvalidationSchema,installContentRecommendationSchema,installViewingHistorySchema,installManagedCompanyAssets,installSavedWorkRetentionSchema,installSavedWorkPurchaseSchema,installCreativeMaterialSchema,installMaterialProvenanceSchema,installOutputReviewSchema,installContentMutationReceiptSchema,installAiOperationsSchema])await install(db);
 for(const file of ['ops/mobile-candidate/mobile-phone-auth.sql','ops/mobile-candidate/mobile-native-login-quota.sql','ido-ai-engine/backend/migrations/0006_model_allowance_provisions.sql'])await db.query(await readFile(file,'utf8'));
 await db.query('create table public.agent_schema_migrations(id text primary key,checksum text not null,applied_at timestamptz not null default now())');
 const legacyAuditLogin='legacy_audit_'+randomUUID().replaceAll('-','');
 await db.query(`create role ${legacyAuditLogin} login noinherit password 'synthetic-legacy-audit-only';grant usage on schema public,ai_operations to ${legacyAuditLogin};grant select,insert on public.ai_agent_safety_reviews,public.ai_agent_safety_budgets to ${legacyAuditLogin};grant insert on ai_operations.calls to ${legacyAuditLogin}`);
 await db.query(accountErasureSql);await db.query("do $$begin if not exists(select 1 from pg_roles where rolname='ido_account_erasure_worker') then create role ido_account_erasure_worker nologin;end if;end $$");
 for(const install of [installAccountArtifactErasureSchema,installAccountPersonalDataErasure,installAccountPurchaseErasure,installAccountHistoryErasure,installAccountContentErasure,installAccountDatabaseErasure,installAccountAuxiliaryErasure,installAccountPhotoErasureSchema,installAccountSecurityErasure,installAccountCaseErasure,installAccountOperationalRetention,installAccountErasureRestore,installAccountErasureCoordinator,installAccountErasureObjectPlan])await install(db);
 return {legacyAuditLogin};
}
