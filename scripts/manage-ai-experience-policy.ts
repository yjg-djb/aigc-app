import { installExperienceRuntime, experienceRuntimeInstalled, experienceRuntimeChecksum } from "../server/storage/postgres/ai-experience-runtime-schema.ts";
import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import { experiencePolicyChecksum, installExperiencePolicySchema, verifyExperiencePolicySchema } from "../server/storage/postgres/ai-experience-policy-schema.ts";
const args = process.argv.slice(2);
const mode = args[0], expected = args[1];
if (!["check", "install", "install-runtime"].includes(mode ?? "") || !expected || args.length !== 2) throw Error("Usage: node scripts/manage-ai-experience-policy.ts check|install|install-runtime EXPECTED_DATABASE_NAME");
if (!process.env.DATABASE_URL) throw Error("DATABASE_URL_REQUIRED");
const db = createPostgresDatabase({ connectionString: process.env.DATABASE_URL });
try {
  const identity = (await db.query("select current_database() name,to_regclass('public.profiles') is not null profiles,to_regclass('public.platform_admin_audit_events') is not null audit")).rows[0];
  if (identity?.name !== expected || !identity.profiles || !identity.audit) throw Error("EXPECTED_DATABASE_AND_GOVERNANCE_BASELINE_REQUIRED");
  if (mode === "install") await installExperiencePolicySchema(db);
  if (mode === "install-runtime") { await installExperiencePolicySchema(db); await installExperienceRuntime(db); }
  await verifyExperiencePolicySchema(db);
  process.stdout.write(JSON.stringify({ status: "experience-policy-schema-verified", database: expected, checksum: experiencePolicyChecksum(), application: await experienceRuntimeInstalled(db) ? "generation_runtime" : "configuration_only", runtimeChecksum: experienceRuntimeChecksum(), historicalBalancesChanged: false }) + "\n");
} finally { await db.close(); }
