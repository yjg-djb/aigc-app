// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { contentFingerprint } from "../../server/context/content-community.ts";
import { createContentCommunityService } from "../../server/orchestration/content-community-service.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;
const name = "market_following_test_" + randomUUID().replaceAll("-", "");
const ids = { viewer: randomUUID(), other: randomUUID(), ownerA: randomUUID(), ownerB: randomUUID(), ownerC: randomUUID(), coPublisher: randomUUID(),
  storeA: randomUUID(), storeB: randomUUID(), storeC: randomUUID(), category: randomUUID() };
const principal = (id: string): IdentityPrincipal => ({ accountId: id, subject: id, issuer: "https://synthetic.example.test", email: null, displayName: "关注测试", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] });
let admin: ReturnType<typeof createPostgresDatabase>, db: ReturnType<typeof createPostgresDatabase>;
let repository: ReturnType<typeof createPostgresContentRepository>, service: ReturnType<typeof createContentCommunityService>;
const products: Record<string, string> = {};
async function product(key: string, store: string, productName: string, price: number, daysAgo: number, description = "") {
  const id = randomUUID(); products[key] = id;
  await db.query(`insert into products(id,store_id,category_id,name,category,description,base_price,status,created_at)
    values($1,$2,$3,$4,'首饰',$5,$6,'active',statement_timestamp()-make_interval(days=>$7::int))`, [id, store, ids.category, productName, description, price, daysAgo]);
}
const follow = (user: string, creator: string) => repository.setFollow(user, creator, true, randomUUID(), contentFingerprint({ creator, active: true }));
const save = (user: string, key: string) => repository.setProductFavorite(user, products[key]!, true, randomUUID(), contentFingerprint({ product: products[key], active: true }));
const names = (page: { items: readonly Readonly<Record<string, unknown>>[] }) => page.items.map(item => String(item.title ?? item.name));

