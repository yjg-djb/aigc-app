/** Explicit maintenance API. This is never invoked by image verification/startup.
 * A deployment controller must hold the shared maintenance lease, prove a
 * recoverable backup and stop writers before calling installPublicationMaterials.
 */
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { installCreativeMaterialSchema, verifyCreativeMaterialSchema, creativeMaterialChecksum } from "../../server/storage/postgres/creative-material-migration.ts";
import { installContentMutationReceiptSchema, verifyContentMutationReceiptSchema, contentMutationReceiptChecksum } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";

export const publicationMaterialChecksums = Object.freeze({ materials: creativeMaterialChecksum, receipts: contentMutationReceiptChecksum });
export async function verifyPublicationMaterials(tx: QueryExecutor) {
  await verifyContentMutationReceiptSchema(tx);
  await verifyCreativeMaterialSchema(tx);
}
/** Both additive overlays commit together; a second installer failure rolls
 * back the first. Existing records and the historical ledger are not rewritten.
 */
export async function installPublicationMaterials(db: Database, expectedDatabase: string) {
  if (!/^[a-zA-Z0-9_]{1,63}$/u.test(expectedDatabase)) throw Error("MATERIALS_DATABASE_REQUIRED");
  await db.run(async tx => {
    await tx.query("set local lock_timeout='5s'; set local statement_timeout='30s'; set local search_path=public,pg_catalog");
    if ((await tx.query<{name: string}>("select current_database() name")).rows[0]?.name !== expectedDatabase)
      throw Error("MATERIALS_DATABASE_MISMATCH");
    await tx.query("select pg_advisory_xact_lock($1)", [1908202633]);
    const scoped: Database = { query: tx.query.bind(tx), run: operation => operation(tx),
      health: () => db.health(), close: async () => { throw Error("MATERIALS_TRANSACTION_OWNED_BY_CALLER"); } };
    await installContentMutationReceiptSchema(scoped);
    await installCreativeMaterialSchema(scoped);
    await verifyPublicationMaterials(tx);
  });
}
