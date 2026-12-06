/** Explicit operator task. Installs or upgrades content_mutation_receipts to v2 without implicit .env loading, service switch, or mobile build. */
import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import {
  installContentMutationReceiptSchema,
  verifyContentMutationReceiptSchema,
} from "../server/storage/postgres/content-mutation-receipt-schema.ts";

const PG_ROLE = /^[a-z_][a-z0-9_]{0,62}$/u;
const [mode, flag, expected, ...extra] = process.argv.slice(2);
const validGrant = extra.length === 0
  || (mode === "install" && extra.length === 2 && extra[0] === "--grant-role" && PG_ROLE.test(extra[1] ?? ""));

if (
  !["verify", "install"].includes(mode ?? "")
  || flag !== "--database"
  || !expected
  || !/^[a-zA-Z0-9_]{1,63}$/u.test(expected)
  || !validGrant
  || !process.env.DATABASE_URL
) {
  console.error(
    "Usage: node scripts/content-mutation-receipt-schema.mjs verify|install --database EXACT_DATABASE_NAME [--grant-role APP_ROLE (install only)] (DATABASE_URL supplied by trusted runtime)",
  );
  process.exitCode = 2;
} else {
  const grantRole = extra[1];
  const db = createPostgresDatabase({
    connectionString: process.env.DATABASE_URL,
    applicationName: "content-mutation-receipt-schema",
    maxConnections: 1,
  });
  try {
    const actual = (await db.query("select current_database() name")).rows[0]?.name;
    if (actual !== expected) {
      throw Object.assign(new Error("Database mismatch"), { code: "CONTENT_MUTATION_RECEIPT_DATABASE_MISMATCH" });
    }
    if (mode === "install") {
      if (grantRole) {
        if (grantRole.toLowerCase() === "public") {
          throw Object.assign(new Error("PUBLIC role forbidden"), { code: "CONTENT_MUTATION_RECEIPT_ROLE_INVALID" });
        }
        const roleRow = (await db.query(
          "select rolsuper, rolbypassrls from pg_roles where rolname = $1",
          [grantRole],
        )).rows[0];
        if (!roleRow || roleRow.rolsuper || roleRow.rolbypassrls) {
          throw Object.assign(new Error("Privileged or missing role forbidden"), { code: "CONTENT_MUTATION_RECEIPT_ROLE_INVALID" });
        }
      }
      await installContentMutationReceiptSchema(db);
      if (grantRole) {
        const quoted = `"${grantRole}"`;
        await db.run(async tx => {
          await tx.query(`grant usage on schema content_mutation_receipts to ${quoted}`);
          await tx.query(`grant select on content_mutation_receipts.schema_version to ${quoted}`);
          await tx.query(`grant select, insert on content_mutation_receipts.receipts to ${quoted}`);
        });
      }
    }
    const version = await db.run(async tx => {
      await verifyContentMutationReceiptSchema(tx);
      const row = (await tx.query("select version from content_mutation_receipts.schema_version")).rows[0];
      return Number(row?.version ?? 0);
    });
    console.log(JSON.stringify({
      status: "content-mutation-receipt-schema-verified",
      mode,
      version,
      grantRole: grantRole ?? null,
      serviceChanged: false,
      mobileBuilds: 0,
    }));
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    console.error(JSON.stringify({
      status: "not-confirmed",
      code: typeof code === "string" && /^(CONTENT_MUTATION_RECEIPT_[A-Z_]+|[A-Z0-9]{5})$/u.test(code)
        ? code
        : "CONTENT_MUTATION_RECEIPT_SCHEMA_CHECK_FAILED",
    }));
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
