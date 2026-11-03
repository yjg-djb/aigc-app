// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createPublicEntityRepository } from "../../apps/mobile/src/shared/content/publicEntityRepository.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { contentFingerprint } from "../../server/context/content-community.ts";
import { createContentCommunityRoutes } from "../../server/api/routes/content-community-routes.ts";
import { readJsonBody, send, sendError } from "../../server/api/http.mjs";
import { createContentCommunityService } from "../../server/orchestration/content-community-service.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;
const name = "public_entity_test_" + randomUUID().replaceAll("-", "");
const ids = { author: randomUUID(), rival: randomUUID(), viewer: randomUUID(), second: randomUUID(), private: randomUUID(), publisher: randomUUID(), forged: randomUUID(), store: randomUUID(), rivalStore: randomUUID(), fixtureStore: randomUUID(), emptyStore: randomUUID(), category: randomUUID(), product: randomUUID(), rivalProduct: randomUUID(), fixtureProduct: randomUUID() };
const principal = (id: string): IdentityPrincipal => ({ accountId: id, subject: id, issuer: "https://synthetic.example.test", email: null, displayName: "同名创作者", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] });
let admin: ReturnType<typeof createPostgresDatabase>, db: ReturnType<typeof createPostgresDatabase>;
let repository: ReturnType<typeof createPostgresContentRepository>, service: ReturnType<typeof createContentCommunityService>;
let work: string, fixtureWork: string;
const query = { tab: "content", limit: 20 };
async function creation(owner: string, product: string | null = null, overrides: { publication?: string; moderation?: string; visibility?: string; at?: string; payload?: object } = {}): Promise<string> {
  const id = randomUUID();
  await db.query(`insert into creation_projects(id,user_id,product_id,title,payload,status,content_kind,publication_status,publication_version,moderation_status,visibility,public_title,public_body,published_at)
    values($1,$2,$3,'同名作品',$4::jsonb,'completed','product',$5,1,$6,$7,'同名作品','公开说明',$8::timestamptz)`, [id, owner, product, JSON.stringify(overrides.payload ?? {}), overrides.publication ?? "published", overrides.moderation ?? "active", overrides.visibility ?? "public", overrides.at ?? "2026-10-03 01:02:03.123456+00"]);
  return id;
}
async function reaction(user: string, active: boolean, key = randomUUID()) {
  return repository.setReaction(user, work, "save", active, key, contentFingerprint({ id: work, kind: "save", active }));
}
suite.sequential("public creator/store PostgreSQL authority", () => {
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query("create database " + name);
    const connection = new URL(url!); connection.pathname = "/" + name;
    db = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(db, postgresSchemaMigrations);
    repository = createPostgresContentRepository(db); service = createContentCommunityService(repository);
    for (const id of [ids.author, ids.rival, ids.viewer, ids.second, ids.private, ids.publisher, ids.forged]) await repository.ensurePrincipal(principal(id));
    await db.query(`insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values
      ($1,$2,'同名体验店','public-entity-store','merchant','active','2099-01-01'),
      ($3,$4,'同名体验店','public-entity-rival','merchant','active','2099-01-01'),
      ($5,null,'体验分享店','public-entity-fixture','merchant','active','2099-01-01'),
      ($6,null,'尚无发布账号','public-entity-empty','merchant','active','2099-01-01')`, [ids.store, ids.author, ids.rivalStore, ids.rival, ids.fixtureStore, ids.emptyStore]);
    await db.query("insert into product_categories(id,name,slug) values($1,'首饰','public-entity-jewelry')", [ids.category]);
    for (const [product, store] of [[ids.product, ids.store], [ids.rivalProduct, ids.rivalStore], [ids.fixtureProduct, ids.fixtureStore]]) await db.query(`insert into products(id,store_id,category_id,name,category,base_price,status) values($1,$2,$3,'同名商品','首饰',99,'active')`, [product, store, ids.category]);
    work = await creation(ids.author, ids.product);
    await creation(ids.author, null, { publication: "draft", visibility: "private" });
    await creation(ids.author, null, { moderation: "hidden" });
    await creation(ids.author, null, { moderation: "reviewing" });
    await creation(ids.author, null, { publication: "withdrawn" });
    await creation(ids.rival, ids.rivalProduct);
    fixtureWork = await creation(ids.publisher, ids.fixtureProduct);
    await db.query(`insert into content_publication_events(creation_id,actor_role,action,source_event_key,request_fingerprint,metadata)
      values($1,'system','staging_fixture_import',$2,'synthetic',jsonb_build_object('source','experience-sharing-20260916-v1','publisher_profile_id',$3::text,'store_id',$4::text,'product_id',$5::text))`, [fixtureWork, "experience-sharing-20260916-v1:" + fixtureWork, ids.publisher, ids.fixtureStore, ids.fixtureProduct]);
  });
  afterAll(async () => { await db?.close(); if (admin) { await admin.query("drop database if exists " + name); await admin.close(); } });

  it("counts content saves from reactions, independently of product favorites, replay and viewer state", async () => {
    const key = randomUUID();
    await Promise.all([reaction(ids.viewer, true, key), reaction(ids.viewer, true, key)]);
    await reaction(ids.viewer, true); await reaction(ids.second, true);
    await repository.setProductFavorite(ids.author, ids.product, true, randomUUID(), contentFingerprint({ product: ids.product, active: true }));
    expect(await repository.getPublicCreation(null, work)).toMatchObject({ save_count: 2, viewer_saved: false });
    expect(await repository.getPublicCreation(ids.viewer, work)).toMatchObject({ save_count: 2, viewer_saved: true });
    expect((await repository.listFeed(null, null, 50)).items.find(item => item.id === work)).toMatchObject({ save_count: 2 });
    await reaction(ids.viewer, false); await reaction(ids.viewer, false);
    expect(await repository.getPublicCreation(ids.viewer, work)).toMatchObject({ save_count: 1, viewer_saved: false });
    await reaction(ids.second, false);
    expect(await repository.getPublicCreation(null, work)).toMatchObject({ save_count: 0 });
  });
  it("returns counts and items for exact ownership, excluding hidden/private/withdrawn content and unrelated same-name stores", async () => {
    const page = await service.getPublicEntity(null, "creator", ids.author, query);
    expect(page.profile).toMatchObject({ type: "creator", id: ids.author, creator_id: ids.author, store_id: ids.store, counts: { works: 1, followers: 0, products: 1 } });
    expect(page.items.map(item => item.id)).toEqual([work]);
    const products = await service.getPublicEntity(null, "store", ids.store, { tab: "product" });
    expect(products.items.map(item => item.id)).toEqual([ids.product]);
    expect(products.items[0]).toMatchObject({ target: { type: "product", resource_id: ids.product }, product: { base_price: 99, currency: "CNY" } });
    await expect(service.getPublicEntity(null, "creator", ids.private, query)).rejects.toMatchObject({ code: "PUBLIC_CONTENT_ENTITY_NOT_FOUND" });
    await expect(service.getPublicEntity(null, "creator", ids.store, query)).rejects.toMatchObject({ code: "PUBLIC_CONTENT_ENTITY_NOT_FOUND" });
  });
  it("uses trusted historical system bindings for ownerless experience stores and rejects user payload or malformed event claims", async () => {
    expect((await service.getPublicEntity(null, "creator", ids.publisher, { tab: "product" })).items.map(item => item.id)).toEqual([ids.fixtureProduct]);
    expect((await service.getPublicEntity(null, "store", ids.fixtureStore, query)).profile).toMatchObject({ creator_id: ids.publisher, counts: { works: 1, followers: 0, products: 1 } });
    const forgedWork = await creation(ids.forged, ids.fixtureProduct, { payload: { publisherType: "store", publisherStoreId: ids.fixtureStore, publisherProfileId: ids.forged } });
    await db.query(`insert into content_publication_events(creation_id,actor_id,actor_role,action,source_event_key,request_fingerprint,metadata)
      values($1,$2::uuid,'consumer','staging_fixture_import',$3,'synthetic',jsonb_build_object('source','experience-sharing-20260916-v1','publisher_profile_id',$2::uuid::text,'store_id',$4::text,'product_id',$5::text))`, [forgedWork, ids.forged, "experience-sharing-20260916-v1:" + forgedWork, ids.fixtureStore, ids.fixtureProduct]);
    expect((await service.getPublicEntity(null, "creator", ids.forged, { tab: "product" })).profile).toMatchObject({ store_id: null, counts: { works: 1, products: 0 } });
    await db.query("update content_publication_events set actor_id=null,actor_role='system',metadata=jsonb_set(metadata,'{product_id}',to_jsonb($2::text)) where creation_id=$1", [forgedWork, ids.rivalProduct]);
    expect((await service.getPublicEntity(null, "creator", ids.forged, { tab: "product" })).items).toEqual([]);
  });
  it("re-reads actual follower state and distinguishes an absent publisher from zero followers", async () => {
    const setFollow = (active: boolean) => repository.setFollow(ids.viewer, ids.publisher, active, randomUUID(), contentFingerprint({ active, id: ids.publisher }));
    await setFollow(true);
    expect((await service.getPublicEntity(principal(ids.viewer), "creator", ids.publisher, query)).profile).toMatchObject({ counts: { followers: 1 }, viewer: { following: true } });
    expect((await service.getPublicEntity(null, "store", ids.fixtureStore, query)).profile).toMatchObject({ counts: { followers: 1 }, viewer: { following: false } });
    await setFollow(false);
    expect((await service.getPublicEntity(principal(ids.viewer), "creator", ids.publisher, query)).profile.counts.followers).toBe(0);
    expect((await service.getPublicEntity(null, "store", ids.emptyStore, query)).profile).toMatchObject({ creator_id: null, counts: { works: 0, followers: null, products: 0 } });
  });
  it("keeps products aligned with live catalog rights, category and store qualifications", async () => {
    await db.query("update products set brand_rights_current=false where id=$1", [ids.product]);
    expect((await service.getPublicEntity(null, "creator", ids.author, { tab: "product" })).profile.counts.products).toBe(0);
    await db.query("update products set brand_rights_current=true where id=$1", [ids.product]);
    await db.query("update product_categories set status='disabled' where id=$1", [ids.category]);
    expect((await service.getPublicEntity(null, "creator", ids.author, { tab: "product" })).items).toEqual([]);
    await db.query("update product_categories set status='active' where id=$1", [ids.category]);
    const expiredStore = randomUUID(), expiredProduct = randomUUID(), expiredOwner = randomUUID();
    await repository.ensurePrincipal(principal(expiredOwner));
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2,'过期店铺',$1::uuid::text,'merchant','active','2000-01-01')", [expiredStore, expiredOwner]);
    await db.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1,$2,$3,'已不可展示商品','首饰',99,'active')", [expiredProduct, expiredStore, ids.category]);
    await creation(expiredOwner, expiredProduct);
    await expect(service.getPublicEntity(null, "store", expiredStore, query)).rejects.toMatchObject({ code: "PUBLIC_CONTENT_ENTITY_NOT_FOUND" });
    expect((await service.getPublicEntity(null, "creator", expiredOwner, { tab: "product" })).profile.counts.products).toBe(0);
  });
  it("paginates exact owned items with full counts and microsecond cursors and rejects cross-entity/tab/viewer reuse", async () => {
    const expected = [work];
    for (let i = 0; i < 7; i++) expected.push(await creation(ids.author, ids.product, { at: `2026-10-03 01:02:03.12345${i}+00` }));
    let page = await service.getPublicEntity(null, "creator", ids.author, { limit: 3 }), next = page.next_cursor;
    const firstCursor = next, collected = page.items.map(item => item.id);
    while (next) { page = await service.getPublicEntity(null, "creator", ids.author, { limit: 3, cursor: next }); collected.push(...page.items.map(item => item.id)); next = page.next_cursor; }
    expect(page.profile.counts.works).toBe(8); expect(new Set(collected)).toEqual(new Set(expected)); expect(collected).toHaveLength(8);
    for (const [type, id, tab, viewer] of [["store", ids.store, "content", null], ["creator", ids.rival, "content", null], ["creator", ids.author, "product", null], ["creator", ids.author, "content", principal(ids.viewer)]] as const) await expect(service.getPublicEntity(viewer, type, id, { tab, cursor: firstCursor })).rejects.toMatchObject({ code: "CONTENT_ENTITY_CURSOR_INVALID" });
  });
  it("makes current store ownership authoritative over historical publishers and excludes unrelated personal works", async () => {
    const newOwner = randomUUID(); await repository.ensurePrincipal(principal(newOwner));
    const personal = await creation(newOwner, ids.rivalProduct);
    const store = randomUUID(), product = randomUUID();
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2,'已转交店铺',$1::uuid::text,'merchant','active','2099-01-01')", [store, newOwner]);
    await db.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1,$2,$3,'转交商品','首饰',99,'active')", [product, store, ids.category]);
    const oldWork = await creation(ids.publisher, product), ownWork = await creation(newOwner, product);
    await db.query(`insert into content_publication_events(creation_id,actor_role,action,source_event_key,request_fingerprint,metadata)
      values($1,'system','staging_fixture_import',$2,'synthetic',jsonb_build_object('source','experience-sharing-20260916-v1','publisher_profile_id',$3::text,'store_id',$4::text,'product_id',$5::text))`, [oldWork, "experience-sharing-20260916-v1:" + oldWork, ids.publisher, store, product]);
    const oldProducts = await service.getPublicEntity(null, "creator", ids.publisher, { tab: "product" });
    expect(oldProducts.items.map(item => item.id)).toEqual([ids.fixtureProduct]);
    expect((await service.getPublicEntity(null, "creator", newOwner, query)).items.map(item => item.id).sort()).toEqual([ownWork, personal].sort());
    const storePage = await service.getPublicEntity(null, "store", store, query);
    expect(storePage.profile).toMatchObject({ creator_id: newOwner, counts: { works: 1, products: 1, followers: 0 } });
    expect(storePage.items.map(item => item.id)).toEqual([ownWork]);
    // Keep the independent original experience fixture at one public work for the HTTP contract.
    await db.query("update creation_projects set visibility='private' where id=$1", [oldWork]);
  });
  it("serves the real anonymous HTTP profile and returns 404 instead of fabricated zero totals", async () => {
    const route = createContentCommunityRoutes({ service, optionalAuthenticate: async () => null, authenticate: async () => principal(ids.viewer), readJsonBody, send });
    const server = createServer(async (req, res) => { res.setHeader("X-Request-Id", randomUUID()); try { if (!await route({ req, res, url: new URL(req.url!, "http://localhost") })) send(res, 404, {}); } catch (error) { sendError(res, error); } });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const response = await fetch(`${origin}/api/content/entities/creator/${ids.publisher}?tab=product`);
      const mobile = createPublicEntityRepository(createMobileApiClient({ configuration: { status: "configured", baseUrl: origin, timeoutMs: 5000 }, metadata: { platform: "ios", version: "test" }, sessionProvider: { readAccessSession: async () => null, recoverAccessSession: async () => null } }));
      const decoded = await mobile.getPage("creator", ids.publisher, "product");
      expect(decoded.value.profile).toMatchObject({ creatorId: ids.publisher, storeId: ids.fixtureStore, counts: { works: 1, products: 1, followers: 0 } });
      expect(decoded.value.items.map(item => item.target.resourceId)).toEqual([ids.fixtureProduct]);
      expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ profile: { counts: { works: 1, products: 1 } }, items: [{ id: ids.fixtureProduct }] });
      expect((await fetch(`${origin}/api/content/entities/creator/${ids.private}`)).status).toBe(404);
    } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  });
});
