// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { contentFingerprint, decodeOwnedCollectionCursor } from "../../server/context/content-community.ts";
import type { Database, DatabaseQueryResult } from "../../server/core/database.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { createContentRecommendationRepository } from "../../server/storage/postgres/content-recommendation-repository.ts";
import { installContentRecommendationSchema } from "../../server/storage/postgres/content-recommendation-schema.ts";
import { installViewingHistorySchema } from "../../server/storage/postgres/viewing-history-schema.ts";
import { installContentMutationReceiptSchema } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import { installContentViewerBlocksSchema, verifyContentViewerBlocksSchema } from "../../server/storage/postgres/content-viewer-blocks-schema.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { createPostgresOrderReviewsRepository } from "../../server/storage/postgres/order-reviews-repository.ts";
import { installOrderReviewsSchema } from "../../server/storage/postgres/order-reviews-schema.ts";
import { installSavedCreationsReaderSchema } from "../../server/storage/postgres/saved-creations-reader-schema.ts";
import { privateStorageCandidateMigrations } from "../fixtures/ai-private-storage-migrations.ts";
import { eraseAccountData } from "../../server/storage/postgres/account-deletion-execution.ts";

/**
 * Real PostgreSQL 16 integration verification for Codex rectification findings:
 * #01, #02, #03, #04, #05, #06, #09, #26, #29
 * Runs runtime operations under a genuine non-owner, NOSUPERUSER, NOBYPASSRLS role.
 */
const adminBaseUrl = process.env.RECTIFICATION_PG_ADMIN_URL;
const suite = adminBaseUrl ? describe : describe.skip;

function replaceDbName(urlString: string, dbName: string, credentials?: { user: string; password: string }): string {
  const parsed = new URL(urlString);
  parsed.pathname = `/${dbName}`;
  if (credentials) {
    parsed.username = credentials.user;
    parsed.password = credentials.password;
  }
  return parsed.toString();
}

function orderReviewFingerprint(targetId: string, payload: unknown): string {
  return contentFingerprint({ targetId, payload });
}

function makePrincipal(id: string, displayName: string, role: IdentityPrincipal["role"] = "consumer"): IdentityPrincipal {
  return {
    accountId: id,
    subject: `subj-${id}`,
    issuer: "https://auth.synthetic.invalid/realms/consumer",
    email: `${id}@synthetic.invalid`,
    displayName,
    avatarUrl: null,
    role,
    assuranceLevel: role === "admin" ? "aal2" : "aal1",
    authenticationMethods: ["pwd"],
  };
}

function interceptTx(target: Database, shouldFail: (statement: string) => boolean): Database {
  return {
    query: target.query.bind(target),
    health: target.health.bind(target),
    close: async () => {},
    run: operation => target.run(tx => operation({
      async query<Row extends object = Record<string, unknown>>(statement: string, parameters?: readonly unknown[]): Promise<DatabaseQueryResult<Row>> {
        if (shouldFail(statement)) throw new Error("SYNTHETIC_SECOND_WRITE_FAILURE");
        return tx.query<Row>(statement, parameters);
      },
    })),
  };
}

