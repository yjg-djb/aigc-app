// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createProductAssetService } from "../../server/orchestration/product-asset-service.ts";
import { productPhotoPath } from "../../server/context/product-assets.ts";
import type { ProductGovernanceRepository } from "../../server/context/product-governance.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { DEFAULT_COMMUNITY_SETTINGS } from "../../server/context/community-settings.ts";
import { createContentCommunityService } from "../../server/orchestration/content-community-service.ts";
import { createCrowdfundingService } from "../../server/orchestration/crowdfunding-service.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { createPostgresCrowdfundingRepository } from "../../server/storage/postgres/crowdfunding-repository.ts";
import { installCrowdfundingSchema, verifyCrowdfundingSchema } from "../../server/storage/postgres/crowdfunding-schema.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const publicPhotoBaseUrl = "https://staging.fcztcx.com/mobile-candidate/app-api";
const url = process.env.AGENT_APP_TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;
const name = "crowdfunding_test_" + randomUUID().replaceAll("-", "");
const ids = { owner: randomUUID(), rival: randomUUID(), fan: randomUUID(), fan2: randomUUID(), admin: randomUUID(), creator: randomUUID(),
  store: randomUUID(), rivalStore: randomUUID(), category: randomUUID(), product: randomUUID(), pricey: randomUUID(), rivalProduct: randomUUID() };
const principal = (id: string, role: IdentityPrincipal["role"] = "consumer"): IdentityPrincipal => ({ accountId: id, subject: id, issuer: "https://synthetic.example.test",
  email: null, displayName: "众筹测试", avatarUrl: null, role, assuranceLevel: "aal2", authenticationMethods: [] });
const owner = principal(ids.owner, "merchant"), rival = principal(ids.rival, "merchant"), fan = principal(ids.fan), fan2 = principal(ids.fan2), admin = principal(ids.admin, "admin");
const draft = (overrides: Record<string, unknown> = {}, store = ids.store) => ({ title: "珊瑚橙滑雪服 · 限量配色", description: "在冰川蓝版型基础上推出珊瑚橙配色，小批量染色需要至少 100 件。",
  category: "滑雪服", cover_url: productPhotoPath(store, "a".repeat(64), "webp"), image_urls: [productPhotoPath(store, "b".repeat(64), "webp")], target_quantity: 3, price_min: 1099, price_max: 1299,
  duration_days: 14, ship_days: 45, per_user_limit: 2, options: [{ name: "尺码", values: ["M", "L"] }], ...overrides });
let admin_db: ReturnType<typeof createPostgresDatabase>, db: ReturnType<typeof createPostgresDatabase>;
let service: ReturnType<typeof createCrowdfundingService>, content: ReturnType<typeof createPostgresContentRepository>;
const denied = { authorize: async () => { throw Object.assign(new Error("denied"), { statusCode: 403, code: "PLATFORM_PERMISSION_DENIED" }); } };

