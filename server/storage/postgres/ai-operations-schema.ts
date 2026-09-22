import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Database, QueryExecutor } from "../../core/database.ts";

export const aiOperationsSql = readFileSync(new URL("./ai-operations.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n");
export const aiOperationsChecksum = createHash("sha256").update(aiOperationsSql).digest("hex");

/** Installation belongs to the migration operator, never HTTP startup. */
export async function installAiOperationsSchema(database: Database): Promise<void> {
  await database.run(async tx => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('ido-ai-operations-schema',0))");
    const exists = (await tx.query("select to_regnamespace('ai_operations') is not null present")).rows[0]?.present;
    if (exists) { await verifyAiOperationsSchema(tx); return; }
    await tx.query(aiOperationsSql);
    await tx.query("insert into ai_operations.schema_version(version,checksum) values(1,$1)", [aiOperationsChecksum]);
  });
}
export async function verifyAiOperationsSchema(database: QueryExecutor): Promise<void> {
  const rows = (await database.query<{ version: number; checksum: string }>("select version,checksum from ai_operations.schema_version")).rows;
  if (rows.length !== 1 || rows[0]?.version !== 1 || rows[0]?.checksum !== aiOperationsChecksum) throw Error("AI_OPERATIONS_SCHEMA_REQUIRED");
}
