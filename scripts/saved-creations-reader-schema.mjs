import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import { installSavedCreationsReaderSchema } from "../server/storage/postgres/saved-creations-reader-schema.ts";

const connectionString = process.env.DATABASE_URL?.trim();
if (!connectionString) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const roleArgIndex = process.argv.indexOf("--grant-role");
const grantRole = (roleArgIndex >= 0 ? process.argv[roleArgIndex + 1] : process.env.APP_DB_ROLE)?.trim() || undefined;

const database = createPostgresDatabase({ connectionString });
try {
  await installSavedCreationsReaderSchema(database, { grantRole });
  console.log(JSON.stringify({ ok: true, function: "public.read_viewer_saved_public_creations", grantRole: grantRole ?? null }));
} finally {
  await database.close();
}
