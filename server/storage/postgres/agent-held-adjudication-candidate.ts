import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";

const sql = readFileSync(new URL("./agent-held-adjudication.sql", import.meta.url), "utf8").replaceAll("\r\n", "\n");
/** Explicit candidate only; not in a deployed or mobile runtime manifest. */
export const agentHeldAdjudicationCandidate: PostgresMigration = Object.freeze({
  id: "0120_agent_held_adjudication_candidate",
  checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
