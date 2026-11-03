// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { contentFingerprint } from "../../server/context/content-community.ts";
import type { Database } from "../../server/core/database.ts";
import { installContentMutationReceiptSchema } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;
const author: IdentityPrincipal = { accountId: "91000000-0000-4000-8000-000000000001", subject: "related-author", issuer: "test", email: null,
  displayName: "关联作者", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] };
const store = "92000000-0000-4000-8000-000000000001", closedStore = "92000000-0000-4000-8000-000000000002", category = "93000000-0000-4000-8000-000000000001";
const product = (n: number) => `94000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const onSale = [1, 2, 3, 4, 5, 6, 7].map(product), inClosedStore = product(20);

suite.sequential("publishing with linked products", () => {
  let database: Database, repository: ReturnType<typeof createPostgresContentRepository>;
  beforeAll(async () => {
    database = createPostgresDatabase({ connectionString: databaseUrl || "", applicationName: "content-related-products", maxConnections: 4 });
    await applyPostgresMigrations(database, postgresSchemaMigrations); await installContentMutationReceiptSchema(database);
    repository = createPostgresContentRepository(database); await repository.ensurePrincipal(author);
    const closedOwner = "91000000-0000-4000-8000-000000000002";
    await database.query("insert into profiles(id,display_name) values($1::uuid,'停业店主') on conflict(id) do nothing", [closedOwner]);
    await database.query(`insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values
      ($1,$3::uuid,'关联店','related-store','creator','active','2099-01-01'),($2,$4::uuid,'停业店','related-closed','creator','disabled','2099-01-01')
      on conflict(id) do nothing`, [store, closedStore, author.accountId, closedOwner]);
    await database.query(`insert into product_categories(id,name,slug,allows_products,status) values($1,'关联品类','related',true,'active') on conflict(id) do nothing`, [category]);
    await database.query(`insert into products(id,store_id,category_id,sku,name,category,description,base_price,status)
      select id,$2::uuid,$3::uuid,'REL-'||right(id::text,4),'关联商品','关联品类','在售',99,'active' from unnest($1::uuid[]) id on conflict(id) do nothing`, [onSale, store, category]);
    await database.query(`insert into products(id,store_id,category_id,sku,name,category,description,base_price,status)
      values($1,$2,$3,'REL-CLOSED','停业店商品','关联品类','店铺停业',99,'active') on conflict(id) do nothing`, [inClosedStore, closedStore, category]);
  });
  afterAll(async () => { await database?.close(); });

  async function draft(n: number) {
    const input = { product_id: null, title: `关联作品 ${n}`, payload: { story: `关联 ${n}` } };
    return String((await repository.saveCreation(author.accountId, input, `95000000-0000-4000-8000-${String(n).padStart(12, "0")}`, contentFingerprint(input))).item.id);
  }
  const publish = (id: string, relatedProductIds: string[], n: number) => {
    const input = { expectedVersion: 0, contentKind: "product" as const, title: "穿搭", body: "上衣、裤子和项链", coverAssetRef: null, videoAssetRef: null, relatedProductIds };
    return repository.publish(author.accountId, id, input, `96000000-0000-4000-8000-${String(n).padStart(12, "0")}`, contentFingerprint({ id, input }), "allow");
  };

  it("accepts up to six products that are on sale, in the order given", async () => {
    const id = await draft(1);
    await publish(id, onSale.slice(0, 6), 1);
    expect((await repository.getPublicCreation(author.accountId, id))?.related_product_ids).toEqual(onSale.slice(0, 6));
  });
  it("refuses a seventh product and a product whose store is not open, before publishing anything", async () => {
    const id = await draft(2);
    await expect(publish(id, onSale, 2)).rejects.toMatchObject({ statusCode: 422, code: "CONTENT_RELATED_PRODUCT_LIMIT" });
    await expect(publish(id, [onSale[0]!, inClosedStore], 3)).rejects.toMatchObject({ statusCode: 409, code: "CONTENT_RELATED_PRODUCT_CONFLICT" });
    expect(await repository.getPublicCreation(author.accountId, id)).toBeNull();  // Still a private draft.
  });
  it("hides a linked product once it goes off sale and keeps the work public", async () => {
    const id = await draft(4);
    await publish(id, [onSale[0]!, onSale[1]!], 4);
    await database.query("update products set status='draft' where id=$1::uuid", [onSale[1]]);
    const work = await repository.getPublicCreation(author.accountId, id);
    expect(work?.related_product_ids).toEqual([onSale[0]]);
    const feed = await repository.listFeed(author.accountId, null, 50);
    expect(feed.items.find(item => item.id === id)?.related_product_ids).toEqual([onSale[0]]);
    await database.query("update products set status='active' where id=$1::uuid", [onSale[1]]);
  });
});
