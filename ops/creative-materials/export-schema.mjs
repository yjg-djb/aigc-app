/** Export only committed additive SQL; no database connection. */
import {writeFileSync} from 'node:fs';
import {creativeMaterialSql,creativeMaterialChecksum} from '../../server/storage/postgres/creative-material-migration.ts';
// This historical, instance-bound installer and its signed manifest target receipt v1.
import {contentMutationReceiptV1Sql,contentMutationReceiptV1Checksum} from '../../server/storage/postgres/content-mutation-receipt-schema.ts';
import {designerGenerationChecksum} from '../../server/storage/postgres/designer-generation-schema.ts';
if(process.argv.length!==3)throw Error('MATERIALS_SCHEMA_EXPORT_ARGUMENTS');
const sql=`BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=public,pg_catalog;
SELECT pg_advisory_xact_lock(1908202633) \\gset
SELECT pg_advisory_xact_lock(1908202632) \\gset
SELECT pg_advisory_xact_lock(1908202610) \\gset
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
 OR (SELECT system_identifier::text FROM pg_control_system())<>'7683155203019587622'
 OR (SELECT oid::text FROM pg_database WHERE datname=current_database())<>'16384'
 OR (SELECT max(id) FROM app_schema_migrations)<>'0138_designer_order_intents'
 OR (SELECT count(*) FROM designer_generation.schema_version)<>1
 OR (SELECT count(*) FROM designer_generation.schema_version WHERE version=1 AND checksum='${designerGenerationChecksum}')<>1
 OR to_regnamespace('content_mutation_receipts') IS NOT NULL OR to_regnamespace('creative_material_internal') IS NOT NULL
 OR EXISTS(SELECT 1 FROM designer_generation.intents WHERE state='pending')
 THEN RAISE EXCEPTION 'MATERIALS_SCHEMA_BASELINE_REQUIRED'; END IF;
END$$;
LOCK TABLE public.profiles,public.creation_projects,public.content_creation_events,public.content_publication_events IN SHARE ROW EXCLUSIVE MODE;
${contentMutationReceiptV1Sql}
INSERT INTO content_mutation_receipts.schema_version VALUES(1,'${contentMutationReceiptV1Checksum}');
${creativeMaterialSql}
CREATE SCHEMA creative_material_internal;
CREATE TABLE creative_material_internal.schema_version(version integer primary key check(version=1),checksum text not null,guard_sha256 text not null);
INSERT INTO creative_material_internal.schema_version VALUES(1,'${creativeMaterialChecksum}',encode(sha256(convert_to(pg_get_functiondef('guard_agent_routed_submission()'::regprocedure),'UTF8')),'hex'));
COMMIT;
SELECT 'publication-materials-installed';
`;
writeFileSync(process.argv[2],sql,{flag:'wx'});
console.log(JSON.stringify({materials:creativeMaterialChecksum,receipts:contentMutationReceiptV1Checksum,databaseWrites:0}));