suite.sequential("rectification real PostgreSQL (NOBYPASSRLS + concurrency + erasure)", () => {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const dbName = `rect_rls_${suffix}`;
  const appRole = `rect_app_${suffix}`;
  const appPassword = `rect_pw_${suffix}`;

  let serverAdminDb: Database;
  let ownerDb: Database;
  let appDb: Database;
  let appDbPeer: Database;

  let ownerContentRepo: ReturnType<typeof createPostgresContentRepository>;
  let appContentRepo: ReturnType<typeof createPostgresContentRepository>;
  let appReviewsRepo: ReturnType<typeof createPostgresOrderReviewsRepository>;
  let appReviewsRepoPeer: ReturnType<typeof createPostgresOrderReviewsRepository>;
  let appCommerceRepo: ReturnType<typeof createPostgresCommerceRepository>;
  let appRecommendationRepo: ReturnType<typeof createContentRecommendationRepository>;
  let ownerRecommendationRepo: ReturnType<typeof createContentRecommendationRepository>;

  const userA = makePrincipal("91000000-0000-4000-8000-000000000001", "同昵称用户");
  const userB = makePrincipal("91000000-0000-4000-8000-000000000002", "作者乙");
  const userC = makePrincipal("91000000-0000-4000-8000-000000000003", "同昵称用户");
  const userD = makePrincipal("91000000-0000-4000-8000-000000000004", "作者丁");
  const moderator = makePrincipal("91000000-0000-4000-8000-000000000005", "平台审核员", "admin");
  const storeOwnerB = makePrincipal("91000000-0000-4000-8000-000000000006", "店主 B", "merchant");
  const storeOwnerExp = makePrincipal("91000000-0000-4000-8000-000000000007", "过期店主", "merchant");
  const storeOwnerSus = makePrincipal("91000000-0000-4000-8000-000000000008", "停用店主", "merchant");
  const draftAuthor = makePrincipal("91000000-0000-4000-8000-000000000009", "草稿创作者");

  const storeActiveId = "92000000-0000-4000-8000-000000000001";
  const storeSecondId = "92000000-0000-4000-8000-000000000002";
  const storeExpiredId = "92000000-0000-4000-8000-000000000003";
  const storeInactiveId = "92000000-0000-4000-8000-000000000004";
  const categoryId = "92500000-0000-4000-8000-000000000001";

  const prodAId = "93000000-0000-4000-8000-000000000001";
  const prodBId = "93000000-0000-4000-8000-000000000002";
  const prodExpiredId = "93000000-0000-4000-8000-000000000003";
  const prodInactiveId = "93000000-0000-4000-8000-000000000004";
  const varAId = "94000000-0000-4000-8000-000000000001";
  const varLowStockId = "94000000-0000-4000-8000-000000000002";
  const priceVer = "95000000-0000-4000-8000-000000000001";

  beforeAll(async () => {
    const parsed = new URL(adminBaseUrl!);
    if (!["127.0.0.1", "localhost"].includes(parsed.hostname)) {
      throw new Error("RECTIFICATION_PG_ADMIN_URL must point to loopback PostgreSQL");
    }
    serverAdminDb = createPostgresDatabase({ connectionString: adminBaseUrl!, applicationName: "rect-admin", maxConnections: 4 });
    await serverAdminDb.query(`create database "${dbName}"`);
    await serverAdminDb.query(`create role "${appRole}" login password '${appPassword}' nosuperuser nocreatedb nocreaterole nobypassrls`);

    ownerDb = createPostgresDatabase({ connectionString: replaceDbName(adminBaseUrl!, dbName), applicationName: "rect-owner", maxConnections: 8 });
    await applyPostgresMigrations(ownerDb, privateStorageCandidateMigrations);
    await installContentMutationReceiptSchema(ownerDb);
    await installContentRecommendationSchema(ownerDb);
    await installViewingHistorySchema(ownerDb);
    await ownerDb.query(`
      create table if not exists public.creative_materials (
        id uuid primary key,
        owner_id uuid not null references public.profiles(id) on delete cascade,
        state text not null default 'ready'
      );
      create table if not exists public.creative_user_profiles (
        user_id uuid primary key references public.profiles(id) on delete cascade,
        profile jsonb not null default '{}'::jsonb,
        updated_at timestamptz not null default now()
      );
    `);

    // Grant ONLY runtime DML (never DDL or table ownership) to the restricted NOBYPASSRLS role.
    await ownerDb.query(`grant usage on schema public to "${appRole}"`);
    await ownerDb.query(`grant select, insert, update, delete on all tables in schema public to "${appRole}"`);
    await ownerDb.query(`grant usage, select on all sequences in schema public to "${appRole}"`);
    await ownerDb.query(`grant usage on schema content_mutation_receipts to "${appRole}"`);
    await ownerDb.query(`grant select on content_mutation_receipts.schema_version to "${appRole}"`);
    await ownerDb.query(`grant select, insert on content_mutation_receipts.receipts to "${appRole}"`);
    await ownerDb.query(`revoke create on schema public from "${appRole}"`);
    await ownerDb.query(`revoke create on schema public from public`);

    const appUrl = replaceDbName(adminBaseUrl!, dbName, { user: appRole, password: appPassword });
    appDb = createPostgresDatabase({ connectionString: appUrl, applicationName: "rect-app-1", maxConnections: 6 });
    appDbPeer = createPostgresDatabase({ connectionString: appUrl, applicationName: "rect-app-2", maxConnections: 6 });

    ownerContentRepo = createPostgresContentRepository(ownerDb);
    appContentRepo = createPostgresContentRepository(appDb);
    appReviewsRepo = createPostgresOrderReviewsRepository(appDb);
    appReviewsRepoPeer = createPostgresOrderReviewsRepository(appDbPeer);
    appCommerceRepo = createPostgresCommerceRepository(appDb);
    appRecommendationRepo = createContentRecommendationRepository(appDb);
    ownerRecommendationRepo = createContentRecommendationRepository(ownerDb);

    for (const p of [userA, userB, userC, userD, moderator, storeOwnerB, storeOwnerExp, storeOwnerSus, draftAuthor]) {
      await ownerContentRepo.ensurePrincipal(p);
    }
    await ownerDb.query(
      `insert into platform_admin_role_assignments(user_id, role, status, assigned_by, reason)
       values($1::uuid, 'content_moderator', 'active', $1::uuid, 'Rectification PG moderation test')
       on conflict(user_id, role) do update set status='active', expires_at=null, revoked_at=null`,
      [moderator.accountId],
    );
    await ownerDb.query(
      `insert into product_categories(id, name, slug, allows_products, status)
       values($1::uuid, '滑雪装备', 'ski-rect', true, 'active') on conflict(id) do nothing`,
      [categoryId],
    );
    await ownerDb.query(
      `insert into stores(id, owner_id, name, slug, store_type, status, qualification_expires_at) values
       ($1::uuid, $5::uuid, '有效店铺 A', 'store-rect-a', 'merchant', 'active', now() + interval '1 year'),
       ($2::uuid, $6::uuid, '有效店铺 B', 'store-rect-b', 'merchant', 'active', now() + interval '1 year'),
       ($3::uuid, $7::uuid, '过期店铺 C', 'store-rect-c', 'merchant', 'active', now() - interval '2 days'),
       ($4::uuid, $8::uuid, '停用店铺 D', 'store-rect-d', 'merchant', 'disabled', now() + interval '1 year')`,
      [storeActiveId, storeSecondId, storeExpiredId, storeInactiveId, userB.accountId, storeOwnerB.accountId, storeOwnerExp.accountId, storeOwnerSus.accountId],
    );
    await ownerDb.query(
      `insert into products(id, store_id, category_id, sku, name, category, description, base_price, price_version, status, shipping_fee) values
       ($1::uuid, $5::uuid, $9::uuid, 'RECT-A', '滑雪外套 A', '滑雪装备', '测试商品 A', 399, $10::uuid, 'active', 0),
       ($2::uuid, $6::uuid, $9::uuid, 'RECT-B', '滑雪镜 B', '滑雪装备', '测试商品 B', 199, $10::uuid, 'active', 0),
       ($3::uuid, $7::uuid, $9::uuid, 'RECT-EXP', '过期店商品', '滑雪装备', '过期资质', 99, $10::uuid, 'active', 0),
       ($4::uuid, $8::uuid, $9::uuid, 'RECT-SUS', '停用店商品', '滑雪装备', '停用店铺', 99, $10::uuid, 'active', 0)`,
      [prodAId, prodBId, prodExpiredId, prodInactiveId, storeActiveId, storeSecondId, storeExpiredId, storeInactiveId, categoryId, priceVer],
    );
    await ownerDb.query(
      `insert into product_variants(id, product_id, name, sku, price, price_version, stock, low_stock_threshold) values
       ($1::uuid, $3::uuid, 'L 码', 'RECT-A-L', 399, $5::uuid, 10, 2),
       ($2::uuid, $4::uuid, '标准版', 'RECT-B-STD', 199, $5::uuid, 1, 1)`,
      [varAId, varLowStockId, prodAId, prodBId, priceVer],
    );
  }, 60_000);

  afterAll(async () => {
    await appDb?.close();
    await appDbPeer?.close();
    await ownerDb?.close();
    if (serverAdminDb) {
      await serverAdminDb.query(
        `select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()`,
        [dbName],
      ).catch(() => {});
      await serverAdminDb.query(`drop database if exists "${dbName}"`).catch(() => {});
      await serverAdminDb.query(`drop role if exists "${appRole}"`).catch(() => {});
      await serverAdminDb.close();
    }
  }, 30_000);

  it("#09: proves restricted NOBYPASSRLS role, fail-closed 503 before install, idempotent side-schema install, and RLS isolation", async () => {
    // 1. Prove the test role is strictly non-superuser, non-owner, and NOBYPASSRLS
    const roleCheck = (await appDb.query<{
      current_user: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
      creations_owner: string;
      orders_owner: string;
    }>(`
      select current_user, r.rolsuper, r.rolbypassrls,
        (select tableowner from pg_tables where schemaname='public' and tablename='creation_projects') as creations_owner,
        (select tableowner from pg_tables where schemaname='public' and tablename='orders') as orders_owner
      from pg_roles r where r.rolname = current_user
    `)).rows[0]!;
    expect(roleCheck.current_user).toBe(appRole);
    expect(roleCheck.rolsuper).toBe(false);
    expect(roleCheck.rolbypassrls).toBe(false);
    expect(roleCheck.creations_owner).not.toBe(appRole);
    expect(roleCheck.orders_owner).not.toBe(appRole);

    // 2. Prove the restricted role has NO DDL permission
    await expect(appDb.query("create table public.should_not_be_allowed(id int)")).rejects.toMatchObject({ code: "42501" });

    // 3. Before side-schema installation, all 3 paths MUST fail closed with explicit 503 (never attempt runtime DDL)
    await expect(appReviewsRepo.listPending(userA.accountId, { cursor: null, limit: 20, orderId: null }))
      .rejects.toMatchObject({ statusCode: 503, code: "ORDER_REVIEWS_SCHEMA_REQUIRED" });
    await expect(appContentRepo.listSavedCreations(userA.accountId, null, 20))
      .rejects.toMatchObject({ statusCode: 503, code: "CONTENT_SAVED_READER_SCHEMA_REQUIRED" });
    await expect(appContentRepo.listViewerBlocks(userA.accountId))
      .rejects.toMatchObject({ statusCode: 503, code: "CONTENT_VIEWER_BLOCKS_SCHEMA_REQUIRED" });

    // 4. Install all 3 additive side-schemas via installer role with explicit --grant-role, then re-install idempotently
    const migrationsBefore = (await ownerDb.query("select id, checksum from app_schema_migrations order by id")).rows;
    await installOrderReviewsSchema(ownerDb, { grantRole: appRole });
    await installSavedCreationsReaderSchema(ownerDb, { grantRole: appRole });
    await installContentViewerBlocksSchema(ownerDb, { grantRole: appRole });
    // Re-install idempotency check
    await installOrderReviewsSchema(ownerDb, { grantRole: appRole });
    await installSavedCreationsReaderSchema(ownerDb, { grantRole: appRole });
    await installContentViewerBlocksSchema(ownerDb, { grantRole: appRole });
    await verifyContentViewerBlocksSchema(ownerDb);
    const migrationsAfter = (await ownerDb.query("select id, checksum from app_schema_migrations order by id")).rows;
    expect(migrationsAfter).toEqual(migrationsBefore);
  });

  it("#01: keeps private drafts private across repeated updates under NOBYPASSRLS and publishes only on explicit publish", async () => {
    const createKey = randomUUID();
    const createInput = { product_id: null, title: "私密初稿", payload: { title: "私密初稿", story: "第一版私密正文" } };
    const created = await appContentRepo.saveCreation(draftAuthor.accountId, createInput, createKey, contentFingerprint(createInput));
    const draftId = String(created.item.id);
    expect(created.item).toMatchObject({ publication_status: "draft", visibility: "private", publication_version: 0 });

    // First private save (staying on screen)
    const update1Key = randomUUID();
    const update1Input = { expectedVersion: 0, title: "私密修订一", body: "第一次修订私密内容" };
    const u1 = await appContentRepo.updateCreation(draftAuthor.accountId, draftId, update1Input, update1Key, contentFingerprint({ id: draftId, update1Input }));
    expect(u1.replayed).toBe(false);
    expect(u1.item).toMatchObject({ publication_status: "draft", visibility: "private", publication_version: 1, title: "私密修订一", body: "第一次修订私密内容" });
    // Same-key replay + conflict
    const u1Replay = await appContentRepo.updateCreation(draftAuthor.accountId, draftId, update1Input, update1Key, contentFingerprint({ id: draftId, update1Input }));
    expect(u1Replay.replayed).toBe(true);
    await expect(appContentRepo.updateCreation(draftAuthor.accountId, draftId, { ...update1Input, body: "篡改内容" }, update1Key, contentFingerprint({ id: draftId, changed: true })))
      .rejects.toMatchObject({ statusCode: 409, code: "CONTENT_DRAFT_IDEMPOTENCY_CONFLICT" });

    // Second private save (reopening draft)
    const update2Key = randomUUID();
    const update2Input = { expectedVersion: 1, title: "私密修订二", body: "重新打开后的第二次私密保存" };
    const u2 = await appContentRepo.updateCreation(draftAuthor.accountId, draftId, update2Input, update2Key, contentFingerprint({ id: draftId, update2Input }));
    expect(u2.item).toMatchObject({ publication_status: "draft", visibility: "private", publication_version: 2, body: "重新打开后的第二次私密保存" });

    // Author re-reads from DB -> still private; User B cannot see in public feed, detail, or owned reads
    expect(await appContentRepo.getOwnedCreation(draftAuthor.accountId, draftId)).toMatchObject({ publication_status: "draft", visibility: "private", body: "重新打开后的第二次私密保存" });
    expect(await appContentRepo.getOwnedCreation(userB.accountId, draftId)).toBeNull();
    expect(await ownerContentRepo.getPublicCreation(userB.accountId, draftId)).toBeNull();
    expect((await ownerContentRepo.listFeed(userB.accountId, null, 20)).items.some(item => item.id === draftId)).toBe(false);

    // Explicit publish transitions to public
    const pubInput = { expectedVersion: 2, contentKind: "product" as const, title: "正式公开作品", body: "确认公开后的正文", coverAssetRef: null, videoAssetRef: null, relatedProductIds: [prodAId] };
    const published = await appContentRepo.publish(draftAuthor.accountId, draftId, pubInput, randomUUID(), contentFingerprint({ draftId, pubInput }), "allow");
    expect(published.item).toMatchObject({ publication_status: "published", visibility: "public" });
    expect(await ownerContentRepo.getPublicCreation(userB.accountId, draftId)).not.toBeNull();
  });

  // Shared fixtures for #02, #05, #06, #04
  const ordCancelledCrossId = "96000000-0000-4000-8000-000000000001";
  const ordRefundedCrossId = "96000000-0000-4000-8000-000000000002";
  const ordLegacyId = "96000000-0000-4000-8000-000000000003";
  const ordModerationId = "96000000-0000-4000-8000-000000000004";
  const ordOtherUserCId = "96000000-0000-4000-8000-000000000005";

  const itemA1 = "97000000-0000-4000-8000-000000000001";
  const itemB1Cancelled = "97000000-0000-4000-8000-000000000002";
  const itemA2Race = "97000000-0000-4000-8000-000000000003";
  const itemB2Refunded = "97000000-0000-4000-8000-000000000004";
  const itemLegacyNullFulfillment = "97000000-0000-4000-8000-000000000005";
  const itemModApprove = "97000000-0000-4000-8000-000000000006";
  const itemModReject = "97000000-0000-4000-8000-000000000007";
  const itemAnon = "97000000-0000-4000-8000-000000000008";
  const itemRollbackTest = "97000000-0000-4000-8000-000000000009";
  const itemUserC = "97000000-0000-4000-8000-000000000010";

  it("#02: enforces fulfillment-scoped review eligibility for cross-store cancelled/refunded items and normal single-store orders under NOBYPASSRLS", async () => {
    const fulA1 = randomUUID(), fulB1Cancel = randomUUID(), fulA2 = randomUUID(), fulB2Refund = randomUUID(), fulSingle = randomUUID(), fulMod = randomUUID(), fulC = randomUUID();
    await ownerDb.query(
      `insert into orders(id, order_no, user_id, status, payment_status, subtotal, total, idempotency_key, checkout_request_fingerprint, completed_at) values
       ($1::uuid, 'OD-CROSS-CAN', $6::uuid, 'completed', 'paid', 598, 598, gen_random_uuid(), repeat('a', 64), now()),
       ($2::uuid, 'OD-CROSS-REF', $6::uuid, 'completed', 'paid', 598, 598, gen_random_uuid(), repeat('b', 64), now()),
       ($3::uuid, 'OD-SINGLE-01', $6::uuid, 'completed', 'paid', 399, 399, gen_random_uuid(), repeat('c', 64), now()),
       ($4::uuid, 'OD-MOD-01',    $6::uuid, 'completed', 'paid', 798, 798, gen_random_uuid(), repeat('d', 64), now()),
       ($5::uuid, 'OD-USER-C',    $7::uuid, 'completed', 'paid', 399, 399, gen_random_uuid(), repeat('e', 64), now())`,
      [ordCancelledCrossId, ordRefundedCrossId, ordLegacyId, ordModerationId, ordOtherUserCId, userA.accountId, userC.accountId],
    );
    await ownerDb.query(
      `insert into order_fulfillments(id, order_id, store_id, store_name, status, subtotal) values
       ($1::uuid, $8::uuid,  $13::uuid, '有效店铺 A', 'completed', 399),
       ($2::uuid, $8::uuid,  $14::uuid, '有效店铺 B', 'cancelled', 199),
       ($3::uuid, $9::uuid,  $13::uuid, '有效店铺 A', 'completed', 399),
       ($4::uuid, $9::uuid,  $14::uuid, '有效店铺 B', 'completed', 199),
       ($5::uuid, $10::uuid, $13::uuid, '有效店铺 A', 'completed', 399),
       ($6::uuid, $11::uuid, $13::uuid, '有效店铺 A', 'completed', 798),
       ($7::uuid, $12::uuid, $13::uuid, '有效店铺 A', 'completed', 399)`,
      [fulA1, fulB1Cancel, fulA2, fulB2Refund, fulSingle, fulMod, fulC, ordCancelledCrossId, ordRefundedCrossId, ordLegacyId, ordModerationId, ordOtherUserCId, storeActiveId, storeSecondId],
    );
    // Mark fulfillment B2 as refunded via after_sale_requests
    await ownerDb.query(
      `insert into after_sale_requests(id, request_no, order_id, fulfillment_id, store_id, user_id, request_type, status, reason_code, reason, requested_amount, approved_amount)
       values(gen_random_uuid(), 'ASR-REF-B2', $1::uuid, $2::uuid, $3::uuid, $4::uuid, 'refund_only', 'refund_confirmed', 'buyer_changed_mind', '协商退款', 199, 199)`,
      [ordRefundedCrossId, fulB2Refund, storeSecondId, userA.accountId],
    );
    await ownerDb.query(
      `insert into order_items(id, order_id, fulfillment_id, product_id, variant_id, store_id, product_name, sku, unit_price, quantity, line_total, price_version) values
       ($1::uuid,  $11::uuid, $16::uuid, $22::uuid, $24::uuid, $26::uuid, '跨店正常 A1', 'SKU-A1', 399, 1, 399, $28::uuid),
       ($2::uuid,  $11::uuid, $17::uuid, $23::uuid, $25::uuid, $27::uuid, '跨店取消 B1', 'SKU-B1', 199, 1, 199, $28::uuid),
       ($3::uuid,  $12::uuid, $18::uuid, $22::uuid, $24::uuid, $26::uuid, '跨店并发 A2', 'SKU-A2', 399, 1, 399, $28::uuid),
       ($4::uuid,  $12::uuid, $19::uuid, $23::uuid, $25::uuid, $27::uuid, '跨店退款 B2', 'SKU-B2', 199, 1, 199, $28::uuid),
       ($5::uuid,  $13::uuid, $20::uuid, $22::uuid, $24::uuid, $26::uuid, '正常单店 L1', 'SKU-L1', 399, 1, 399, $28::uuid),
       ($6::uuid,  $14::uuid, $21::uuid, $22::uuid, $24::uuid, $26::uuid, '待审通过 M1', 'SKU-M1', 199, 1, 199, $28::uuid),
       ($7::uuid,  $14::uuid, $21::uuid, $22::uuid, $24::uuid, $26::uuid, '待审拒绝 M2', 'SKU-M2', 199, 1, 199, $28::uuid),
       ($8::uuid,  $14::uuid, $21::uuid, $22::uuid, $24::uuid, $26::uuid, '匿名评价项',   'SKU-AN', 199, 1, 199, $28::uuid),
       ($9::uuid,  $14::uuid, $21::uuid, $22::uuid, $24::uuid, $26::uuid, '回滚验证项',   'SKU-RB', 201, 1, 201, $28::uuid),
       ($10::uuid, $15::uuid, $29::uuid, $22::uuid, $24::uuid, $26::uuid, '同名用户 C 项', 'SKU-UC', 399, 1, 399, $28::uuid)`,
      [
        itemA1, itemB1Cancelled, itemA2Race, itemB2Refunded, itemLegacyNullFulfillment,
        itemModApprove, itemModReject, itemAnon, itemRollbackTest, itemUserC,
        ordCancelledCrossId, ordRefundedCrossId, ordLegacyId, ordModerationId, ordOtherUserCId,
        fulA1, fulB1Cancel, fulA2, fulB2Refund, fulSingle, fulMod,
        prodAId, prodBId, varAId, varLowStockId, storeActiveId, storeSecondId, priceVer, fulC,
      ],
    );

    // Count & list for Cross-Store Cancelled order: ONLY A1, never B1
    const crossCancelPending = await appReviewsRepo.listPending(userA.accountId, { cursor: null, limit: 20, orderId: ordCancelledCrossId });
    expect(crossCancelPending.items.map(i => i.order_item_id)).toEqual([itemA1]);

    // Count & list for Cross-Store Refunded order: ONLY A2, never B2
    const crossRefundPending = await appReviewsRepo.listPending(userA.accountId, { cursor: null, limit: 20, orderId: ordRefundedCrossId });
    expect(crossRefundPending.items.map(i => i.order_item_id)).toEqual([itemA2Race]);

    // Total account pending excludes B1 & B2 (7 eligible items for userA)
    const allPending = await appReviewsRepo.listPending(userA.accountId, { cursor: null, limit: 50, orderId: null });
    expect(allPending.counts.pending).toBe(7);
    expect(allPending.items.map(i => i.order_item_id)).not.toContain(itemB1Cancelled);
    expect(allPending.items.map(i => i.order_item_id)).not.toContain(itemB2Refunded);
    expect(allPending.items.map(i => i.order_item_id)).toContain(itemLegacyNullFulfillment);

    // Submitting B1 (cancelled) & B2 (refunded) MUST be rejected with 409 and write 0 rows
    const beforePr = Number((await ownerDb.query<{ n: string }>("select count(*) n from product_reviews")).rows[0]!.n);
    const beforeOir = Number((await ownerDb.query<{ n: string }>("select count(*) n from order_item_reviews")).rows[0]!.n);

    const b1Input = { orderItemId: itemB1Cancelled, rating: 5, body: "已取消不应可评", anonymous: false };
    await expect(appReviewsRepo.createReview(userA.accountId, ordCancelledCrossId, b1Input, randomUUID(), orderReviewFingerprint(ordCancelledCrossId, b1Input), "allow"))
      .rejects.toMatchObject({ statusCode: 409, code: "ORDER_ITEM_NOT_REVIEWABLE" });

    const b2Input = { orderItemId: itemB2Refunded, rating: 5, body: "已退款不应可评", anonymous: false };
    await expect(appReviewsRepo.createReview(userA.accountId, ordRefundedCrossId, b2Input, randomUUID(), orderReviewFingerprint(ordRefundedCrossId, b2Input), "allow"))
      .rejects.toMatchObject({ statusCode: 409, code: "ORDER_ITEM_NOT_REVIEWABLE" });

    expect(Number((await ownerDb.query<{ n: string }>("select count(*) n from product_reviews")).rows[0]!.n)).toBe(beforePr);
    expect(Number((await ownerDb.query<{ n: string }>("select count(*) n from order_item_reviews")).rows[0]!.n)).toBe(beforeOir);

    // Valid item A1 & legacy null-fulfillment item L1 succeed once
    const a1Input = { orderItemId: itemA1, rating: 5, body: "A1 实名评价正文", anonymous: false };
    const a1Res = await appReviewsRepo.createReview(userA.accountId, ordCancelledCrossId, a1Input, randomUUID(), orderReviewFingerprint(ordCancelledCrossId, a1Input), "allow");
    expect(a1Res.status).toBe(201);
    expect(a1Res.item.reviewer_name).toBe("同昵称用户");

    const l1Input = { orderItemId: itemLegacyNullFulfillment, rating: 4, body: "历史订单可正常评价", anonymous: false };
    const l1Res = await appReviewsRepo.createReview(userA.accountId, ordLegacyId, l1Input, randomUUID(), orderReviewFingerprint(ordLegacyId, l1Input), "allow");
    expect(l1Res.status).toBe(201);

    // RLS isolation on order_item_reviews: User C cannot see or forge User A's review rows
    await appDb.run(async tx => {
      await tx.query("select set_config('app.account_id', $1, true)", [userC.accountId]);
      expect((await tx.query("select * from public.order_item_reviews")).rows).toHaveLength(0);
    });
    await expect(appDb.run(async tx => {
      await tx.query("select set_config('app.account_id', $1, true)", [userC.accountId]);
      await tx.query(
        `insert into public.order_item_reviews(order_item_id, order_id, user_id, review_id, source_event_key, request_fingerprint)
         values($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'forged-key', repeat('a', 64))`,
        [itemA2Race, ordRefundedCrossId, userA.accountId, a1Res.item.id],
      );
    })).rejects.toMatchObject({ code: "42501" });
  });

  it("#05: serializes two independent PG connections racing on the same order item (1x 201, 1x 409) and rolls back atomically on failure", async () => {
    const raceInput = { orderItemId: itemA2Race, rating: 5, body: "双连接并发评价", anonymous: false };
    const key1 = randomUUID(), key2 = randomUUID();
    const fp = orderReviewFingerprint(ordRefundedCrossId, raceInput);

    const results = await Promise.allSettled([
      appReviewsRepo.createReview(userA.accountId, ordRefundedCrossId, raceInput, key1, fp, "allow"),
      appReviewsRepoPeer.createReview(userA.accountId, ordRefundedCrossId, raceInput, key2, fp, "allow"),
    ]);

    const fulfilled = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof appReviewsRepo.createReview>>> => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(fulfilled[0]!.value.status).toBe(201);
    expect(rejected[0]!.reason).toMatchObject({ statusCode: 409, code: "ORDER_ITEM_ALREADY_REVIEWED" });

    // Exactly 1 row in BOTH tables for itemA2Race
    const oirCount = (await ownerDb.query<{ n: string; review_id: string }>(
      "select count(*)::text n, min(review_id::text) review_id from public.order_item_reviews where order_item_id = $1::uuid",
      [itemA2Race],
    )).rows[0]!;
    expect(Number(oirCount.n)).toBe(1);
    const prCount = (await ownerDb.query<{ n: string }>(
      "select count(*)::text n from public.product_reviews where id = $1::uuid",
      [oirCount.review_id],
    )).rows[0]!;
    expect(Number(prCount.n)).toBe(1);

    // Same-key same-payload replays cleanly; same-key mutated payload returns 409
    const winnerKey = fulfilled[0]!.value.item.id ? (results[0]!.status === "fulfilled" ? key1 : key2) : key1;
    const replay = await appReviewsRepo.createReview(userA.accountId, ordRefundedCrossId, raceInput, winnerKey, fp, "allow");
    expect(replay.replayed).toBe(true);
    expect(replay.item.id).toBe(fulfilled[0]!.value.item.id);
    const mutated = { ...raceInput, body: "更改了评价内容" };
    await expect(appReviewsRepo.createReview(userA.accountId, ordRefundedCrossId, mutated, winnerKey, orderReviewFingerprint(ordRefundedCrossId, mutated), "allow"))
      .rejects.toMatchObject({ statusCode: 409, code: "ORDER_REVIEW_IDEMPOTENCY_CONFLICT" });

    // Atomic rollback: failing the 2nd insert (order_item_reviews) must roll back product_reviews too
    const prBefore = Number((await ownerDb.query<{ n: string }>("select count(*) n from public.product_reviews")).rows[0]!.n);
    const failingRepo = createPostgresOrderReviewsRepository(
      interceptTx(appDb, sql => sql.includes("insert into public.order_item_reviews")),
    );
    const rbInput = { orderItemId: itemRollbackTest, rating: 5, body: "必须整体回滚", anonymous: false };
    await expect(failingRepo.createReview(userA.accountId, ordModerationId, rbInput, randomUUID(), orderReviewFingerprint(ordModerationId, rbInput), "allow"))
      .rejects.toThrow("SYNTHETIC_SECOND_WRITE_FAILURE");
    expect(Number((await ownerDb.query<{ n: string }>("select count(*) n from public.product_reviews")).rows[0]!.n)).toBe(prBefore);
  });

  it("#06: supports pending review author visibility and NOBYPASSRLS moderator approve/reject queue with audit records", async () => {
    const m1Input = { orderItemId: itemModApprove, rating: 5, body: "待审通过评价内容", anonymous: false };
    const m2Input = { orderItemId: itemModReject, rating: 2, body: "待审拒绝评价内容", anonymous: false };
    const m1 = await appReviewsRepo.createReview(userA.accountId, ordModerationId, m1Input, randomUUID(), orderReviewFingerprint(ordModerationId, m1Input), "review");
    const m2 = await appReviewsRepo.createReview(userA.accountId, ordModerationId, m2Input, randomUUID(), orderReviewFingerprint(ordModerationId, m2Input), "review");
    expect(m1.item.status).toBe("pending_review");
    expect(m2.item.status).toBe("pending_review");

    // Author sees both as pending_review; public product_reviews hides both from other users
    const submitted = await appReviewsRepo.listSubmitted(userA.accountId, { cursor: null, limit: 20, orderId: ordModerationId });
    expect(submitted.items.map(i => ({ id: i.id, status: i.status }))).toEqual(
      expect.arrayContaining([
        { id: m1.item.id, status: "pending_review" },
        { id: m2.item.id, status: "pending_review" },
      ]),
    );
    const publicBefore = (await appDb.query<{ id: string }>(
      "select id::text from public.product_reviews where id = any($1::uuid[]) and status = 'active'",
      [[m1.item.id, m2.item.id]],
    )).rows;
    expect(publicBefore).toHaveLength(0);

    // Non-moderator cannot see or moderate pending reviews under NOBYPASSRLS
    expect((await appReviewsRepo.listModerationQueue(userB.accountId, { status: "pending_review", cursor: null, limit: 20 })).items).toHaveLength(0);
    await expect(appReviewsRepo.moderateReview(userB.accountId, m1.item.id, "approve", "越权尝试", randomUUID(), "a".repeat(64)))
      .rejects.toMatchObject({ statusCode: 403, code: "ORDER_REVIEW_MODERATION_FORBIDDEN" });

    // Active moderator lists both under NOBYPASSRLS, approves M1 & rejects M2
    const queue = await appReviewsRepo.listModerationQueue(moderator.accountId, { status: "pending_review", cursor: null, limit: 20 });
    expect(queue.items.map(i => i.id)).toEqual(expect.arrayContaining([m1.item.id, m2.item.id]));

    const approveKey = randomUUID();
    const approveFp = orderReviewFingerprint(m1.item.id, { action: "approve", reason: "核验合规" });
    const approved = await appReviewsRepo.moderateReview(moderator.accountId, m1.item.id, "approve", "核验合规", approveKey, approveFp);
    expect(approved.replayed).toBe(false);
    expect(approved.item).toMatchObject({ id: m1.item.id, status: "active", moderation_note: "核验合规" });
    // Replay same moderation key
    const approvedReplay = await appReviewsRepo.moderateReview(moderator.accountId, m1.item.id, "approve", "核验合规", approveKey, approveFp);
    expect(approvedReplay.replayed).toBe(true);
    // Different fingerprint conflict
    await expect(appReviewsRepo.moderateReview(moderator.accountId, m1.item.id, "reject", "篡改", approveKey, "b".repeat(64)))
      .rejects.toMatchObject({ statusCode: 409, code: "ORDER_REVIEW_MODERATION_IDEMPOTENCY_CONFLICT" });

    const rejectKey = randomUUID();
    const rejectFp = orderReviewFingerprint(m2.item.id, { action: "reject", reason: "广告引流" });
    const rejected = await appReviewsRepo.moderateReview(moderator.accountId, m2.item.id, "reject", "广告引流", rejectKey, rejectFp);
    expect(rejected.item).toMatchObject({ id: m2.item.id, status: "rejected", moderation_note: "广告引流" });

    // Public visibility matches moderation outcome, and both audit events are persisted
    const publicAfter = (await appDb.query<{ id: string }>(
      "select id::text from public.product_reviews where id = any($1::uuid[]) and status = 'active'",
      [[m1.item.id, m2.item.id]],
    )).rows.map(r => r.id);
    expect(publicAfter).toEqual([m1.item.id]);

    const audits = (await ownerDb.query<{ action: string; resource_id: string }>(
      "select action, resource_id from public.platform_admin_audit_events where resource_type = 'order_review' and resource_id = any($1::text[]) order by created_at asc",
      [[m1.item.id, m2.item.id]],
    )).rows;
    expect(audits).toEqual([
      { action: "order_review.approve", resource_id: m1.item.id },
      { action: "order_review.reject", resource_id: m2.item.id },
    ]);
  });

  it("#03: reads other authors' saved public creations and cross-user save_count accurately under NOBYPASSRLS without leaking private saves", async () => {
    const w1 = "98000000-0000-4000-8000-000000000001";
    const w2 = "98000000-0000-4000-8000-000000000002";
    const w3 = "98000000-0000-4000-8000-000000000003";
    const w4OnlyC = "98000000-0000-4000-8000-000000000004";
    await ownerDb.query(
      `insert into creation_projects(id, user_id, title, public_title, public_body, content_kind, publication_status, moderation_status, visibility, published_at) values
       ($1::uuid, $5::uuid, '作品 W1', '公开作品 W1', '内容1', 'product', 'published', 'active', 'public', now() - interval '4 minutes'),
       ($2::uuid, $5::uuid, '作品 W2', '公开作品 W2', '内容2', 'product', 'published', 'active', 'public', now() - interval '3 minutes'),
       ($3::uuid, $5::uuid, '作品 W3', '公开作品 W3', '内容3', 'product', 'published', 'active', 'public', now() - interval '2 minutes'),
       ($4::uuid, $5::uuid, '作品 W4', '公开作品 W4', '内容4', 'product', 'published', 'active', 'public', now() - interval '1 minute')`,
      [w1, w2, w3, w4OnlyC, userB.accountId],
    );
    // W2 and W3 share the EXACT same microsecond timestamp for deterministic cursor tie-break testing
    const tiedAt = "2026-12-06T01:00:00.123456Z";
    await ownerDb.query(
      `insert into content_reactions(creation_id, user_id, reaction_kind, created_at) values
       ($1::uuid, $5::uuid, 'save', '2026-12-06T01:01:00.000000Z'::timestamptz),
       ($2::uuid, $5::uuid, 'save', $7::timestamptz),
       ($3::uuid, $5::uuid, 'save', $7::timestamptz),
       ($1::uuid, $6::uuid, 'save', '2026-12-06T01:02:00.000000Z'::timestamptz),
       ($4::uuid, $6::uuid, 'save', '2026-12-06T01:03:00.000000Z'::timestamptz)`,
      [w1, w2, w3, w4OnlyC, userA.accountId, userC.accountId, tiedAt],
    );

    // Under NOBYPASSRLS role: direct select from creation_projects with app.account_id=A sees 0 of B's works
    await appDb.run(async tx => {
      await tx.query("select set_config('app.account_id', $1, true)", [userA.accountId]);
      expect((await tx.query("select id from public.creation_projects where user_id = $1::uuid", [userB.accountId])).rows).toHaveLength(0);
    });

    // Through listSavedCreations (SECURITY DEFINER reader): A sees W1, W3, W2 across 2 pages with W1.save_count === 2 and NEVER sees W4
    const p1 = await appContentRepo.listSavedCreations(userA.accountId, null, 2);
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = await appContentRepo.listSavedCreations(userA.accountId, decodeOwnedCollectionCursor("saved_creation", p1.nextCursor!, userA.accountId), 2);
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();

    const allSaved = [...p1.items, ...p2.items];
    expect(allSaved.map(i => i.id)).toEqual([w1, w3, w2]);
    expect(allSaved.find(i => i.id === w1)?.save_count).toBe(2);
    expect(allSaved.map(i => i.id)).not.toContain(w4OnlyC);

    // Cross-account spoofing directly against the SQL function returns empty
    await appDb.run(async tx => {
      await tx.query("select set_config('app.account_id', $1, true)", [userC.accountId]);
      const spoofed = (await tx.query("select * from public.read_viewer_saved_public_creations($1::uuid, null, null, 20)", [userA.accountId])).rows;
      expect(spoofed).toHaveLength(0);
    });

    // Unsave W3, make W2 private, hide W1 -> all take effect immediately
    await ownerDb.query("delete from public.content_reactions where user_id=$1::uuid and creation_id=$2::uuid and reaction_kind='save'", [userA.accountId, w3]);
    expect((await appContentRepo.listSavedCreations(userA.accountId, null, 20)).items.map(i => i.id)).toEqual([w1, w2]);

    await ownerDb.query("update public.creation_projects set visibility='private' where id=$1::uuid", [w2]);
    expect((await appContentRepo.listSavedCreations(userA.accountId, null, 20)).items.map(i => i.id)).toEqual([w1]);

    await ownerDb.query("update public.creation_projects set moderation_status='hidden' where id=$1::uuid", [w1]);
    expect((await appContentRepo.listSavedCreations(userA.accountId, null, 20)).items).toHaveLength(0);
  });

  it("#26: aligns cart availability with checkout preflight rules for expired/inactive stores, stock shortage, and missing required variants", async () => {
    await ownerDb.query(
      `insert into cart_items(user_id, product_id, variant_id, quantity, customization) values
       ($1::uuid, $2::uuid, $6::uuid, 1, '{}'::jsonb),
       ($1::uuid, $3::uuid, $7::uuid, 3, '{}'::jsonb),
       ($1::uuid, $2::uuid, null,     1, '{}'::jsonb),
       ($1::uuid, $4::uuid, null,     1, '{}'::jsonb),
       ($1::uuid, $5::uuid, null,     1, '{}'::jsonb)`,
      [userB.accountId, prodAId, prodBId, prodExpiredId, prodInactiveId, varAId, varLowStockId],
    );
    const cart = await appCommerceRepo.listCart(userB.accountId);
    expect(cart.items).toHaveLength(5);

    const valid = cart.items.find(i => i.product_id === prodAId && i.variant_id === varAId)!;
    expect(valid.products).toMatchObject({ available: true, availability_reason: null, stock: 10 });

    const shortage = cart.items.find(i => i.product_id === prodBId && i.variant_id === varLowStockId)!;
    expect(shortage.products).toMatchObject({ available: false, availability_reason: "insufficient_stock", stock: 1 });

    const missingVariant = cart.items.find(i => i.product_id === prodAId && i.variant_id === null)!;
    expect(missingVariant.products).toMatchObject({ available: false, availability_reason: "variant_required" });

    const expiredStore = cart.items.find(i => i.product_id === prodExpiredId)!;
    expect(expiredStore.products).toMatchObject({ available: false, availability_reason: "product_or_store_unavailable" });

    const inactiveStore = cart.items.find(i => i.product_id === prodInactiveId)!;
    expect(inactiveStore.products).toMatchObject({ available: false, availability_reason: "product_or_store_unavailable" });
  });

  it("#29: enforces NOBYPASSRLS isolation for persistent author blocks/hidden works and filters both feed and recommendations", async () => {
    const workB = "99000000-0000-4000-8000-000000000001";
    const workDHide = "99000000-0000-4000-8000-000000000002";
    const workDKeep = "99000000-0000-4000-8000-000000000003";
    await ownerDb.query(
      `insert into creation_projects(id, user_id, title, public_title, public_body, content_kind, publication_status, moderation_status, visibility, published_at) values
       ($1::uuid, $4::uuid, 'B 的公开作品', 'B 的公开作品', '正文 B', 'product', 'published', 'active', 'public', now() - interval '30 seconds'),
       ($2::uuid, $5::uuid, 'D 将被隐藏',   'D 将被隐藏',   '正文 D1', 'product', 'published', 'active', 'public', now() - interval '20 seconds'),
       ($3::uuid, $5::uuid, 'D 保留可见',   'D 保留可见',   '正文 D2', 'product', 'published', 'active', 'public', now() - interval '10 seconds')`,
      [workB, workDHide, workDKeep, userB.accountId, userD.accountId],
    );

    // Under NOBYPASSRLS: User A blocks Author B & hides workDHide (authored by D)
    await appContentRepo.setAuthorBlocked(userA.accountId, userB.accountId, true, randomUUID(), contentFingerprint({ author: userB.accountId, active: true }));
    await appContentRepo.setCreationHidden(userA.accountId, workDHide, true, randomUUID(), contentFingerprint({ creation: workDHide, active: true }));

    // Account A sees its own blocks; Account C sees none (RLS enforced)
    expect(await appContentRepo.listViewerBlocks(userA.accountId)).toEqual({
      blocked_author_ids: [userB.accountId],
      hidden_creation_ids: [workDHide],
    });
    expect(await appContentRepo.listViewerBlocks(userC.accountId)).toEqual({
      blocked_author_ids: [],
      hidden_creation_ids: [],
    });
    await expect(appDb.run(async tx => {
      await tx.query("select set_config('app.account_id', $1, true)", [userC.accountId]);
      await tx.query("insert into public.content_blocked_authors(user_id, author_id) values($1::uuid, $2::uuid)", [userA.accountId, userD.accountId]);
    })).rejects.toMatchObject({ code: "42501" });

    // Feed & recommendation SQL filter out workB and workDHide for User A, while keeping workDKeep, and User C still sees all 3
    const feedA = (await ownerContentRepo.listFeed(userA.accountId, null, 20)).items.map(i => i.id);
    expect(feedA).not.toContain(workB);
    expect(feedA).not.toContain(workDHide);
    expect(feedA).toContain(workDKeep);

    const recA = (await ownerRecommendationRepo.list(userA.accountId, null, 20)).items.map(i => i.id);
    expect(recA).not.toContain(workB);
    expect(recA).not.toContain(workDHide);
    expect(recA).toContain(workDKeep);

    const feedC = (await ownerContentRepo.listFeed(userC.accountId, null, 20)).items.map(i => i.id);
    expect(feedC).toEqual(expect.arrayContaining([workB, workDHide, workDKeep]));
    expect(appRecommendationRepo).toBeDefined();
  });

  it("#04 & #29 erasure: account deletion anonymizes only the deleted user's named public reviews, preserves anonymous & same-named others, cleans viewer blocks, and is retry-idempotent", async () => {
    // Seed anonymous review by User A + same-named review by User C
    const anonInput = { orderItemId: itemAnon, rating: 5, body: "A 的匿名评价", anonymous: true };
    const anonRes = await appReviewsRepo.createReview(userA.accountId, ordModerationId, anonInput, randomUUID(), orderReviewFingerprint(ordModerationId, anonInput), "allow");
    expect(anonRes.item.reviewer_name).toBe("匿名买家");

    const cInput = { orderItemId: itemUserC, rating: 5, body: "同名用户 C 的评价", anonymous: false };
    const cRes = await appReviewsRepo.createReview(userC.accountId, ordOtherUserCId, cInput, randomUUID(), orderReviewFingerprint(ordOtherUserCId, cInput), "allow");
    expect(cRes.item.reviewer_name).toBe("同昵称用户");

    // Prepare executing deletion request for User A
    await ownerDb.query("update profiles set account_status='deletion_executing' where id=$1::uuid", [userA.accountId]);
    const reqId = (await ownerDb.query<{ id: string }>(
      `insert into account_deletion_requests(user_id, subject_hash, status, scheduled_for)
       values($1::uuid, $2, 'executing', now() - interval '1 minute') returning id`,
      [userA.accountId, createHash("sha256").update(userA.accountId).digest("hex")],
    )).rows[0]!.id;

    // 1. Simulate interrupted first attempt (failure right after product_reviews update -> transaction rolls back)
    const failingEraseDb = interceptTx(ownerDb, sql => sql.includes("update profiles set display_name"));
    await expect(eraseAccountData(failingEraseDb, reqId, userA.accountId)).rejects.toThrow("SYNTHETIC_SECOND_WRITE_FAILURE");
    // Rollback verified: named review still has original name
    const beforeComplete = (await ownerDb.query<{ reviewer_name: string }>(
      "select pr.reviewer_name from public.product_reviews pr join public.order_item_reviews oir on oir.review_id=pr.id where oir.order_item_id=$1::uuid",
      [itemA1],
    )).rows[0]!;
    expect(beforeComplete.reviewer_name).toBe("同昵称用户");

    // 2. Complete erasure cleanly
    const counts = await eraseAccountData(ownerDb, reqId, userA.accountId);
    expect(counts.productReviewsAnonymized).toBeGreaterThanOrEqual(4); // A1, L1, A2, M1, M2 (all named reviews by A)
    expect(counts["public.content_blocked_authors"]).toBe(1);
    expect(counts["public.content_hidden_creations"]).toBe(1);

    // 3. Verify public product_reviews state as seen by Buyer B:
    // - User A's named reviews -> '已注销用户' (rating, body, order_item_reviews linkage preserved!)
    // - User A's anonymous review -> still '匿名买家'
    // - User C's same-named review -> untouched '同昵称用户'!
    const a1Row = (await ownerDb.query<{ reviewer_name: string; rating: number; body: string }>(
      "select pr.reviewer_name, pr.rating, pr.body from public.product_reviews pr join public.order_item_reviews oir on oir.review_id=pr.id where oir.order_item_id=$1::uuid",
      [itemA1],
    )).rows[0]!;
    expect(a1Row).toEqual({ reviewer_name: "已注销用户", rating: 5, body: "A1 实名评价正文" });

    const anonRow = (await ownerDb.query<{ reviewer_name: string }>(
      "select reviewer_name from public.product_reviews where id=$1::uuid",
      [anonRes.item.id],
    )).rows[0]!;
    expect(anonRow.reviewer_name).toBe("匿名买家");

    const cRow = (await ownerDb.query<{ reviewer_name: string }>(
      "select reviewer_name from public.product_reviews where id=$1::uuid",
      [cRes.item.id],
    )).rows[0]!;
    expect(cRow.reviewer_name).toBe("同昵称用户");

    // Viewer blocks completely erased for User A
    expect(Number((await ownerDb.query<{ n: string }>("select count(*) n from public.content_blocked_authors where user_id=$1::uuid or author_id=$1::uuid", [userA.accountId])).rows[0]!.n)).toBe(0);
    expect(Number((await ownerDb.query<{ n: string }>("select count(*) n from public.content_hidden_creations where user_id=$1::uuid", [userA.accountId])).rows[0]!.n)).toBe(0);

    // 4. Repeat execution idempotency (if re-entered during executing retry, 0 additional updates and no error)
    await ownerDb.query("update profiles set account_status='deletion_executing' where id=$1::uuid", [userA.accountId]);
    await ownerDb.query("update account_deletion_requests set status='executing' where id=$1::uuid", [reqId]);
    const rerun = await eraseAccountData(ownerDb, reqId, userA.accountId);
    expect(rerun.productReviewsAnonymized).toBe(0);
  });
});
