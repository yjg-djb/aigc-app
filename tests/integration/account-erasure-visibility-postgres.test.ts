import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createPostgresAccountRepository } from "../../server/storage/postgres/account-repository.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { createContentRecommendationRepository } from "../../server/storage/postgres/content-recommendation-repository.ts";
import { installContentRecommendationSchema } from "../../server/storage/postgres/content-recommendation-schema.ts";
import { readPublicContentEntity } from "../../server/storage/postgres/public-content-entity-repository.ts";
import { createPostgresCatalogReadRepository } from "../../server/storage/postgres/catalog-read-repository.ts";
import { createPostgresViewingHistoryRepository } from "../../server/storage/postgres/viewing-history-repository.ts";
import { installViewingHistorySchema } from "../../server/storage/postgres/viewing-history-schema.ts";
import { recommendationCursor } from "../../server/context/content-recommendation.ts";
import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { createPostgresMerchantCatalogRepository } from "../../server/storage/postgres/merchant-catalog-repository.ts";
import { createPostgresProductGovernanceRepository } from "../../server/storage/postgres/product-governance-repository.ts";
import { createPostgresPaymentRepository } from "../../server/storage/postgres/payment-repository.ts";
import { createPostgresSettlementRepository } from "../../server/storage/postgres/settlement-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";

const synchronizers = [
  { name: "account", sync: (db: Database, p: IdentityPrincipal) => createPostgresAccountRepository(db).ensureIdentity(p) },
  { name: "commerce", sync: (db: Database, p: IdentityPrincipal) => createPostgresCommerceRepository(db).ensurePrincipal(p) },
  { name: "generation", sync: (db: Database, p: IdentityPrincipal) => createPostgresAiGenerationRepository(db).ensurePrincipal(p) },
  { name: "after-sales", sync: (db: Database, p: IdentityPrincipal) => createPostgresAfterSalesRepository(db).ensurePrincipal(p) },
  { name: "content", sync: (db: Database, p: IdentityPrincipal) => createPostgresContentRepository(db).ensurePrincipal(p) },
  { name: "merchant", sync: (db: Database, p: IdentityPrincipal) => createPostgresMerchantCatalogRepository(db).ensurePrincipal(p) },
  { name: "product", sync: (db: Database, p: IdentityPrincipal) => createPostgresProductGovernanceRepository(db).ensurePrincipal(p) },
  { name: "payment", sync: (db: Database, p: IdentityPrincipal) => createPostgresPaymentRepository(db).ensurePrincipal(p) },
  { name: "settlement", sync: (db: Database, p: IdentityPrincipal) => createPostgresSettlementRepository(db).ensurePrincipal(p) },
  { name: "platform", sync: (db: Database, p: IdentityPrincipal) => createPostgresPlatformGovernanceRepository(db).ensurePrincipal(p) },
  { name: "history", sync: (db: Database, p: IdentityPrincipal) => createPostgresViewingHistoryRepository(db).ensurePrincipal(p) },
];

