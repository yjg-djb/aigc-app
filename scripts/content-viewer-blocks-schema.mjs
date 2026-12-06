import {schemaInstallOptions,verifySchemaInstallTarget} from "./schema-install-target.mjs";
import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import { installContentViewerBlocksSchema, verifyContentViewerBlocksSchema } from "../server/storage/postgres/content-viewer-blocks-schema.ts";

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
  await installContentViewerBlocksSchema(database, { grantRole });
  await verifyContentViewerBlocksSchema(database);
  console.log(JSON.stringify({ ok: true, tables: ["public.content_blocked_authors", "public.content_hidden_creations"], grantRole: grantRole ?? null }));
} finally {
  await database.close();
}
