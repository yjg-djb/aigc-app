import { afterAll, beforeAll, expect, it, describe } from "vitest";

import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createViewingHistoryService } from "../../server/orchestration/viewing-history-service.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createPostgresViewingHistoryRepository } from "../../server/storage/postgres/viewing-history-repository.ts";
import { installViewingHistorySchema, pruneViewingHistory, verifyViewingHistorySchema } from "../../server/storage/postgres/viewing-history-schema.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;
const postgresSuite = databaseUrl ? describe : describe.skip;
const ids = {
  owner: "b0000000-0000-4000-8000-000000000001", store: "b1000000-0000-4000-8000-000000000001",
  category: "b2000000-0000-4000-8000-000000000001", product: "b3000000-0000-4000-8000-000000000001",
  hidden: "b3000000-0000-4000-8000-000000000002", work: "b4000000-0000-4000-8000-000000000001",
  draft: "b4000000-0000-4000-8000-000000000002",
};
const viewer = (accountId: string): IdentityPrincipal => ({ accountId, subject: accountId, issuer: "https://issuer.example.test",
  email: null, displayName: "浏览者", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [{ method: "password", timestamp: 1 }] });

postgresSuite.sequential("viewing history PostgreSQL contract", () => {
  let database: Database;
  let service: ReturnType<typeof createViewingHistoryService>;
  const alice = viewer("b5000000-0000-4000-8000-000000000001"), bob = viewer("b5000000-0000-4000-8000-000000000002");

  beforeAll(async () => {
    database = createPostgresDatabase({ connectionString: databaseUrl || "", applicationName: "viewing-history-contract", maxConnections: 4 });
    await applyPostgresMigrations(database, postgresSchemaMigrations);
    await expect(verifyViewingHistorySchema(database)).rejects.toMatchObject({ code: "VIEWING_HISTORY_SCHEMA_UNSAFE" });
    await installViewingHistorySchema(database);
    await installViewingHistorySchema(database);  // Re-running the explicit install is harmless.
    await verifyViewingHistorySchema(database);
    await database.run(async tx => {
      await tx.query("insert into profiles (id,display_name) values ($1,'店主') on conflict (id) do nothing", [ids.owner]);
      await tx.query(`insert into stores (id,owner_id,name,slug,store_type,status,qualification_expires_at)
        values ($1,$2,'浏览测试店','viewing-history-store','merchant','active','2099-01-01') on conflict (id) do nothing`, [ids.store, ids.owner]);
      await tx.query(`insert into product_categories (id,name,slug,allows_products,status,sort_order)
        values ($1,'浏览品类','viewing-history',true,'active',10) on conflict (id) do nothing`, [ids.category]);
      await tx.query(`insert into products (id,store_id,category_id,name,category,description,cover_url,base_price,status) values
        ($1,$3,$4,'浏览商品','浏览品类','公开','/product-assets/view.webp',99,'active'),
        ($2,$3,$4,'下架商品','浏览品类','不公开',null,99,'draft') on conflict (id) do nothing`, [ids.product, ids.hidden, ids.store, ids.category]);
      await tx.query(`insert into creation_projects (id,user_id,public_title,content_kind,publication_status,moderation_status,visibility,published_at,cover_asset_ref) values
        ($1,$3,'公开作品','design','published','active','public','2026-08-01T08:00:00Z','/content/work.webp'),
        ($2,$3,'草稿作品','design','draft','active','private',null,null) on conflict (id) do nothing`, [ids.work, ids.draft, ids.owner]);
    });
    service = createViewingHistoryService(createPostgresViewingHistoryRepository(database));
  });
  afterAll(async () => { await database.close(); });

  it("records only publicly visible resources, newest first, one row per resource", async () => {
    await expect(service.record(alice, "product", ids.product)).resolves.toEqual({ type: "product", id: ids.product, recorded: true });
    await expect(service.record(alice, "content", ids.work)).resolves.toMatchObject({ recorded: true });
    await expect(service.record(alice, "product", ids.hidden)).resolves.toMatchObject({ recorded: false });
    await expect(service.record(alice, "content", ids.draft)).resolves.toMatchObject({ recorded: false });
    await expect(service.record(alice, "product", "b3000000-0000-4000-8000-000000000099")).resolves.toMatchObject({ recorded: false });
    let page = await service.list(alice, { type: null, cursor: null, limit: null });
    expect(page.items.map(item => [item.type, item.id, item.title, item.image_url])).toEqual([
      ["content", ids.work, "公开作品", "/content/work.webp"], ["product", ids.product, "浏览商品", "/product-assets/view.webp"]]);
    expect(page.items[0]!.viewed_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u);
    expect(page.items.map(item => [item.type, item.price, item.currency, item.author_name])).toEqual([
      ["content", null, null, "店主"], ["product", 99, "CNY", null]]);  // Price for products, author for works.
    await service.record(alice, "product", ids.product);  // Viewing again moves it to the top, no duplicate.
    page = await service.list(alice, { type: null, cursor: null, limit: "10" });
    expect(page.items.map(item => item.id)).toEqual([ids.product, ids.work]);
    expect((await service.list(alice, { type: "content", cursor: null, limit: null })).items.map(item => item.id)).toEqual([ids.work]);
    expect((await service.list(bob, { type: null, cursor: null, limit: null })).items).toEqual([]);  // Per account.
  });

  it("pages with account-bound cursors and hides an item once it stops being public", async () => {
    const first = await service.list(alice, { type: null, cursor: null, limit: "1" });
    expect(first.items).toHaveLength(1);
    expect(first.next_cursor).not.toBeNull();
    const second = await service.list(alice, { type: null, cursor: first.next_cursor, limit: "1" });
    expect(second.items.map(item => item.id)).toEqual([ids.work]);
    expect(second.next_cursor).toBeNull();
    await expect(service.list(bob, { type: null, cursor: first.next_cursor, limit: "1" })).rejects.toMatchObject({ code: "VIEWING_HISTORY_CURSOR_INVALID" });
    await expect(service.list(alice, { type: "product", cursor: first.next_cursor, limit: "1" })).rejects.toMatchObject({ code: "VIEWING_HISTORY_CURSOR_INVALID" });
    await database.query("update products set status='draft' where id=$1::uuid", [ids.product]);
    try {
      expect((await service.list(alice, { type: null, cursor: null, limit: null })).items.map(item => item.id)).toEqual([ids.work]);
    } finally { await database.query("update products set status='active' where id=$1::uuid", [ids.product]); }
  });

  it("removes one entry of the caller only and reports whether there was one", async () => {
    await service.record(bob, "product", ids.product); await service.record(bob, "content", ids.work);
    await expect(service.remove(alice, "product", ids.product)).resolves.toEqual({ type: "product", id: ids.product, removed: true });
    await expect(service.remove(alice, "product", ids.product)).resolves.toMatchObject({ removed: false });
    expect((await service.list(alice, { type: null, cursor: null, limit: null })).items.some(item => item.id === ids.product)).toBe(false);
    expect((await service.list(bob, { type: null, cursor: null, limit: null })).items.map(item => item.id)).toEqual([ids.work, ids.product]);
    await expect(service.remove(alice, "video", ids.product)).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.remove(alice, "product", "not-a-uuid")).rejects.toMatchObject({ statusCode: 400 });
    await service.record(alice, "product", ids.product); await service.clear(bob);  // Leave the state the next case starts from.
  });

  it("keeps 90 days and at most 200 rows per account, and clears only the caller's rows", async () => {
    await service.record(bob, "product", ids.product);
    await database.query("update viewing_history set viewed_at=now()-interval '91 days' where user_id=$1::uuid and resource_type='content'", [alice.accountId]);
    expect((await service.list(alice, { type: null, cursor: null, limit: null })).items.map(item => item.id)).toEqual([ids.product]);
    expect(await pruneViewingHistory(database)).toBe(1);
    await database.query(`insert into viewing_history(user_id,resource_type,resource_id,viewed_at)
      select $1::uuid,'product',gen_random_uuid(),now()-make_interval(mins=>n) from generate_series(1,250) n`, [alice.accountId]);
    await service.record(alice, "product", ids.product);
    const count = (await database.query<{ count: string }>("select count(*)::text count from viewing_history where user_id=$1::uuid", [alice.accountId])).rows[0];
    expect(count?.count).toBe("200");
    await expect(service.clear(alice)).resolves.toEqual({ cleared: 200 });
    expect((await service.list(alice, { type: null, cursor: null, limit: null })).items).toEqual([]);
    expect((await service.list(bob, { type: null, cursor: null, limit: null })).items.map(item => item.id)).toEqual([ids.product]);
  });
});
