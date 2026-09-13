import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("./display-try-on-v2.sql", import.meta.url), "utf8").replaceAll("\r\n", "\n");
export const displayTryOnV2Candidate: PostgresMigration = Object.freeze({
  id: "0121_display_try_on_v2_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
