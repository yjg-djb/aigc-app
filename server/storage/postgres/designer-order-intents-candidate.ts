import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";
const sql=readFileSync(new URL("./designer-order-intents.sql",import.meta.url),"utf8").replaceAll("\r\n","\n");
export const designerOrderIntentsCandidateMigration:PostgresMigration=Object.freeze({id:"0138_designer_order_intents",checksum:createHash("sha256").update(sql).digest("hex"),async up(tx:QueryExecutor){await tx.query(sql);}});
