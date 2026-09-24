/** Export the reviewed additive DDL; no connection or schema installation. */
import { writeFileSync } from 'node:fs';
import { designerGenerationSql, designerGenerationChecksum } from '../../server/storage/postgres/designer-generation-schema.ts';
import { designerSessionCandidateMigration } from '../../server/storage/postgres/designer-session-candidate.ts';
const expected = 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd';
if (designerGenerationChecksum !== expected || process.argv.length !== 3) throw Error('SCHEMA_EXPORT_REFUSED');
const sql = `BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=public,pg_catalog;
SELECT pg_advisory_xact_lock(1908202608) \\gset
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
 OR to_regnamespace('designer_generation') IS NOT NULL
 OR (SELECT count(*) FROM app_schema_migrations WHERE id='${designerSessionCandidateMigration.id}'
 AND checksum='${designerSessionCandidateMigration.checksum}')<>1
 THEN RAISE EXCEPTION 'DESIGNER_GENERATION_SCHEMA_BASELINE_REQUIRED'; END IF;
END$$;
${designerGenerationSql}
INSERT INTO designer_generation.schema_version(version,checksum) VALUES(1,'${expected}');
COMMIT;
SELECT 'designer-generation-installed';
`;
writeFileSync(process.argv[2], sql, { flag: 'wx' });
console.log(JSON.stringify({ schemaChecksum: expected, databaseWrites: 0 }));