const url = process.env.ACCOUNT_ERASURE_PUBLIC_TEST_DATABASE_URL;
if (url) { const target = new URL(url); if (!["localhost", "127.0.0.1"].includes(target.hostname) || !/^\/erasure_test_[a-z0-9_]+$/u.test(target.pathname)) throw Error("ISOLATED_LOCAL_ERASURE_DATABASE_REQUIRED"); }
const suite = url ? describe : describe.skip;
suite.sequential("erasure public visibility and stale history writers", () => {
  let database: Database;
  beforeAll(async () => {
    database = createPostgresDatabase({ connectionString: url! });
    await applyPostgresMigrations(database, tryOnAppRuntimeMigrations);
    await installContentRecommendationSchema(database); await installViewingHistorySchema(database);
  });
  afterAll(async () => { await database?.close(); });
  async function actor() {
    const id = crypto.randomUUID();
    const principal: IdentityPrincipal = { accountId: id, subject: id, issuer: "https://identity.example.test/realms/ido-consumer", email: "synthetic-private@example.test", displayName: "Synthetic Author", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] };
    await createPostgresAccountRepository(database).ensureIdentity(principal); return principal;
  }
  async function fixture() {
    const owner = await actor(), viewer = await actor(), post = crypto.randomUUID(), publicPost = crypto.randomUUID(), comment = crypto.randomUUID(), session = crypto.randomUUID(), keyword = "erasure-" + crypto.randomUUID();
    await database.query(`insert into creation_projects(id,user_id,title,public_title,public_body,status,content_kind,publication_status,publication_version,visibility,published_at)
      values($1,$2,$3,$3,'synthetic private body','completed','video','published',1,'public',now()),
      ($4,$5,'other-public-post','other-public-post','other body','completed','design','published',1,'public',now())`, [post, owner.accountId, keyword, publicPost, viewer.accountId]);
    await database.query("insert into content_comments(id,creation_id,user_id,body,source_event_key) values($1,$2,$3,'synthetic secret comment',$4)", [comment, publicPost, owner.accountId, "synthetic-comment:"+comment]);
    const history = createPostgresViewingHistoryRepository(database); await history.record(viewer.accountId, "content", post);
    await database.query("insert into content_recommendation_sessions(id,viewer_id,personalized,analytics,preference_version) values($1,$2,true,false,1)", [session, viewer.accountId]);
    await database.query("insert into content_recommendation_items(session_id,creation_id,publication_version,position) values($1,$2,1,1),($1,$3,1,2)", [session, publicPost, post]);
    return { owner, viewer, post, publicPost, comment, session, keyword, history, content: createPostgresContentRepository(database) };
  }
  async function assertHidden(h: Awaited<ReturnType<typeof fixture>>) {
    expect((await h.content.listFeed(null, null, 50)).items.some(item => item.id === h.post)).toBe(false);
    expect(await h.content.getPublicCreation(null, h.post)).toBeNull();
    expect(await readPublicContentEntity(database, null, "creator", h.owner.accountId, { tab: "content", limit: 20, cursor: null })).toBeNull();
    expect((await createContentRecommendationRepository(database).list(h.viewer.accountId, recommendationCursor(h.session, 1), 20)).items).toEqual([]);
    expect((await h.history.list(h.viewer.accountId, "content", null, 50)).items.some(item => item.id === h.post)).toBe(false);
    expect(await h.history.record(h.viewer.accountId, "content", h.post)).toBe(false);
    expect(await createPostgresCatalogReadRepository(database).search({ query: h.keyword, type: "content", limit: 20, cursor: null })).toEqual([]);
    const comments = await h.content.listComments(null, h.publicPost, null, 20);
    expect(comments.items.find(item => item.id === h.comment)).toMatchObject({ body: "该评论已删除", author: { id: "", name: "评论作者", avatar_url: null }, presentation_state: "deleted" });
    expect(JSON.stringify(comments)).not.toContain("synthetic secret comment");
    expect(await h.content.getPublicCreation(null, h.publicPost)).not.toBeNull();
  }
  it.each(["deletion_scheduled", "deletion_executing", "deleted"] as const)("hides the owner consistently in state %s, including old recommendation cursors", async status => {
    const h = await fixture();
    expect(await h.content.getPublicCreation(null, h.post)).not.toBeNull();
    await database.query("update profiles set account_status=$2 where id=$1", [h.owner.accountId, status]);
    await assertHidden(h);
    // Visibility closure is not a false physical-erasure claim; data domains must still do the actual purge.
    expect((await database.query("select id from creation_projects where id=$1", [h.post])).rows).toHaveLength(1);
  });
  it("restores public visibility only after an explicit cancellation of the scheduled request", async () => {
    const h = await fixture(), accounts = createPostgresAccountRepository(database);
    const request = await accounts.requestDeletion(h.owner.accountId, crypto.randomUUID(), "scheduled");
    await assertHidden(h);
    await accounts.cancelDeletion(h.owner.accountId, request.id, request.version, crypto.randomUUID(), "cancelled");
    expect(await h.content.getPublicCreation(null, h.post)).not.toBeNull();
    expect((await h.history.list(h.viewer.accountId, "content", null, 50)).items.some(item => item.id === h.post)).toBe(true);
  });
  it.each(synchronizers.flatMap(item => ["deletion_executing", "deleted"].map(status => ({ ...item, status }))))(
    "$name does not rehydrate identity or roles from an old token in state $status", async ({ status, sync }) => {
    const owner = await actor();
    await database.query("delete from account_roles where user_id=$1", [owner.accountId]);
    await database.query("update profiles set account_status=$2,email=null,identity_issuer=null,identity_subject=null,display_name='',avatar_url=null where id=$1", [owner.accountId, status]);
    await expect(sync(database, owner)).rejects.toMatchObject({ code: "ACCOUNT_ACCESS_DISABLED" });
    expect((await database.query("select email,identity_issuer,identity_subject,display_name from profiles where id=$1", [owner.accountId])).rows[0]).toEqual({ email: null, identity_issuer: null, identity_subject: null, display_name: "" });
    expect((await database.query("select role from account_roles where user_id=$1", [owner.accountId])).rows).toEqual([]);
  });
  it("keeps the tombstone distinct from a newly registered identity with the same synthetic email", async () => {
    const old = await actor();
    await database.query("update profiles set account_status='deleted',email=null,identity_issuer=null,identity_subject=null,display_name='' where id=$1", [old.accountId]);
    const fresh = await actor();
    expect(fresh.email).toBe(old.email); expect(fresh.accountId).not.toBe(old.accountId);
    for (const { sync } of synchronizers) {
      await sync(database, fresh);
      await expect(sync(database, old)).rejects.toMatchObject({ code: "ACCOUNT_ACCESS_DISABLED" });
    }
    expect((await database.query("select email,identity_subject,display_name,account_status from profiles where id=$1", [old.accountId])).rows[0])
      .toEqual({ email: null, identity_subject: null, display_name: "", account_status: "deleted" });
  });
  it("blocks an already authenticated history write that reaches the database after account freezing", async () => {
    const h = await fixture(); await database.query("update profiles set account_status='deletion_executing' where id=$1", [h.owner.accountId]);
    await expect(h.history.record(h.owner.accountId, "content", h.publicPost)).rejects.toMatchObject({ code: "ACCOUNT_ACCESS_DISABLED" });
    expect((await database.query("select resource_id from viewing_history where user_id=$1", [h.owner.accountId])).rows).toEqual([]);
  });
});
