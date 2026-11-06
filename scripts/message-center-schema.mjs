/** Explicit operator command. Never loads a local env file or switches the running service. */
import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import { MESSAGE_CENTER_SCHEMA, assertMessageCenterSchema, installMessageCenterSchema } from "../server/storage/postgres/message-center-schema.ts";
const [mode, flag, expected, ...extra] = process.argv.slice(2);
if (!["verify", "install"].includes(mode) || flag !== "--database" || !/^[a-zA-Z0-9_]{1,63}$/u.test(expected ?? "") || extra.length || !process.env.DATABASE_URL) {
  console.error("Usage: node scripts/message-center-schema.mjs verify|install --database EXACT_DATABASE_NAME (DATABASE_URL from the trusted runtime)");
  process.exitCode = 2;
} else {
  const db = createPostgresDatabase({ connectionString: process.env.DATABASE_URL, applicationName: "message-center-schema", maxConnections: 1 });
  try {
    const actual = (await db.query("select current_database() name")).rows[0]?.name;
    if (actual !== expected) throw Object.assign(Error("database mismatch"), { code: "MESSAGE_DATABASE_MISMATCH" });
    const result = mode === "install" ? await installMessageCenterSchema(db) : { installed: false };
    await assertMessageCenterSchema(db);
    console.log(JSON.stringify({ status: "message-center-schema-verified", database: expected, installed: result.installed, checksum: MESSAGE_CENTER_SCHEMA, serviceChanged: false }));
  } catch (error) {
    const code = error?.code;
    console.error(JSON.stringify({ status: "not-confirmed", code: typeof code === "string" && /^(MESSAGE_[A-Z_]+|[A-Z0-9]{5})$/u.test(code) ? code : "MESSAGE_SCHEMA_CHECK_FAILED" }));
    process.exitCode = 1;
  } finally { await db.close(); }
}
