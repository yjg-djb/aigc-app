import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import { installOrderReviewsSchema } from "../server/storage/postgres/order-reviews-schema.ts";

const connectionString = process.env.DATABASE_URL?.trim();
if (!connectionString) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const database = createPostgresDatabase({ connectionString });
try {
  await installOrderReviewsSchema(database);
  console.log("order_item_reviews schema installed");
} finally {
  await database.close();
}
