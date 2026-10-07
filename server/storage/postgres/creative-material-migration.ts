import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { verifyDesignerGenerationSchema } from "./designer-generation-schema.ts";

const sql = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8").replaceAll("\r\n", "\n").replace(/^begin;\s*|^commit;\s*/gmu, "");
export const creativeMaterialSql = sql("./creative-material-schema.sql") + sql("./creative-material-reference-schema.sql");
export const creativeMaterialChecksum = createHash("sha256").update(creativeMaterialSql).digest("hex");

export async function verifyCreativeMaterialSchema(db: QueryExecutor) {
  const rows = (await db.query<{checksum: string; guard_matches: boolean}>(`select checksum,
    guard_sha256=encode(sha256(convert_to(pg_get_functiondef('guard_agent_routed_submission()'::regprocedure),'UTF8')),'hex') guard_matches
    from creative_material_internal.schema_version where version=1`)).rows;
  if (rows.length !== 1 || rows[0]?.checksum !== creativeMaterialChecksum || rows[0]?.guard_matches !== true)
    throw Object.assign(Error("发布与创作素材服务尚未启用"), {code: "MATERIAL_SCHEMA_REQUIRED", statusCode: 503});
}

/** Explicit operator migration only. Runtime startup verifies; it never installs. */
export async function installCreativeMaterialSchema(db: Database) {
  await db.run(async tx => {
    await tx.query("set local lock_timeout='5s'; set local statement_timeout='30s'; set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1908202610]);
    await verifyDesignerGenerationSchema(tx);
    const found = (await tx.query("select to_regnamespace('creative_material_internal') is not null present")).rows[0]?.present;
    if (found === true) { await verifyCreativeMaterialSchema(tx); return; }
    if (found !== false) throw Error("MATERIAL_SCHEMA_REQUIRED");
    await tx.query(creativeMaterialSql);
    await tx.query(`create schema creative_material_internal;
      create table creative_material_internal.schema_version(version integer primary key check(version=1),checksum text not null,guard_sha256 text not null)`);
    await tx.query(`insert into creative_material_internal.schema_version values(1,$1,
      encode(sha256(convert_to(pg_get_functiondef('guard_agent_routed_submission()'::regprocedure),'UTF8')),'hex'))`, [creativeMaterialChecksum]);
    await verifyCreativeMaterialSchema(tx);
  });
}
