import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

// Candidate only: the live runtime manifest is not changed until the entire flow is ready.
const sql = readFileSync(new URL("./wearable-slots.sql", import.meta.url), "utf8");
export const wearableSlotsCandidate: PostgresMigration = Object.freeze({
  id: "0140_wearable_slots_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
