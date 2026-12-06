/** Operator-only operations for the fixed account-deletion runtime and old release rollback. */
import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import { installDeletionRuntime, uninstallDeletionRuntime } from "../server/storage/postgres/account-deletion-runtime-schema.ts";
import { restoreLegacyReceiptGuard } from "../server/storage/postgres/content-mutation-receipt-schema.ts";

const [mode, dbFlag, name, ...args] = process.argv.slice(2);
const [webFlag, web, workerFlag, worker, identityFlag, identity] = args;
const legacy = mode === "restore-v1" && args.length === 1 && args[0] === "--quiesced";
const runtime = ["install", "rollback"].includes(mode) && args.length === 6
  && webFlag === "--web-role" && workerFlag === "--worker-role" && identityFlag === "--identity-role";
if ((!legacy && !runtime) || dbFlag !== "--database" || !/^[a-zA-Z0-9_]{1,63}$/.test(name ?? "") || !process.env.DATABASE_URL) {
  console.error("Usage: account-deletion-runtime-schema.mjs install|rollback --database EXACT_NAME --web-role WEB --worker-role WORKER --identity-role IDENTITY\n       account-deletion-runtime-schema.mjs restore-v1 --database EXACT_NAME --quiesced");
  process.exitCode = 2;
} else {
  const db = createPostgresDatabase({connectionString:process.env.DATABASE_URL, applicationName:"deletion-runtime-maintenance", maxConnections:1});
  try {
    if (legacy) await restoreLegacyReceiptGuard(db, name);
    else if (mode === "install") await installDeletionRuntime(db, name, web, worker, identity);
    else await uninstallDeletionRuntime(db, name, web, worker, identity);
    console.log(JSON.stringify({operation:mode, database:name, ordinaryReceiptsVersion:legacy ? 1 : mode === "install" ? 3 : 2}));
  } catch (error) {
    const msg = error instanceof Error ? error.message : "";
    const code = /^(?:ACCOUNT_DELETION|CONTENT_MUTATION_RECEIPT)_[A-Z_]+$/.test(msg) ? msg : "ACCOUNT_DELETION_RUNTIME_MAINTENANCE_FAILED";
    console.error(JSON.stringify({status:"failed", code}));
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
