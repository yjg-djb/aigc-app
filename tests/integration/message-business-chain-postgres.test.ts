// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { privateStorageCandidateMigrations } from "../fixtures/ai-private-storage-migrations.ts";
import { installMessageCenterSchema } from "../../server/storage/postgres/message-center-schema.ts";
import { createMessageCenterRepository } from "../../server/storage/postgres/message-center-repository.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { dispatchNotificationOutbox } from "../../server/storage/postgres/notification-outbox-dispatcher.ts";
import { createMessageCenterService } from "../../server/orchestration/message-center-service.ts";
import { createMessageCenterRoutes } from "../../server/api/routes/message-center-routes.ts";
import { readJsonBody, send, sendError } from "../../server/api/http.mjs";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createMessageCenterRepository as createMobileMessages } from "../../apps/mobile/src/shared/messages/messageCenterRepository.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { AfterSaleActionInput, ProviderRefundResult } from "../../server/context/after-sales.ts";
import type { CheckoutInput } from "../../server/context/commerce.ts";

const url = process.env.TEST_DATABASE_URL, suite = url ? describe : describe.skip;
suite.sequential("business actions -> transactional outbox -> actual mobile message HTTP", () => {
  const db = createPostgresDatabase({ connectionString: url || "postgres://127.0.0.1/unused", maxConnections: 6 });
  const content = createPostgresContentRepository(db), commerce = createPostgresCommerceRepository(db), sales = createPostgresAfterSalesRepository(db);
  const buyer = randomUUID(), seller = randomUUID(), stranger = randomUUID(), admin = randomUUID(), work = randomUUID(), store = randomUUID(), product = randomUUID(), version = randomUUID();
  let http: ReturnType<typeof createServer>, base = "";
  const fingerprint = "a".repeat(64);
  const mobile = (id: string) => createMobileMessages(createMobileApiClient({ configuration: { status: "configured", baseUrl: base, timeoutMs: 10000 }, metadata: { platform: "android", version: "business-chain-test" }, sessionProvider: { readAccessSession: async () => ({ accessToken: id, sessionBinding: id }), recoverAccessSession: async () => null } }), id);
  const flush = async () => { await dispatchNotificationOutbox(db, "content", 100, "business-chain"); await dispatchNotificationOutbox(db, "transactional", 100, "business-chain"); };
  const notices = async (id: string) => Promise.all((await mobile(id).inbox("all")).items.filter(i => i.kind === "notification").map(i => mobile(id).notice(i.id)));
  const action = (name: string): AfterSaleActionInput => ({ action: name, note: "本机链路核对", evidence: {}, logistics: {}, approvedAmount: null, idempotencyKey: randomUUID() });
  async function paidOrder(amount = 100) {
    // Isolated pre-existing paid order, not evidence of any provider payment.
    const id = randomUUID(), fulfillment = randomUUID(), payment = randomUUID();
    await db.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint) values($1,$2,$3,'paid','paid',$6,$6,'CNY',$4,$5)", [id, `OD-${id}`, buyer, randomUUID(), fingerprint, amount]);
    await db.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'测试店铺','paid',$4)", [fulfillment, id, store, amount]);
    await db.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,currency,status) values($1,$2,'stripe',$3,$4,$5,'CNY','succeeded')", [payment, id, `pi_local_${id}`, amount, Math.round(amount * 100)]);
    return { id, fulfillment, payment };
  }
  async function sale(amount = 100) {
    const order = await paidOrder(amount), input = { fulfillmentId: order.fulfillment, requestType: "refund_only" as const, reasonCode: "test", reason: "本机售后链路核对", evidence: {}, idempotencyKey: randomUUID() };
    const result = await sales.create(buyer, input, fingerprint);
    expect((await sales.create(buyer, input, fingerprint)).replayed).toBe(true);
    return { ...order, sale: result.item.id };
  }
  beforeAll(async () => {
    if (!url || !["127.0.0.1", "localhost"].includes(new URL(url).hostname) || new URL(url).pathname !== "/message_center_test") throw Error("Dedicated loopback message_center_test database required");
    await applyPostgresMigrations(db, privateStorageCandidateMigrations); await installMessageCenterSchema(db);
    for (const [id, name] of [[buyer, "客户"], [seller, "创作者兼店主"], [stranger, "无关账号"], [admin, "本机管理员"]]) await db.query("insert into profiles(id,display_name) values($1,$2)", [id, name]);
    await db.query("insert into creation_projects(id,user_id,public_title,publication_status,visibility) values($1,$2,'链路核对作品','published','public')", [work, seller]);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'测试店铺',$3,'merchant','active',now()+interval '1 year')", [store, seller, `chain-${store}`]);
    await db.query("insert into products(id,store_id,sku,name,category,base_price,price_version,status) values($1,$2,$3,'测试商品','test',100,$4,'active')", [product, store, `test-${product}`, version]);
    const route = createMessageCenterRoutes({ service: createMessageCenterService(createMessageCenterRepository(db)), readJsonBody, send, authenticate: async req => {
      const id = req.headers.authorization?.replace("Bearer ", "");
      if (![buyer, seller, stranger, admin].includes(id ?? "")) throw Object.assign(Error("Unauthorized"), { statusCode: 401, code: "UNAUTHORIZED" });
      return { accountId: id } as IdentityPrincipal;
    } });
    http = createServer(async (req, res) => { res.setHeader("X-Request-Id", "business-chain-test"); try { if (!await route({ req, res, url: new URL(req.url ?? "/", base) })) send(res, 404, {}); } catch (error) { sendError(res, error); } });
    await new Promise<void>(resolve => http.listen(0, "127.0.0.1", resolve)); base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  }, 60000);
  afterAll(async () => { if (http) await new Promise<void>(resolve => http.close(() => resolve())); await db.close(); });

  it("real likes and work saves notify once per state change and share read state with the legacy center", async () => {
    for (const kind of ["like", "save"] as const) {
      const key = randomUUID(); await content.setReaction(buyer, work, kind, true, key, fingerprint);
      await content.setReaction(buyer, work, kind, true, key, fingerprint);
      await content.setReaction(buyer, work, kind, true, randomUUID(), fingerprint);
    }
    await flush(); const rows = (await notices(seller)).filter(i => ["content_like", "content_save"].includes(i.type));
    expect(rows).toHaveLength(2); expect((await mobile(seller).summary()).interaction).toBe(2);
    for (const row of rows) expect((await mobile(seller).context(row.target!, row.id)).target).toEqual({ kind: "content", id: work });
    await mobile(seller).readNotice(rows[0]!.id, randomUUID());
    expect((await commerce.listNotifications(seller, { cursor: null, limit: 30 })).unreadCount).toBe(1);
    await commerce.markNotificationsRead(seller, { ids: [rows[1]!.id], idempotencyKey: randomUUID() }, fingerprint);
    expect((await mobile(seller).summary()).interaction).toBe(0);
    expect((await mobile(stranger).summary()).total).toBe(0);
  });
  it("actual comments and replies resolve the exact comment and create one real creator conversation", async () => {
    const parent = await content.createComment(buyer, work, { body: "袖口能加图案吗", parentId: null }, randomUUID(), fingerprint, "allow");
    await flush(); const notice = (await notices(seller)).find(i => i.target?.commentId === parent.item.id)!;
    expect((await mobile(seller).context(notice.target!, notice.id)).comment?.body).toBe("袖口能加图案吗");
    const reply = await content.createComment(seller, work, { body: "可以，先确认图案位置", parentId: String(parent.item.id) }, randomUUID(), fingerprint, "allow");
    await flush(); const received = (await notices(buyer)).find(i => i.target?.commentId === reply.item.id)!;
    expect(received.type).toBe("content_reply"); expect((await mobile(buyer).context(received.target!, received.id)).comment?.body).toBe("可以，先确认图案位置");
    const opened = await mobile(seller).open(notice.target!, buyer, randomUUID(), notice.id);
    const reversed = await mobile(buyer).open({ kind: "content", id: work }, seller, randomUUID()); expect(reversed.id).toBe(opened.id);
    const sent = await mobile(buyer).send(opened.id, "我把需求发在这个会话里", randomUUID());
    expect((await mobile(seller).messages(opened.id)).items).toEqual([expect.objectContaining({ id: sent.id, mine: false })]);
    await mobile(seller).readConversation(opened.id, sent.sequence, randomUUID()); expect((await mobile(seller).summary()).conversation).toBe(0);
  });
  it("actual checkout and merchant fulfillment changes open the authoritative order", async () => {
    const addressId = randomUUID();
    await db.query("insert into addresses(id,user_id,recipient,phone,province,city,district,detail) values($1,$2,'本机测试','13800000000','上海','上海','测试区','测试地址')", [addressId, buyer]);
    const checkout: CheckoutInput = { source: "direct", items: [{ product_id: product, variant_id: null, quantity: 1, expected_price_version: version, customization: {} }], addressId, expectedCartVersion: null, note: "本机测试" };
    const key = randomUUID(), placed = await commerce.createOrder(buyer, checkout, key, fingerprint);
    await commerce.createOrder(buyer, checkout, key, fingerprint); await flush();
    // Intermediate order.created noise is intentionally silenced in buyer inbox; authoritative order context still resolves directly.
    expect((await notices(buyer)).filter(i => i.target?.id === placed.item.id)).toHaveLength(0);
    expect((await mobile(buyer).context({ kind: "order", id: placed.item.id })).contacts).toEqual([expect.objectContaining({ id: seller, role: "merchant" })]);
    expect((await commerce.getOrder(buyer, placed.item.id))?.status).toBe("pending_payment");
    const order = await paidOrder();
    await commerce.transitionMerchant(seller, order.fulfillment, { action: "start_processing", note: "开始制作", trackingCarrier: null, trackingNo: null, idempotencyKey: randomUUID() }, fingerprint);
    await commerce.transitionMerchant(seller, order.fulfillment, { action: "ship", note: "已发出", trackingCarrier: "SF", trackingNo: "SF10000001", idempotencyKey: randomUUID() }, fingerprint);
    await flush(); expect((await notices(buyer)).find(i => i.target?.id === order.id)?.type).toBe("store_fulfillment");
    expect((await commerce.getOrder(buyer, order.id))?.status).toBe("shipped");
    await expect(mobile(stranger).context({ kind: "order", id: order.id })).rejects.toMatchObject({ code: "MESSAGE_TARGET_UNAVAILABLE" });
  });
  it("reviewed comments notify only after approval and never repeat after hide/restore", async () => {
    const pending = await content.createComment(buyer, work, { body: "审核后才可见的评论", parentId: null }, randomUUID(), fingerprint, "review"), id = String(pending.item.id), report = randomUUID();
    await flush(); expect((await notices(seller)).some(i => i.target?.commentId === id)).toBe(false);
    // A moderation queue item is a fixture; the approval/hide/restore operations are real repository transactions.
    await db.query("insert into content_reports(id,reporter_id,resource_type,resource_id,category,details,request_fingerprint,source_event_key) values($1,$2,'comment',$3,'other','本机审核记录',$4,$5)", [report, stranger, id, fingerprint, `local-report:${report}`]);
    await content.moderate(admin, "comment", id, { action: "dismiss", reason: "审核通过允许展示", reportId: report, appealId: null }, randomUUID(), fingerprint);
    await flush(); const rows = (await notices(seller)).filter(i => i.target?.commentId === id); expect(rows).toHaveLength(1);
    expect((await mobile(seller).context(rows[0]!.target!, rows[0]!.id)).comment?.body).toBe("审核后才可见的评论");
    await content.moderate(admin, "comment", id, { action: "hide", reason: "本机隐藏核对", reportId: report, appealId: null }, randomUUID(), fingerprint);
    await content.moderate(admin, "comment", id, { action: "restore", reason: "本机恢复核对", reportId: null, appealId: null }, randomUUID(), fingerprint);
    await flush(); expect((await notices(seller)).filter(i => i.target?.commentId === id)).toHaveLength(1);
  });
  it("actual after-sale submission and merchant action notify the correct recipient with exact case and order IDs", async () => {
    const fixture = await sale(); await flush();
    expect((await notices(seller)).filter(i => i.target?.id === fixture.sale)).toHaveLength(1);
    const input = action("reject"); await sales.transition(seller, "merchant", fixture.sale, input, fingerprint); await sales.transition(seller, "merchant", fixture.sale, input, fingerprint);
    await flush(); const rows = (await notices(buyer)).filter(i => i.target?.id === fixture.sale); expect(rows).toHaveLength(1);
    expect((await mobile(buyer).context(rows[0]!.target!)).orderId).toBe(fixture.id);
    expect((await sales.get(buyer, "consumer", fixture.sale))?.status).toBe("merchant_rejected");
    await expect(mobile(stranger).context(rows[0]!.target!)).rejects.toMatchObject({ code: "MESSAGE_TARGET_UNAVAILABLE" });
  });
  it("after-sale replies reach participants without leaking merchant/platform internal notes or duplicating retry", async () => {
    const fixture = await sale(); await flush();
    const input = { body: "请补充商品实物照片", audience: "participants" as const, attachments: [], idempotencyKey: randomUUID() };
    const result = await sales.createMessage(seller, "merchant", fixture.sale, input, fingerprint);
    await sales.createMessage(seller, "merchant", fixture.sale, input, fingerprint);
    await sales.createMessage(admin, "platform", fixture.sale, { ...input, body: "平台内部核对记录", audience: "platform_internal", idempotencyKey: randomUUID() }, fingerprint);
    await sales.createMessage(seller, "merchant", fixture.sale, { ...input, body: "商家平台内部沟通", audience: "merchant_platform", idempotencyKey: randomUUID() }, fingerprint);
    await flush(); const rows = (await notices(buyer)).filter(i => i.target?.id === fixture.sale); expect(rows).toHaveLength(1); expect(rows[0]!.title).toBe("售后沟通有新回复");
    expect((await sales.getMessage(buyer, "consumer", fixture.sale, result.item.id))?.body).toBe(input.body);
    expect((await mobile(buyer).context(rows[0]!.target!)).orderId).toBe(fixture.id);
  });
  it.each(["succeeded", "failed"] as const)("verified refund %s result notifies exactly once, with rollback/duplicate and regression protection", async status => {
    const fixture = await sale(2500);
    await sales.transition(seller, "merchant", fixture.sale, action("accept"), fingerprint);
    await sales.transition(admin, "platform", fixture.sale, action("approve"), fingerprint);
    await sales.prepareRefund(admin, fixture.sale, action("prepare_refund"), fingerprint);
    const refund = (await db.query<{ id: string }>("select id from payment_refunds where after_sale_id=$1", [fixture.sale])).rows[0]!;
    const result: ProviderRefundResult = { provider: "stripe", providerEventId: randomUUID(), providerRefundId: `re_local_${refund.id}`, localRefundId: refund.id, status, failureCode: status === "failed" ? "synthetic_failure" : null, failureMessage: null, amount: 2500, currency: "CNY", occurredAt: new Date().toISOString(), payloadHash: fingerprint, verificationMethod: "webhook_signature", signatureVerified: true };
    await expect(sales.applyProviderResult({ ...result, signatureVerified: false })).rejects.toMatchObject({ code: "REFUND_PROVIDER_RESULT_UNVERIFIED" });
    await sales.applyProviderResult(result); await sales.applyProviderResult(result);
    await sales.applyProviderResult({ ...result, providerEventId: randomUUID(), status: "pending" }); await flush();
    const expected = status === "succeeded" ? "退款已完成" : "退款处理失败";
    expect((await notices(buyer)).filter(i => i.target?.id === fixture.sale && i.title === expected)).toHaveLength(1);
    expect((await sales.get(buyer, "consumer", fixture.sale))?.status).toBe(status === "succeeded" ? "refund_confirmed" : "refund_failed");
  });
});
