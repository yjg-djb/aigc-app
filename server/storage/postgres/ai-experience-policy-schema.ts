import { URL as FileURL } from "node:url";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { governanceError } from "../../context/platform-governance.ts";
let cachedSql: string | undefined;
function schemaSql(): string { return cachedSql ??= readFileSync(new FileURL("./ai-experience-policy.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n"); }
export function experiencePolicyChecksum(): string { return createHash("sha256").update(schemaSql()).digest("hex"); }
export async function verifyExperiencePolicySchema(db: QueryExecutor) {
  const exists = (await db.query("select to_regclass('ai_experience_policy.schema_version') is not null present")).rows[0]?.present;
  if (!exists) throw governanceError("创作与展示规则配置尚未部署", 503, "EXPERIENCE_POLICY_SCHEMA_REQUIRED");
  const rows = (await db.query("select version,checksum from ai_experience_policy.schema_version")).rows;
  if (rows.length !== 1 || rows[0]?.version !== 1 || rows[0]?.checksum !== experiencePolicyChecksum()) throw governanceError("规则配置版本需要核对", 503, "EXPERIENCE_POLICY_SCHEMA_MISMATCH");
}
/** Explicit operator migration; never mutate schema on HTTP startup. */
export async function installExperiencePolicySchema(db: Database) {
  await db.run(async tx => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('ai-experience-policy-schema',0))");
    if ((await tx.query("select to_regnamespace('ai_experience_policy') is not null present")).rows[0]?.present) return verifyExperiencePolicySchema(tx);
    await tx.query(schemaSql());
    await tx.query("insert into ai_experience_policy.schema_version values(1,$1)", [experiencePolicyChecksum()]);
  });
}
