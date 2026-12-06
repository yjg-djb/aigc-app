import {schemaInstallOptions,verifySchemaInstallTarget} from "./schema-install-target.mjs";
import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import { installSavedCreationsReaderSchema } from "../server/storage/postgres/saved-creations-reader-schema.ts";

const connectionString = process.env.DATABASE_URL?.trim();
if (!connectionString) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const options=schemaInstallOptions();
const {grantRole}=options;
const database=createPostgresDatabase({connectionString,maxConnections:1});
try {
  await verifySchemaInstallTarget(database,options);
  await installSavedCreationsReaderSchema(database, { grantRole });
  console.log(JSON.stringify({ ok: true, function: "public.read_viewer_saved_public_creations", grantRole: grantRole ?? null }));
} finally {
  await database.close();
}