suite.sequential("crowdfunding phase 1 (PostgreSQL)", () => {
  beforeAll(async () => {
    admin_db = createPostgresDatabase({ connectionString: url! }); await admin_db.query("create database " + name);
    const connection = new URL(url!); connection.pathname = "/" + name;
    db = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(db, postgresSchemaMigrations);
    await installCrowdfundingSchema(db); await installCrowdfundingSchema(db);  // Idempotent.
    content = createPostgresContentRepository(db);
    service = createCrowdfundingService(createPostgresCrowdfundingRepository(db), p => content.ensurePrincipal(p), { authorize: async () => ({}) } as never, { publicPhotoBaseUrl });
    for (const p of [owner, rival, fan, fan2, admin, principal(ids.creator)]) await content.ensurePrincipal(p);
    await db.query(`insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values
      ($1,$2,'雪线户外','cf-snow','merchant','active','2099-01-01'),($3,$4,'别家店','cf-rival','merchant','active','2099-01-01')`, [ids.store, ids.owner, ids.rivalStore, ids.rival]);
    await db.query("insert into product_categories(id,name,slug,allows_products,status) values($1,'滑雪服','cf-ski',true,'active')", [ids.category]);
    for (const [id, store, price] of [[ids.product, ids.store, 1199], [ids.pricey, ids.store, 1399], [ids.rivalProduct, ids.rivalStore, 999]] as const)
      await db.query(`insert into products(id,store_id,category_id,name,category,base_price,status) values($1,$2,$3,'正式款','滑雪服',$4,'active')`, [id, store, ids.category, price]);
  });
  afterAll(async () => { await db?.close(); if (admin_db) { await admin_db.query("drop database if exists " + name); await admin_db.close(); } });

  it("verifies the installed schema and refuses a damaged one", async () => {
    await verifyCrowdfundingSchema(db);
    await db.query("drop index crowdfunding_campaigns_due");
    await expect(verifyCrowdfundingSchema(db)).rejects.toMatchObject({ code: "CROWDFUNDING_SCHEMA_UNSAFE" });
    await installCrowdfundingSchema(db); await verifyCrowdfundingSchema(db);
  });

  it("starts from the default settings, saves a versioned change with its reason, and refuses a stale version", async () => {
    expect(await service.readSettings(admin)).toEqual({ settings: DEFAULT_COMMUNITY_SETTINGS, version: 0, updated_at: null });
    const changed = { ...DEFAULT_COMMUNITY_SETTINGS, crowdfunding: { ...DEFAULT_COMMUNITY_SETTINGS.crowdfunding, maxLivePerStore: 1, minTargetQuantity: 1 } };
    const saved = await service.saveSettings(admin, { settings: changed, expected_version: 0, reason: "试运行先限制每店一个" });
    expect(saved).toMatchObject({ version: 1, settings: changed });
    await expect(service.saveSettings(admin, { settings: changed, expected_version: 0, reason: "重复" })).rejects.toMatchObject({ code: "COMMUNITY_SETTINGS_VERSION_CONFLICT" });
    expect((await db.query("select reason,version from community_settings_events")).rows).toEqual([{ reason: "试运行先限制每店一个", version: 1 }]);
    const guarded = createCrowdfundingService(createPostgresCrowdfundingRepository(db), p => content.ensurePrincipal(p), denied as never);
    await expect(guarded.saveSettings(admin, { settings: changed, expected_version: 1, reason: "越权" })).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
  });

  it("saves full upload URLs, checks ownership, submits for review and retains old cover/gallery uploads", async () => {
    const cover = productPhotoPath(ids.store, "c".repeat(64), "png");
    const gallery = productPhotoPath(ids.store, "d".repeat(64), "png");
    const images = { cover_url: publicPhotoBaseUrl + cover, image_urls: [publicPhotoBaseUrl + gallery] };
    const created = await service.createDraft(owner, draft(images), randomUUID());
    const id = String(created.item.id);
    expect(created.item).toMatchObject(images);
    const changed = await service.updateDraft(owner, id, { campaign: draft({ ...images, title: "完整图片地址众筹" }), expected_version: Number(created.item.version) });
    const submitted = await service.submit(owner, id, { expected_version: Number(changed.version) });
    expect(submitted).toMatchObject({ status: "reviewing", ...images });
    expect((await service.reviewQueue(admin)).items.find(item => item.id === id)).toMatchObject({ checks: { rules_met: true }, ...images });
    expect(await service.getStore(owner, id)).toMatchObject(images);
    const repository = createPostgresCrowdfundingRepository(db);
    expect(await repository.campaignPhotoInUse(ids.store, cover)).toBe(true);
    expect(await repository.campaignPhotoInUse(ids.store, gallery)).toBe(true);
    expect(await repository.campaignPhotoInUse(ids.rivalStore, cover)).toBe(false);
    expect(await repository.campaignPhotoInUse(ids.store, productPhotoPath(ids.store, "e".repeat(64), "png"))).toBe(false);
    const assets = createProductAssetService({ isProductPhotoInUse: async () => false } as ProductGovernanceRepository, {
      configured: true, provider: "synthetic-test-storage", publicPhotoBaseUrl,
      store: async () => { throw new Error("No upload is performed in this retention test"); },
      read: async () => ({ bytes: Buffer.from("synthetic image bytes"), contentType: "image/png", lastModified: new Date(Date.now() - 25 * 3600 * 1000) }),
    }, { photoInUse: (storeId, path) => repository.campaignPhotoInUse(storeId, path) });
    for (const path of [cover, gallery]) {
      await expect(assets.readPublicPhoto(path, AbortSignal.timeout(1000))).resolves.toMatchObject({ contentType: "image/png" });
    }
    const otherStore = publicPhotoBaseUrl + productPhotoPath(ids.rivalStore, "c".repeat(64), "png");
    await expect(service.createDraft(owner, draft({ ...images, cover_url: otherStore }), randomUUID())).rejects.toMatchObject({ code: "CROWDFUNDING_IMAGE_NOT_OWNED" });
    await expect(service.updateDraft(owner, id, { campaign: draft({ ...images, image_urls: [otherStore] }), expected_version: Number(submitted.version) })).rejects.toMatchObject({ code: "CROWDFUNDING_IMAGE_NOT_OWNED" });
    await expect(service.createDraft(owner, draft({ cover_url: "https://evil.example" + cover }), randomUUID())).rejects.toMatchObject({ code: "CROWDFUNDING_INPUT_INVALID" });
    const live = await service.review(admin, id, { action: "approve", note: "", expected_version: Number(submitted.version) });
    expect(await service.getPublic(null, id)).toMatchObject(images);
    expect((await service.listPublic(null, { filter: "live", cursor: null, limit: null })).items.find(item => item.id === id)).toMatchObject(images);
    // End this zero-reservation campaign so later scenarios retain the platform's one-live-campaign limit.
    await service.endEarly(owner, id, { expected_version: Number(live.version) });
  });

  let campaign: string, version: number;
  it("lets only a store owner create a draft, replays the same key and refuses a reused one", async () => {
    await expect(service.createDraft(fan, draft(), randomUUID())).rejects.toMatchObject({ code: "MERCHANT_ROLE_REQUIRED" });
    const key = randomUUID();
    const first = await service.createDraft(owner, draft(), key);
    expect(first).toMatchObject({ replayed: false, item: { status: "draft", reserved_quantity: 0, price_max: 1299, store: { name: "雪线户外" } } });
    expect((await service.createDraft(owner, draft(), key)).replayed).toBe(true);
    await expect(service.createDraft(owner, draft({ title: "另一个" }), key)).rejects.toMatchObject({ code: "CROWDFUNDING_KEY_REUSED" });
    campaign = String(first.item.id); version = Number(first.item.version);
    await expect(service.createDraft(owner, draft({}, ids.rivalStore), randomUUID())).rejects.toMatchObject({ code: "CROWDFUNDING_IMAGE_NOT_OWNED" });
    const repository = createPostgresCrowdfundingRepository(db);
    expect(await repository.campaignPhotoInUse(ids.store, productPhotoPath(ids.store, "b".repeat(64), "webp"))).toBe(true);
    expect(await repository.campaignPhotoInUse(ids.rivalStore, productPhotoPath(ids.store, "b".repeat(64), "webp"))).toBe(false);
    await expect(service.getStore(rival, campaign)).rejects.toMatchObject({ code: "CROWDFUNDING_NOT_FOUND" });
  });

  it("checks the platform's ranges at submission, then goes through review to live with the rules of that moment", async () => {
    const tooLong = await service.updateDraft(owner, campaign, { campaign: draft({ duration_days: 40 }), expected_version: version });
    await expect(service.submit(owner, campaign, { expected_version: Number(tooLong.version) })).rejects.toMatchObject({ code: "CROWDFUNDING_RULES_UNMET" });
    const fixed = await service.updateDraft(owner, campaign, { campaign: draft(), expected_version: Number(tooLong.version) });
    await expect(service.updateDraft(owner, campaign, { campaign: draft(), expected_version: Number(tooLong.version) })).rejects.toMatchObject({ code: "CROWDFUNDING_VERSION_CONFLICT" });
    const submitted = await service.submit(owner, campaign, { expected_version: Number(fixed.version) });
    expect(submitted.status).toBe("reviewing");
    expect(await service.listPublic(null, { filter: "live", cursor: null, limit: null })).toMatchObject({ items: [] });
    const queue = await service.reviewQueue(admin);
    expect(queue.items[0]).toMatchObject({ id: campaign, checks: { store_open: true, category_open: true, rules_met: true, live_below_limit: true } });
    await expect(service.review(admin, campaign, { action: "reject", note: "", expected_version: Number(submitted.version) })).rejects.toMatchObject({ code: "CROWDFUNDING_REVIEW_NOTE_REQUIRED" });
    const live = await service.review(admin, campaign, { action: "approve", note: "", expected_version: Number(submitted.version) });
    expect(live).toMatchObject({ status: "live", rules: { maxLivePerStore: 1, priorityHours: 48 } });
    expect(Date.parse(String(live.ends_at)) - Date.parse(String(live.starts_at))).toBe(14 * 86400_000);
    version = Number(live.version);
  });

  it("refuses a second live campaign over the store's limit", async () => {
    const second = await service.createDraft(owner, draft({ title: "冰川蓝儿童款" }), randomUUID());
    const reviewing = await service.submit(owner, String(second.item.id), { expected_version: Number(second.item.version) });
    await expect(service.review(admin, String(second.item.id), { action: "approve", note: "", expected_version: Number(reviewing.version) })).rejects.toMatchObject({ code: "CROWDFUNDING_LIVE_LIMIT" });
    const rejected = await service.review(admin, String(second.item.id), { action: "reject", note: "图片含未授权品牌", expected_version: Number(reviewing.version) });
    expect(rejected).toMatchObject({ status: "rejected", review_note: "图片含未授权品牌" });
  });

  it("reserves without payment, changes and cancels, and keeps the total exact", async () => {
    await expect(service.reserve(fan, campaign, { active: true, quantity: 1, selection: {} })).rejects.toMatchObject({ code: "CROWDFUNDING_SELECTION_INVALID" });
    await expect(service.reserve(fan, campaign, { active: true, quantity: 3, selection: { 尺码: "M" } })).rejects.toMatchObject({ code: "CROWDFUNDING_INPUT_INVALID" });
    expect(await service.reserve(fan, campaign, { active: true, quantity: 2, selection: { 尺码: "M" } })).toMatchObject({ reserved_quantity: 2 });
    expect(await service.reserve(fan, campaign, { active: true, quantity: 1, selection: { 尺码: "L" } })).toMatchObject({ reserved_quantity: 1 });
    expect(await service.reserve(fan2, campaign, { active: true, quantity: 2, selection: { 尺码: "M" } })).toMatchObject({ reserved_quantity: 3 });
    await expect(service.reserve(owner, campaign, { active: true, quantity: 1, selection: { 尺码: "M" } })).rejects.toMatchObject({ code: "CROWDFUNDING_OWN_CAMPAIGN" });
    expect(await service.getPublic(fan, campaign)).toMatchObject({ reserved_quantity: 3, viewer_reservation: { quantity: 1, selection: { 尺码: "L" } } });
    expect((await service.getPublic(null, campaign)).viewer_reservation).toBeNull();
    expect((await service.myReservations(fan)).items.map(item => item.id)).toEqual([campaign]);
    const store = await service.getStore(owner, campaign);
    expect(store.selection_counts).toEqual([{ selection: { 尺码: "M" }, quantity: 2 }, { selection: { 尺码: "L" }, quantity: 1 }]);
  });

  it("settles at the deadline: reached becomes succeeded, then pricing links an own on-sale product at or under the cap", async () => {
    await db.query("update crowdfunding_campaigns set ends_at=now()-interval '1 minute' where id=$1", [campaign]);
    await expect(service.reserve(fan, campaign, { active: false })).rejects.toMatchObject({ code: "CROWDFUNDING_ENDED" });
    expect(await service.settle()).toEqual({ succeeded: 1, failed: 0 });
    const succeeded = await service.getStore(owner, campaign);
    expect(succeeded.status).toBe("succeeded");
    await expect(service.price(owner, campaign, { product_id: ids.pricey, expected_version: Number(succeeded.version) })).rejects.toMatchObject({ code: "CROWDFUNDING_PRICE_ABOVE_CAP" });
    await expect(service.price(owner, campaign, { product_id: ids.rivalProduct, expected_version: Number(succeeded.version) })).rejects.toMatchObject({ code: "CROWDFUNDING_PRODUCT_INVALID" });
    const priced = await service.price(owner, campaign, { product_id: ids.product, expected_version: Number(succeeded.version) });
    expect(priced).toMatchObject({ status: "priced", final_price: 1199, product_id: ids.product });
    expect(Date.parse(String(priced.priority_until)) - Date.now()).toBeGreaterThan(47 * 3600_000);
    expect((await service.listPublic(null, { filter: "succeeded", cursor: null, limit: null })).items.map(item => item.id)).toEqual([campaign]);
  });

  it("fails an unreached campaign at its deadline and an unpriced success after the pricing window", async () => {
    const make = async (title: string) => {
      const created = await service.createDraft(rival, draft({ title }, ids.rivalStore), randomUUID());
      const reviewing = await service.submit(rival, String(created.item.id), { expected_version: Number(created.item.version) });
      return String((await service.review(admin, String(created.item.id), { action: "approve", note: "", expected_version: Number(reviewing.version) })).id);
    };
    const unreached = await make("差一点");
    await db.query("update crowdfunding_campaigns set ends_at=now()-interval '1 minute' where id=$1", [unreached]);
    expect(await service.settle()).toEqual({ succeeded: 0, failed: 1 });
    expect((await service.getPublic(null, unreached)).status).toBe("failed");
    const unpriced = await make("没定价");
    await service.reserve(fan, unpriced, { active: true, quantity: 2, selection: { 尺码: "M" } });
    await service.reserve(fan2, unpriced, { active: true, quantity: 1, selection: { 尺码: "L" } });
    await db.query("update crowdfunding_campaigns set ends_at=now()-interval '1 minute' where id=$1", [unpriced]);
    expect(await service.settle()).toEqual({ succeeded: 1, failed: 0 });
    await db.query("update crowdfunding_campaigns set pricing_deadline=now()-interval '1 minute' where id=$1", [unpriced]);
    expect(await service.settle()).toEqual({ succeeded: 0, failed: 1 });
  });

  it("grants the creator level by approved public works, account age and no recent take-down, and gates the public badge", async () => {
    const creator = ids.creator;
    const work = async () => {
      const id = randomUUID();
      await db.query(`insert into creation_projects(id,user_id,title,payload,status,content_kind,publication_status,publication_version,moderation_status,visibility,public_title,public_body,published_at)
        values($1,$2,'作品','{}','completed','product','published',1,'active','public','作品','说明',now())`, [id, creator]);
      return id;
    };
    const works = [await work(), await work()];
    await db.query("update profiles set created_at=now()-interval '10 days' where id=$1", [creator]);
    expect(await service.creatorQualified(creator)).toBe(false);  // Two works; three needed.
    works.push(await work());
    expect(await service.creatorQualified(creator)).toBe(true);
    const contentService = createContentCommunityService(content, undefined, undefined, { creatorQualified: id => service.creatorQualified(id) });
    expect((await contentService.getPublicEntity(null, "creator", creator, {})).profile.badge).toBe("创作者");
    await db.query(`insert into content_moderation_events(resource_type,resource_id,actor_role,action,from_status,to_status,source_event_key)
      values('creation',$1,'system','hide','active','hidden',$2)`, [works[0], randomUUID()]).catch(async () => {
      // The platform audit trigger needs a platform actor; record the take-down the way moderation does.
      await db.query("set session_replication_role=replica");
      await db.query(`insert into content_moderation_events(resource_type,resource_id,actor_role,action,from_status,to_status,source_event_key)
        values('creation',$1,'system','hide','active','hidden',$2)`, [works[0], randomUUID()]);
      await db.query("set session_replication_role=origin");
    });
    expect(await service.creatorQualified(creator)).toBe(false);
    expect((await contentService.getPublicEntity(null, "creator", creator, {})).profile.badge).toBe("");
  });
});
