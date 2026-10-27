// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createPostgresCatalogReadRepository } from "../../server/storage/postgres/catalog-read-repository.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;
const name = "author_store_test_" + randomUUID().replaceAll("-", "");
const SOURCE = "experience-sharing-20260916-v1";
const ids = { store: randomUUID(), category: randomUUID(), product: randomUUID(), presenter: randomUUID(), expiredStore: randomUUID(), expiredProduct: randomUUID(), lapsed: randomUUID(), forged: randomUUID(), member: randomUUID() };
const principal = (id: string): IdentityPrincipal => ({ accountId: id, subject: id, issuer: "https://synthetic.example.test", email: null, displayName: "雪原测试", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] });
let admin: ReturnType<typeof createPostgresDatabase>, db: ReturnType<typeof createPostgresDatabase>;
const works: Record<string, string> = {};

async function publish(owner: string, at: string, payload: object = {}, product = ids.product): Promise<string> {
  const id = randomUUID();
  await db.query(`insert into creation_projects(id,user_id,product_id,title,payload,status,content_kind,publication_status,publication_version,moderation_status,visibility,public_title,public_body,published_at)
    values($1,$2,$3,'雪原作品',$4::jsonb,'completed','product','published',1,'active','public','雪原作品','公开说明',$5::timestamptz)`, [id, owner, product, JSON.stringify(payload), at]);
  return id;
}
async function importEvent(creation: string, publisher: string, actor: string | null = null, store = ids.store, product = ids.product) {
  await db.query(`insert into content_publication_events(creation_id,actor_id,actor_role,action,source_event_key,request_fingerprint,metadata)
    values($1,$2::uuid,$3,'staging_fixture_import',$4,'synthetic',jsonb_build_object('source',$5::text,'publisher_profile_id',$6::text,'store_id',$7::text,'product_id',$8::text))`,
  [creation, actor, actor ? "consumer" : "system", SOURCE + ":" + creation, SOURCE, publisher, store, product]);
}

suite.sequential("public creation author store (PostgreSQL)", () => {
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query("create database " + name);
    const connection = new URL(url!); connection.pathname = "/" + name;
    db = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(db, postgresSchemaMigrations);
    // As the live management-account schema (0123): store presentation identities are profiles in the store domain.
    await db.query("alter table profiles add column if not exists account_domain text not null default 'consumer'");
    const repository = createPostgresContentRepository(db);
    await repository.ensurePrincipal(principal(ids.member));
    for (const id of [ids.presenter, ids.lapsed, ids.forged]) await db.query("insert into profiles(id,display_name,bio,avatar_url,account_domain) values($1,'雪原测试','滑雪服','/x.jpg','store')", [id]);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,null,'雪原测试','author-store-fixture','merchant','active','2099-01-01')", [ids.store]);
    await db.query("insert into product_categories(id,name,slug) values($1,'滑雪服','author-store-ski')", [ids.category]);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,null,'过期体验店','author-store-expired','merchant','active','2000-01-01')", [ids.expiredStore]);
    for (const [product, store] of [[ids.product, ids.store], [ids.expiredProduct, ids.expiredStore]]) await db.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1,$2,$3,'雪原滑雪服','滑雪服',899,'active')", [product, store, ids.category]);
    works.bound = await publish(ids.presenter, "2026-10-03 01:00:00+00"); await importEvent(works.bound, ids.presenter);
    // A later post by the same identity (e.g. a product video with its own import key) still opens the store.
    works.video = await publish(ids.presenter, "2026-10-03 02:00:00+00");
    // A store whose qualification lapsed no longer opens: the author falls back to the creator page.
    works.lapsed = await publish(ids.lapsed, "2026-10-03 02:30:00+00", {}, ids.expiredProduct); await importEvent(works.lapsed, ids.lapsed, null, ids.expiredStore, ids.expiredProduct);
    const claim = { publisherType: "store", publisherStoreId: ids.store };
    works.forged = await publish(ids.forged, "2026-10-03 03:00:00+00", { ...claim, publisherProfileId: ids.forged }); await importEvent(works.forged, ids.forged, ids.forged);
    works.member = await publish(ids.member, "2026-10-03 04:00:00+00", { ...claim, publisherProfileId: ids.member }); await importEvent(works.member, ids.member);
  }, 60000);
  afterAll(async () => { await db?.close(); if (admin) { await admin.query("drop database if exists " + name); await admin.close(); } });

  it("names the store only for a login-less store identity bound by the system import", async () => {
    const repository = createPostgresContentRepository(db);
    const authors = Object.fromEntries((await repository.listFeed(null, null, 20)).items.map(item => [String(item.id), (item.author as { store_id: unknown }).store_id]));
    expect(authors).toEqual({ [works.bound]: ids.store, [works.video]: ids.store, [works.lapsed]: null, [works.forged]: null, [works.member]: null });
    expect(((await repository.getPublicCreation(null, works.video))!.author as { store_id: unknown }).store_id).toBe(ids.store);
  });

  it("finds a bound store identity once, as its store, and keeps unbound identities as creators", async () => {
    const rows = await createPostgresCatalogReadRepository(db).search({ query: "雪原测试", type: "all", cursor: null, limit: 20 } as never);
    const found = rows.filter(row => row.resource_type !== "content").map(row => [row.resource_type, row.resource_id]);
    expect(found).toContainEqual(["store", ids.store]);
    expect(found).not.toContainEqual(["creator", ids.presenter]);
    expect(found).toContainEqual(["creator", ids.forged]);
  });
});
