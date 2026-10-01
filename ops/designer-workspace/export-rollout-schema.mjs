/** Export a fixed additive DDL transaction; no database connection. */
import { writeFileSync } from 'node:fs';
import { designerWorkspaceSql, designerWorkspaceChecksum } from '../../server/storage/postgres/designer-workspace-schema.ts';
import { designerSessionCandidateMigration } from '../../server/storage/postgres/designer-session-candidate.ts';
const expected = '1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3';
if (designerWorkspaceChecksum !== expected || process.argv.length !== 3) throw Error('SCHEMA_EXPORT_REFUSED');
const sql = `BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=public,pg_catalog;
SELECT pg_advisory_xact_lock(1908202608) \\gset
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
 OR (SELECT system_identifier::text FROM pg_control_system())<>'7683155203019587622'
 OR (SELECT oid::text FROM pg_database WHERE datname=current_database())<>'16384'
 OR (SELECT max(id) FROM app_schema_migrations)<>'0138_designer_order_intents'
 OR to_regnamespace('designer_workspace') IS NOT NULL
 OR (SELECT count(*) FROM app_schema_migrations WHERE id='${designerSessionCandidateMigration.id}'
 AND checksum='${designerSessionCandidateMigration.checksum}')<>1
 OR (SELECT count(*) FROM designer_generation.schema_version)<>1
 OR (SELECT count(*) FROM designer_generation.schema_version WHERE version=1
 AND checksum='cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd')<>1
 OR EXISTS(SELECT 1 FROM designer_generation.intents WHERE state='pending')
 THEN RAISE EXCEPTION 'DESIGNER_WORKSPACE_SCHEMA_BASELINE_REQUIRED'; END IF;
END$$;
${designerWorkspaceSql}
INSERT INTO designer_workspace.schema_version(version,checksum) VALUES(1,'${expected}');
COMMIT;
SELECT 'designer-workspace-installed';
`;
writeFileSync(process.argv[2], sql, { flag: 'wx' });
console.log(JSON.stringify({ schemaChecksum: expected, databaseWrites: 0 }));
