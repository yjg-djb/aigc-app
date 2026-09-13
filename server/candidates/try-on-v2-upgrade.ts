import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../core/database.ts";
import { applyPostgresMigrations } from "../storage/postgres/migrations.ts";
import { heldAppRuntimeMigrations, tryOnV2AppRuntimeMigrations } from "./agent-app-migrations.ts";

export const tryOnV2UpgradePlanSha256 = createHash("sha256").update(JSON.stringify(tryOnV2AppRuntimeMigrations.map(({ id, checksum }) => ({ id, checksum })))).digest("hex");
export async function inspectTryOnV2Upgrade(tx: QueryExecutor) {
  const rows = (await tx.query<{ id: string; checksum: string }>("select id,checksum from app_schema_migrations order by id")).rows;
  const matches = (expected: typeof heldAppRuntimeMigrations) => rows.length === expected.length && expected.every((m, i) => m.id === rows[i]?.id && m.checksum === rows[i]?.checksum);
  if (matches(tryOnV2AppRuntimeMigrations)) return "current";
  if (matches(heldAppRuntimeMigrations)) return "pending";
  throw Error("AI_TRY_ON_V2_SCHEMA_DRIFT");
}
/** Explicit migration owner only. Hosts verify; they never auto-upgrade. */
export async function applyTryOnV2Upgrade(database: Database) {
  await inspectTryOnV2Upgrade(database);
  await applyPostgresMigrations(database, tryOnV2AppRuntimeMigrations);
  if (await inspectTryOnV2Upgrade(database) !== "current") throw Error("AI_TRY_ON_V2_SCHEMA_INCOMPLETE");
}
