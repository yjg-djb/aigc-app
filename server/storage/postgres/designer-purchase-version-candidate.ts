import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";

const sql = readFileSync(new URL("./designer-purchase-version.sql", import.meta.url), "utf8").replaceAll("\r\n", "\n");
/** Candidate only: never renumber historical 0124 branches or auto-install at startup. */
export const designerPurchaseVersionCandidateMigration: PostgresMigration = Object.freeze({
  id: "0135_designer_purchase_versions",
  checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
