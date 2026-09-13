import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";

// Add a native OSS namespace without changing any historical ledger entry or retargeting an object.
const tables = ["ai_private_publications", "ai_private_results", "ai_private_cleanup_jobs", "ai_display_cleanup_jobs"] as const;
const sql = tables.map(table => `alter table ${table} drop constraint ${table}_storage_identity_check;
alter table ${table} add constraint ${table}_storage_identity_check check(storage_identity ~ '^(s3|oss)-v1:[a-f0-9]{64}$');`).join("\n");
export const ossPrivateStorageCandidateMigration: PostgresMigration = Object.freeze({
  id: "0116_oss_private_storage_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(database: QueryExecutor) { await database.query(sql); },
});
