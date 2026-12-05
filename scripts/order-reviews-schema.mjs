import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import { installOrderReviewsSchema } from "../server/storage/postgres/order-reviews-schema.ts";

const connectionString = process.env.DATABASE_URL?.trim();
if (!connectionString) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const roleArgIndex = process.argv.indexOf("--grant-role");
const grantRole = (roleArgIndex >= 0 ? process.argv[roleArgIndex + 1] : process.env.APP_DB_ROLE)?.trim() || undefined;

const database = createPostgresDatabase({ connectionString });
try {
  await installOrderReviewsSchema(database, { grantRole });
  console.log(JSON.stringify({ ok: true, table: "public.order_item_reviews", grantRole: grantRole ?? null }));
} finally {
  await database.close();
}
