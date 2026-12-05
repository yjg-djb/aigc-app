import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import { installContentViewerBlocksSchema, verifyContentViewerBlocksSchema } from "../server/storage/postgres/content-viewer-blocks-schema.ts";

const connectionString = process.env.DATABASE_URL?.trim();
if (!connectionString) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const roleArgIndex = process.argv.indexOf("--grant-role");
const grantRole = (roleArgIndex >= 0 ? process.argv[roleArgIndex + 1] : process.env.APP_DB_ROLE)?.trim() || undefined;

const database = createPostgresDatabase({ connectionString });
try {
  await installContentViewerBlocksSchema(database, { grantRole });
  await verifyContentViewerBlocksSchema(database);
  console.log(JSON.stringify({ ok: true, tables: ["public.content_blocked_authors", "public.content_hidden_creations"], grantRole: grantRole ?? null }));
} finally {
  await database.close();
}
