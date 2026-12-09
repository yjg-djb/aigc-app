/** Operator-only, explicit additive overlay for buyer_cancelled lifecycle events (preserves frozen 0093/0149 ledgers). */
import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import {
  installOrderCancelLifecycleOverlay,
  orderCancelLifecycleOverlayChecksum,
  verifyOrderCancelLifecycleOverlay,
} from "../server/storage/postgres/order-cancel-lifecycle-schema.ts";

const [mode, flag, expected, ...extra] = process.argv.slice(2);
if (!["verify", "install"].includes(mode) || flag !== "--database" || !expected || extra.length
  || !/^[a-zA-Z0-9_]{1,63}$/.test(expected) || !process.env.DATABASE_URL) {
  console.error("Usage: node scripts/order-cancel-lifecycle-schema.mjs verify|install --database EXACT_DATABASE_NAME (DATABASE_URL supplied by the existing trusted runtime)");
  process.exitCode = 2;
} else {
  const db = createPostgresDatabase({ connectionString: process.env.DATABASE_URL, applicationName: "order-cancel-lifecycle-schema", maxConnections: 1 });
  try {
    const actual = (await db.query("select current_database() name")).rows[0]?.name;
    if (actual !== expected) throw Object.assign(Error("database mismatch"), { code: "ORDER_CANCEL_DATABASE_MISMATCH" });
    if (mode === "install") await installOrderCancelLifecycleOverlay(db);
    await verifyOrderCancelLifecycleOverlay(db);
    console.log(JSON.stringify({ status: "order-cancel-lifecycle-verified", mode, checksum: orderCancelLifecycleOverlayChecksum, serviceChanged: false }));
  } catch (cause) {
    const code = cause?.code;
    console.error(JSON.stringify({ status: "not-confirmed", code: typeof code === "string" && /^(ORDER_CANCEL_[A-Z_]+|[A-Z0-9]{5})$/.test(code) ? code : "ORDER_CANCEL_SCHEMA_CHECK_FAILED" }));
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
