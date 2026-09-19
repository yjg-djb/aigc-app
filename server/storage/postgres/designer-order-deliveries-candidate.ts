import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";
const sql = readFileSync(new URL("./designer-order-deliveries.sql", import.meta.url), "utf8").replaceAll("\r\n", "\n");
export const designerOrderDeliveriesCandidateMigration: PostgresMigration = Object.freeze({
  id: "0137_designer_order_deliveries", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
