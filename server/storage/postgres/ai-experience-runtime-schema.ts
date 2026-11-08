import { URL as FileURL } from "node:url";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { verifyExperiencePolicySchema } from "./ai-experience-policy-schema.ts";
let cachedSql: string | undefined;
function schemaSql(): string { return cachedSql ??= readFileSync(new FileURL("./ai-experience-runtime.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n"); }
export function experienceRuntimeChecksum(): string { return createHash("sha256").update(schemaSql()).digest("hex"); }
export async function experienceRuntimeInstalled(tx: QueryExecutor): Promise<boolean> {
  const found = (await tx.query("select to_regnamespace('ai_experience_runtime') is not null present")).rows[0]?.present;
  if (!found) return false;
  const row = (await tx.query("select version,checksum from ai_experience_runtime.schema_version")).rows;
  if (row.length !== 1 || row[0]?.version !== 1 || row[0]?.checksum !== experienceRuntimeChecksum()) throw Error("EXPERIENCE_RUNTIME_SCHEMA_MISMATCH");
  return true;
}
export async function installExperienceRuntime(db: Database) {
  await verifyExperiencePolicySchema(db);
  await db.run(async tx => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('ai-experience-runtime-schema',0))");
    if (await experienceRuntimeInstalled(tx)) return;
    await tx.query(schemaSql());
    await tx.query("insert into ai_experience_runtime.schema_version values(1,$1)", [experienceRuntimeChecksum()]);
  });
}
