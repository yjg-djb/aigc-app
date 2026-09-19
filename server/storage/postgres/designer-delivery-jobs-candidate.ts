import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";
const sql = readFileSync(new URL("./designer-delivery-jobs.sql", import.meta.url), "utf8").replaceAll("\r\n", "\n");
export const designerDeliveryJobsCandidateMigration: PostgresMigration = Object.freeze({
  id: "0136_designer_delivery_jobs", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
