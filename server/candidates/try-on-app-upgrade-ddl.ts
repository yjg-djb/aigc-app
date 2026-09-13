/** Public catalog fingerprints captured from the exact 0117/0119 plans on PostgreSQL 16.15. */
export const tryOnUpgradeDdl = Object.freeze({
  format: "ido-try-on-upgrade-ddl-authority-v1",
  postgresVersion: "160015",
  baselineSha256: "88206b3bf3b261edb9f4bd23068d48b5030527275afb1eb2bfc3912bee7c9604",
  targetSha256: "80576825720a8c6e4ee4c147575c157912912e394f0932f0d1aa42946e20b22e",
  baselinePublicationSha256: "670cfb48d9a722bd58629d4f9e4477d23754d9b2da30da307ed730a4338a20ca",
  targetPublicationSha256: "4f0f1b85b545123b69d9904817b0d929e16840cceef2a26a15cd8181abdb1001",
  purposeConstraint: "CHECK ((purpose = ANY (ARRAY['asset'::text, 'probe'::text, 'company_asset'::text])))",
  submissionConstraintName: "ai_display_agent_submissions_check1",
  submissionConstraint: "CHECK ((((jsonb_typeof((request_body)::jsonb) = 'object'::text) AND (((request_body)::jsonb ->> 'user_id'::text) = (user_id)::text) AND (((request_body)::jsonb ->> 'project_id'::text) = (project_id)::text) AND (((intent_json)::jsonb ->> 'projectId'::text) = (project_id)::text) AND ((((intent_json)::jsonb -> 'selection'::text) ->> 'confirmationId'::text) = (confirmation_id)::text)) IS TRUE))",
});
