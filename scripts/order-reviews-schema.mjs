import {schemaInstallOptions,verifySchemaInstallTarget} from "./schema-install-target.mjs";
import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import { installOrderReviewsSchema } from "../server/storage/postgres/order-reviews-schema.ts";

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
  await installOrderReviewsSchema(database, { grantRole });
  console.log(JSON.stringify({ ok: true, table: "public.order_item_reviews", grantRole: grantRole ?? null }));
} finally {
  await database.close();
}