suite.sequential("store page order/search and market following (PostgreSQL)", () => {
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query("create database " + name);
    const connection = new URL(url!); connection.pathname = "/" + name;
    db = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(db, postgresSchemaMigrations);
    repository = createPostgresContentRepository(db); service = createContentCommunityService(repository);
    for (const id of [ids.viewer, ids.other, ids.ownerA, ids.ownerB, ids.ownerC, ids.coPublisher]) await repository.ensurePrincipal(principal(id));
    await db.query(`insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values
      ($1,$2,'微光首饰','follow-a','merchant','active','2099-01-01'),($3,$4,'雪线户外','follow-b','merchant','active','2099-01-01'),
      ($5,null,'双人店','follow-c','merchant','active','2099-01-01')`, [ids.storeA, ids.ownerA, ids.storeB, ids.ownerB, ids.storeC]);
    await db.query("insert into product_categories(id,name,slug) values($1,'首饰','follow-jewelry')", [ids.category]);
    await product("ring", ids.storeA, "交叠开口戒指", 159, 30, "磨砂银");
    await product("necklace", ids.storeA, "圆月吊坠项链", 199, 2, "圆牌吊坠");
    await product("cuff", ids.storeA, "磨砂宽版手环", 259, 1, "100% 纯银");
    await product("jacket", ids.storeB, "极夜黑滑雪服", 1199, 3);
    await product("shared", ids.storeC, "双人店商品", 99, 1);
    // Two creators linked to ownerless store C through the exact experience import make it unfollowable as a store.
    for (const publisher of [ids.ownerC, ids.coPublisher]) {
      const work = randomUUID();
      await db.query(`insert into creation_projects(id,user_id,product_id,title,payload,status,content_kind,publication_status,publication_version,moderation_status,visibility,public_title,public_body,published_at)
        values($1,$2,$3,'联名','{}','completed','product','published',1,'active','public','联名','说明',now())`, [work, publisher, products.shared]);
      await db.query(`insert into content_publication_events(creation_id,actor_role,action,source_event_key,request_fingerprint,metadata)
        values($1,'system','staging_fixture_import',$2,'synthetic',jsonb_build_object('source','experience-sharing-20260916-v1','publisher_profile_id',$3::text,'store_id',$4::text,'product_id',$5::text))`,
      [work, "experience-sharing-20260916-v1:" + work, publisher, ids.storeC, products.shared]);
    }
    await save(ids.other, "ring"); await save(ids.viewer, "ring"); await save(ids.other, "cuff");
  });
  afterAll(async () => { await db?.close(); if (admin) { await admin.query("drop database if exists " + name); await admin.close(); } });

  const storePage = (input: Record<string, unknown>, viewer: IdentityPrincipal | null = null) =>
    service.getPublicEntity(viewer, "store", ids.storeA, { tab: "product", limit: 20, ...input });

  it("orders store products by 综合 (most saved), newest, and price both ways", async () => {
    expect(names(await storePage({}))).toEqual(["磨砂宽版手环", "圆月吊坠项链", "交叠开口戒指"]);
    expect(names(await storePage({ sort: "newest" }))).toEqual(["磨砂宽版手环", "圆月吊坠项链", "交叠开口戒指"]);
    expect(names(await storePage({ sort: "popular" }))).toEqual(["交叠开口戒指", "磨砂宽版手环", "圆月吊坠项链"]);
    expect(names(await storePage({ sort: "price_asc" }))).toEqual(["交叠开口戒指", "圆月吊坠项链", "磨砂宽版手环"]);
    expect(names(await storePage({ sort: "price_desc" }))).toEqual(["磨砂宽版手环", "圆月吊坠项链", "交叠开口戒指"]);
  });

  it("pages a sorted list by position with a cursor bound to that order", async () => {
    const first = await storePage({ sort: "price_asc", limit: 2 });
    expect(names(first)).toEqual(["交叠开口戒指", "圆月吊坠项链"]);
    const second = await storePage({ sort: "price_asc", limit: 2, cursor: first.next_cursor });
    expect(names(second)).toEqual(["磨砂宽版手环"]); expect(second.next_cursor).toBeNull();
    await expect(storePage({ sort: "price_desc", limit: 2, cursor: first.next_cursor })).rejects.toMatchObject({ code: "CONTENT_ENTITY_CURSOR_INVALID" });
    await expect(storePage({ limit: 2, cursor: first.next_cursor })).rejects.toMatchObject({ code: "CONTENT_ENTITY_CURSOR_INVALID" });
  });

  it("searches within the store by name or description without widening on wildcards, and keeps the totals", async () => {
    const found = await storePage({ q: " 吊坠 " });
    expect(names(found)).toEqual(["圆月吊坠项链"]);
    expect(found.profile.counts.products).toBe(3);
    expect(names(await storePage({ q: "100%" }))).toEqual(["磨砂宽版手环"]);
    expect(names(await storePage({ q: "%" }))).toEqual(["磨砂宽版手环"]);  // Literal percent sign only.
    expect(names(await storePage({ q: "滑雪服" }))).toEqual([]);  // Another store's product.
    await expect(storePage({ q: "长".repeat(41) })).rejects.toMatchObject({ code: "CONTENT_ENTITY_SEARCH_INVALID" });
    await expect(service.getPublicEntity(null, "store", ids.storeA, { tab: "content", sort: "price_asc" })).rejects.toMatchObject({ code: "CONTENT_ENTITY_SORT_INVALID" });
    await expect(service.getPublicEntity(null, "store", ids.storeA, { tab: "content", q: "戒指" })).rejects.toMatchObject({ code: "CONTENT_ENTITY_SEARCH_INVALID" });
  });

  it("suggests followable stores while the caller follows none, then lists followed stores with new products", async () => {
    const empty = await service.listFollowingStores(principal(ids.viewer));
    expect(empty.items).toEqual([]);
    expect(empty.suggestions.map(store => store.name)).toEqual(["微光首饰", "雪线户外"]);  // Store C has two linked creators.
    expect((await service.getPublicEntity(principal(ids.viewer), "store", ids.storeA, { tab: "product" })).profile.creator_id).toBe(ids.ownerA);
    expect((await service.getPublicEntity(principal(ids.viewer), "store", ids.storeC, { tab: "product" })).profile.creator_id).toBeNull();
    await follow(ids.viewer, ids.ownerC);  // Following one of store C's two creators does not follow the store.
    await follow(ids.viewer, ids.ownerA); await follow(ids.viewer, ids.ownerB);
    const followed = await service.listFollowingStores(principal(ids.viewer));
    expect(followed.items.map(store => [store.name, store.creator_id, store.products, store.new_products])).toEqual([
      ["雪线户外", ids.ownerB, 1, 1], ["微光首饰", ids.ownerA, 3, 2]]);
    expect(followed.suggestions).toEqual([]);
    expect((await service.listFollowingStores(principal(ids.other))).items).toEqual([]);
  });

  it("lists followed stores' on-sale products newest first, and the caller's saved products", async () => {
    const viewer = principal(ids.viewer);
    const first = await service.listFollowingProducts(viewer, { source: "stores", limit: 2 });
    expect(first.items.map(item => [item.name, (item.store as { name: string }).name, item.is_new])).toEqual([
      ["磨砂宽版手环", "微光首饰", true], ["圆月吊坠项链", "微光首饰", true]]);
    const second = await service.listFollowingProducts(viewer, { source: "stores", limit: 2, cursor: first.next_cursor });
    expect(names(second)).toEqual(["极夜黑滑雪服", "交叠开口戒指"]);
    expect(second.items[1]).toMatchObject({ is_new: false, base_price: 159 });
    await expect(service.listFollowingProducts(principal(ids.other), { source: "stores", cursor: first.next_cursor })).rejects.toMatchObject({ code: "MARKET_FOLLOWING_CURSOR_INVALID" });
    await expect(service.listFollowingProducts(viewer, { source: "favorites", cursor: first.next_cursor })).rejects.toMatchObject({ code: "MARKET_FOLLOWING_CURSOR_INVALID" });
    await save(ids.viewer, "jacket");
    expect(names(await service.listFollowingProducts(viewer, { source: "favorites" }))).toEqual(["极夜黑滑雪服", "交叠开口戒指"]);
    await db.query("update products set status='draft' where id=$1::uuid", [products.jacket]);
    expect(names(await service.listFollowingProducts(viewer, { source: "favorites" }))).toEqual(["交叠开口戒指"]);
    expect(names(await service.listFollowingProducts(viewer, { source: "stores" }))).not.toContain("极夜黑滑雪服");
    await expect(service.listFollowingProducts(viewer, { source: "all" })).rejects.toMatchObject({ code: "MARKET_FOLLOWING_SOURCE_INVALID" });
  });
});
