// @vitest-environment node
import { randomUUID } from "node:crypto";
import { contentMutationSchemaCatalog } from "../fixtures/content-mutation-schema-catalog.ts";
import type { IncomingMessage } from "node:http";
import { describe, expect, it, vi } from "vitest";

import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createAccountSessionRepository } from "../../apps/mobile/src/shared/account/accountSessionRepository.ts";
import { createCommerceRepository } from "../../apps/mobile/src/shared/commerce/commerceRepository.ts";
import type { CommerceCheckoutInput } from "../../apps/mobile/src/shared/commerce/commerceTypes.ts";
import { createOwnedContentRepository } from "../../apps/mobile/src/shared/content/ownedContentRepository.ts";
import { createPublicContentRepository } from "../../apps/mobile/src/shared/content/publicContentRepository.ts";
import { initializeRequestContext, readJsonBody, send, sendError } from "../../server/api/http.mjs";
import { createAccountRoutes } from "../../server/api/routes/account-routes.ts";
import { createCommerceRoutes } from "../../server/api/routes/commerce-routes.ts";
import { createContentCommunityRoutes } from "../../server/api/routes/content-community-routes.ts";
import { createApiServer } from "../../server/api/server.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { encodeOwnedPublicationCursor } from "../../server/context/content-community.ts";
import type { Database, DatabaseQueryResult, QueryExecutor } from "../../server/core/database.ts";
import { createAccountService } from "../../server/orchestration/account-service.ts";
import { createCommerceService } from "../../server/orchestration/commerce-service.ts";
import { createContentCommunityService } from "../../server/orchestration/content-community-service.ts";
import { createMemoryAccountRepository } from "../../server/storage/memory/account-repository.ts";
import { createMemoryCommerceRepository } from "../../server/storage/memory/commerce-repository.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";

const owner: IdentityPrincipal = {
  accountId: "91000000-0000-4000-8000-000000000001", subject: "payload-owner",
  issuer: "https://identity.example.test", email: null, displayName: "合同用户", avatarUrl: null,
  role: "consumer", assuranceLevel: "aal1", authenticationMethods: [],
};
const other: IdentityPrincipal = { ...owner, accountId: "91000000-0000-4000-8000-000000000002", subject: "payload-other" };
const productId = "92000000-0000-4000-8000-000000000001";
const storeId = "93000000-0000-4000-8000-000000000001";
const priceVersion = "94000000-0000-4000-8000-000000000001";
const addressInput = { recipient: "合同收件人", phone: "13800000000", province: "上海", city: "上海", district: "浦东", detail: "合成地址 1 号", isDefault: true };

// Storage-only fixture. Production PostgreSQL repository serializers and receipt
// branches run unchanged; this is deliberately not SQL/constraint acceptance.
type ContentCreditAccount = Record<string, unknown> & {
  user_id: string;
  available_credits: number;
  reserved_credits: number;
  lifetime_charged_credits: number;
  plan_key: string;
  cycle_ends_at: Date;
  updated_at: Date;
};

function contentStorageFixture(): Database & { readCreditAccounts(): ContentCreditAccount[] } {
  type Row = Record<string, unknown>;
  let creations = new Map<string, Row>();
  let events = new Map<string, Row>();
  let receipts = new Map<string, Row>();
  let creditAccounts = new Map<string, ContentCreditAccount>();
  const eligibleCreditProfileSql = "select id from profiles where id=$1::uuid"
    + " and coalesce(to_jsonb(profiles)->>'account_domain','consumer')='consumer'"
    + " and account_status in ('active','suspended','deletion_scheduled')";
  const rows = (statement: string, parameters: readonly unknown[]): Row[] => {
    const rawSql = statement.replace(/\s+/gu, " ").trim();
    // Captured from the real isolated PG schema smoke. This payload-only fixture
    // does not certify SQL constraints; the dedicated PostgreSQL suite does.
    const catalog = contentMutationSchemaCatalog.find(entry => entry.statement.replace(/\s+/gu, " ").trim() === rawSql);
    if (catalog) return catalog.rows.map(row => ({ ...row }));
    const sql = rawSql.replaceAll("public.", "");
    const [a, b, c, d] = parameters;
    if (sql.startsWith("select set_config(") || sql.startsWith("select pg_advisory_xact_lock(")
      || sql.startsWith("insert into profiles(") || sql.startsWith("insert into account_roles(")) return [];
    if (sql.includes("from profiles p where id=$1::uuid for update")) {
      const principal = [owner, other].find(item => item.accountId === a);
      return principal ? [{ domain: "consumer", identity_issuer: principal.issuer, identity_subject: principal.subject }] : [];
    }
    if (sql === "select id from profiles where identity_issuer=$1 and identity_subject=$2") {
      return [owner, other].filter(item => item.issuer === a && item.subject === b).map(item => ({ id: item.accountId }));
    }
    if (sql === "select display_name,account_status from profiles where id=$1::uuid for share" || sql === "select account_status from profiles where id=$1::uuid for share") {
      return [owner, other].filter(item => item.accountId === a).map(item => ({ display_name: item.displayName, account_status: "active" }));
    }
    if (sql === "select * from ai_credit_accounts where user_id=$1::uuid"
      || sql === "select * from ai_credit_accounts where user_id=$1::uuid for update") {
      const account = creditAccounts.get(String(a));
      return account ? [account] : [];
    }
    if (sql === eligibleCreditProfileSql || sql === `${eligibleCreditProfileSql} for share`) {
      return [owner, other].filter(item => item.accountId === a).map(item => ({ id: item.accountId }));
    }
    // This storage fixture models the pre-experience schema's starter defaults.
    // Daily-free policy admission remains covered by the dedicated quota suites.
    if (sql === "select to_regnamespace('ai_experience_runtime') is not null present") return [{ present: false }];
    if (sql === `insert into ai_credit_accounts(user_id) ${eligibleCreditProfileSql} on conflict(user_id) do nothing returning user_id`) {
      const principal = [owner, other].find(item => item.accountId === a);
      if (!principal || creditAccounts.has(principal.accountId)) return [];
      const now = new Date();
      creditAccounts.set(principal.accountId, {
        user_id: principal.accountId, available_credits: 100, reserved_credits: 0,
        lifetime_charged_credits: 0, plan_key: "starter",
        cycle_ends_at: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000), updated_at: now,
      });
      return [{ user_id: principal.accountId }];
    }
    if (sql === "delete from ai_credit_accounts where user_id=$1::uuid") {
      creditAccounts.delete(String(a));
      return [];
    }
    if (sql.startsWith("select * from content_mutation_receipts.receipts where source_event_key=$1")) {
      const receipt = receipts.get(String(a)); return receipt ? [receipt] : [];
    }
    if (sql.startsWith("insert into content_mutation_receipts.receipts(")) {
      if (receipts.has(String(a))) throw new Error("Duplicate synthetic receipt key");
      receipts.set(String(a), { source_event_key: a, owner_id: b, creation_id: c, action: d,
        creation_event_id: parameters[4], publication_event_id: parameters[5],
        request_intent: JSON.parse(String(parameters[6])) as unknown, request_fingerprint: parameters[7],
        event_fingerprint: parameters[8], response_status: parameters[9],
        response_item: JSON.parse(String(parameters[10])) as unknown, event_snapshot: JSON.parse(String(parameters[11])) as unknown });
      return [];
    }
    if (sql.includes(" event_snapshot from content_creation_events e where source_event_key=$1")) {
      const event = events.get(String(a));
      return event ? [{ ...event, actor_id: event.user_id, to_version: 0, to_status: "draft", event_snapshot: event }] : [];
    }
    if (sql.includes(" event_snapshot from content_publication_events e where source_event_key=$1")) {
      const event = events.get(String(a)); return event ? [{ ...event, event_snapshot: event }] : [];
    }
    if (sql.includes(" snapshot from content_creation_events e where id=$1::uuid")
      || sql.includes(" snapshot from content_publication_events e where id=$1::uuid")) {
      const event = [...events.values()].find(item => item.id === a); return event ? [{ snapshot: event }] : [];
    }
    if (sql.startsWith("select e.request_fingerprint,c.* from content_creation_events")) {
      const event = events.get(String(a));
      const creation = event && creations.get(String(event.creation_id));
      return creation?.user_id === b ? [{ ...creation, request_fingerprint: event?.request_fingerprint }] : [];
    }
    if (sql.startsWith("insert into creation_projects(")) {
      const now = new Date().toISOString();
      const creation = { id: randomUUID(), user_id: a, product_id: b, title: c, payload: JSON.parse(String(d)) as unknown,
        status: "draft", content_kind: "design", publication_status: "draft", publication_version: 0,
        moderation_status: "active", visibility: "private", created_at: now, updated_at: now };
      creations.set(creation.id, creation);
      return [creation];
    }
    if (sql.startsWith("insert into content_creation_events(")) {
      const event = { id: randomUUID(), creation_id: b, user_id: a, action: "create", source_event_key: c,
        request_fingerprint: d, created_at: new Date().toISOString() };
      events.set(String(c), event);
      return [{ id: event.id }];
    }
    if (sql.startsWith("select request_fingerprint from content_publication_events")) {
      const event = events.get(String(a));
      return event ? [event] : [];
    }
    if (sql.startsWith("select * from creation_projects where id=$1::uuid")) {
      const creation = creations.get(String(a));
      return creation && (parameters.length === 1 || creation.user_id === b) ? [creation] : [];
    }
    if (sql.startsWith("update creation_projects set content_kind=$3")) {
      const current = creations.get(String(a));
      if (!current || current.user_id !== b) return [];
      creations.set(String(a), { ...current, content_kind: c, public_title: d, public_body: parameters[4],
        cover_asset_ref: parameters[5], video_asset_ref: parameters[6], related_product_ids: parameters[7],
        publication_version: parameters[8], publication_status: parameters[9], publication_policy_decision: parameters[10],
        visibility: "public", published_at: parameters[9] === "published" ? parameters[11] : null,
        status: parameters[9] === "published" ? "published" : "completed", updated_at: parameters[11] });
      return [];
    }
    if (sql.startsWith("update creation_projects set publication_status='deleted'")) {
      const current = creations.get(String(a));
      if (!current) throw new Error("Content fixture target missing");
      creations.set(String(a), { ...current, publication_status: "deleted", visibility: "private",
        publication_version: Number(current.publication_version) + 1, published_at: null, updated_at: new Date().toISOString() });
      return [];
    }
    if (sql.startsWith("insert into content_publication_events(")) {
      const event = { id: randomUUID(), creation_id: a, actor_id: b, actor_role: c, action: d,
        from_status: parameters[4], to_status: parameters[5], from_version: parameters[6], to_version: parameters[7],
        reason: parameters[8], policy_decision: parameters[9], source_event_key: parameters[10],
        request_fingerprint: parameters[11], created_at: new Date().toISOString() };
      events.set(String(parameters[10]), event);
      return [event];
    }
    if (sql.startsWith("select c.*,c.updated_at::text cursor_at")) {
      return [...creations.values()].filter(item => item.user_id === a)
        .sort((left, right) => String(right.updated_at).localeCompare(String(left.updated_at)) || String(right.id).localeCompare(String(left.id)))
        .slice(0, Number(b)).map(item => ({ ...item, cursor_at: item.updated_at }));
    }
    if (sql === "select to_regprocedure('read_visible_creations(uuid,timestamptz,uuid,boolean,integer)') is not null present") {
      return [{ present: true }];
    }
    if (sql === "select * from read_visible_creations($1::uuid,$2::timestamptz,$3::uuid,$4::boolean,$5::integer)") {
      const current = creations.get(String(a));
      if (current?.publication_status !== "published" || current.moderation_status !== "active" || current.visibility !== "public") return [];
      return [{
        id: current.id, user_id: current.user_id, content_kind: current.content_kind,
        public_title: current.public_title, public_body: current.public_body, cover_asset_ref: current.cover_asset_ref,
        video_asset_ref: current.video_asset_ref, related_product_ids: current.related_product_ids,
        publication_version: current.publication_version, published_at: current.published_at,
        author_name: owner.displayName, author_avatar_url: null, author_store_id: null,
      }];
    }
    throw new Error(`Unexpected content storage statement: ${sql.slice(0, 110)}`);
  };
  const executor: QueryExecutor = {
    async query<Row extends object>(statement: string, parameters: readonly unknown[] = []): Promise<DatabaseQueryResult<Row>> {
      const result = structuredClone(rows(statement, parameters));
      return { rows: result as Row[], rowCount: result.length };
    },
  };
  return {
    ...executor,
    async run(operation) {
      const previousCreations = structuredClone(creations), previousEvents = structuredClone(events), previousReceipts = structuredClone(receipts);
      const previousCreditAccounts = structuredClone(creditAccounts);
      try { return await operation(executor); }
      catch (error) {
        creations = previousCreations; events = previousEvents; receipts = previousReceipts; creditAccounts = previousCreditAccounts;
        throw error;
      }
    },
    readCreditAccounts() { return structuredClone([...creditAccounts.values()]); },
    async health() { throw new Error("Content fixture is not PostgreSQL health evidence"); },
    async close() { creations.clear(); events.clear(); receipts.clear(); creditAccounts.clear(); },
  };
}

async function withCurrentApi(run: (context: {
  client: ReturnType<typeof createMobileApiClient>;
  account: ReturnType<typeof createAccountSessionRepository>;
  commerce: ReturnType<typeof createCommerceRepository>;
  publications: ReturnType<typeof createOwnedContentRepository>;
  publicContent: ReturnType<typeof createPublicContentRepository>;
  switchAccount(): void;
  readCreditAccounts(): ContentCreditAccount[];
  responses: { path: string; status: number; key: string; replayed: string }[];
}) => Promise<void>): Promise<void> {
  const storage = contentStorageFixture();
  let activePrincipal = owner;
  const responses: { path: string; status: number; key: string; replayed: string }[] = [];
  const authenticate = async (request: IncomingMessage): Promise<IdentityPrincipal> => {
    const token = request.headers.authorization;
    if (token === `Bearer fixture-${owner.accountId}`) return owner;
    if (token === `Bearer fixture-${other.accountId}`) return other;
    throw Object.assign(new Error("Synthetic identity required"), { statusCode: 401, code: "AUTH_REQUIRED", expose: true });
  };
  const commerceStorage = createMemoryCommerceRepository({
    stores: [{ id: storeId, owner_id: other.accountId, name: "合同店铺", status: "active" }],
    products: [{ id: productId, store_id: storeId, name: "合同商品", base_price: 12, price_version: priceVersion, status: "active" }],
  });
  const routes = [
    createAccountRoutes({ service: createAccountService(createMemoryAccountRepository(),{ deletionAvailable:()=>true }), authenticate, readJsonBody, send }),
    createCommerceRoutes({ service: createCommerceService({
      ...commerceStorage,
      // The memory store omits the PostgreSQL product join. Supply raw joined
      // storage fields here; production publicCart still owns API serialization.
      async listCart(userId) {
        const snapshot = await commerceStorage.listCart(userId);
        return { ...snapshot, items: snapshot.items.map(item => ({ ...item,
          products: { id: productId, name: "合同商品", cover_url: null, base_price: 12, currency: "CNY", price_version: priceVersion },
        })) };
      },
    }), authenticate, readJsonBody, send }),
    createContentCommunityRoutes({ service: createContentCommunityService(createPostgresContentRepository(storage)), authenticate,
      optionalAuthenticate: request => request.headers.authorization ? authenticate(request) : Promise.resolve(null), readJsonBody, send }),
  ];
  const runtime = createApiServer({
    port: 0, host: "127.0.0.1", nodeEnv: "test", rateLimitMax: 500, writeRateLimitMax: 500,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    hooks: { initializeRequestContext, send, sendError },
    async dispatch(req, res) {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      res.once("finish", () => responses.push({ path: url.pathname, status: res.statusCode,
        key: String(res.getHeader("X-Idempotency-Key") ?? ""), replayed: String(res.getHeader("X-Idempotency-Replayed") ?? "") }));
      for (const route of routes) if (await route({ req, res, url })) return;
      send(res, 404, { code: "ROUTE_NOT_FOUND", message: "No contract route" });
    },
  });
  try {
    await runtime.start();
    const address = runtime.server.address();
    if (!address || typeof address === "string") throw new Error("Missing isolated TCP listener");
    const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: `http://127.0.0.1:${address.port}`, timeoutMs: 2000 },
      metadata: { platform: "android", version: "current-api-contract" },
      sessionProvider: { readAccessSession: async () => ({ accessToken:`fixture-${activePrincipal.accountId}`,sessionBinding:activePrincipal.accountId }), recoverAccessSession: async () => null } });
    await run({ client, account: createAccountSessionRepository(client), commerce: createCommerceRepository(client),
      publications: createOwnedContentRepository(client), publicContent: createPublicContentRepository(client), responses,
      switchAccount() { activePrincipal = other; }, readCreditAccounts: () => storage.readCreditAccounts() });
  } finally {
    await runtime.shutdown();
    await storage.close();
  }
}

describe("current mobile/API payload contract (real routes, services, HTTP and serializers; synthetic storage/identity)", () => {
  it("returns structured 400 responses for invalid account versions over real loopback HTTP without mutating authority",async()=>{
    await withCurrentApi(async({client,account,responses})=>{
      const before=await account.verify();
      for(const version of [undefined,0,1.5,"1"]) {
        for(const kind of ["profile","preferences","cancel"] as const) {
          const key=randomUUID();
          await expect(client.request(kind==="cancel"?`/api/account/deletion/${randomUUID()}`:`/api/account/${kind}`,{
            method:kind==="cancel"?"DELETE":"PATCH",auth:"required",idempotencyKey:key,
            body:{expected_version:version,idempotency_key:key,display_name:"不应写入",bio:null,avatar_url:null,
              auto_save_creations:false,publish_public_by_default:false,personalized_recommendations:false,analytics_consent:true,discoverable_profile:false},
          })).rejects.toMatchObject({status:400,code:"ACCOUNT_VERSION_INVALID"});
        }
      }
      expect((await account.verify()).account).toEqual(before.account);
      expect(responses.filter(item=>item.status===400)).toHaveLength(12);
      expect(responses.filter(item=>item.status===400).every(item=>item.key==="")).toBe(true);
    });
  });
  it("verifies account profile/preferences receipts then authoritative GET, including replay and stale versions", async () => {
    await withCurrentApi(async ({ account, responses, switchAccount }) => {
      const before = await account.verify();
      const input = { displayName: "更新昵称", bio: "合成简介", avatarUrl: "", expectedVersion: before.account.profile.version, idempotencyKey: randomUUID() };
      const result = await account.updateProfile(input);
      expect(result).toMatchObject({ replayed: false, idempotencyKey: input.idempotencyKey,
        account: { profile: { displayName: input.displayName, version: 2 } } });
      expect(result.requestId).toBeTruthy();
      expect(result.mutationRequestId).toBeTruthy();
      expect(responses.slice(-2).map(item => item.path)).toEqual(["/api/account/profile", "/api/account"]);
      expect((await account.updateProfile(input)).replayed).toBe(true);
      await expect(account.updateProfile({ ...input, idempotencyKey: randomUUID() })).rejects.toMatchObject({ status: 409, code: "ACCOUNT_PROFILE_VERSION_CONFLICT" });
      await expect(account.updateProfile({ ...input, bio: "改变同键意图" })).rejects.toMatchObject({ status: 409, code: "ACCOUNT_IDEMPOTENCY_CONFLICT" });
      const preferences = { ...before.account.preferences, analyticsConsent: true, expectedVersion: 1, idempotencyKey: randomUUID() };
      expect((await account.updatePreferences(preferences)).account.preferences).toMatchObject({ version: 2, analyticsConsent: true });
      expect((await account.updatePreferences(preferences)).replayed).toBe(true);
      expect(responses.filter(item => item.key).every(item => item.status === 200)).toBe(true);
      switchAccount();
      expect((await account.verify()).account.profile).toMatchObject({ displayName: owner.displayName, version: 1 });
    });
  });

  it("crosses address/cart serializers, checkout intent, pending-order replay and authority recovery", async () => {
    await withCurrentApi(async ({ commerce, responses, switchAccount }) => {
      const addressKey = randomUUID();
      const address = await commerce.createAddress(addressInput, addressKey);
      expect((await commerce.createAddress(addressInput, addressKey)).id).toBe(address.id);
      expect((await commerce.listAddresses())[0]).toMatchObject({ id: address.id, isDefault: true });
      const changed = await commerce.updateAddress(address.id, { ...addressInput, detail: "合成地址 2 号" }, address.updatedAt, randomUUID());
      expect((await commerce.listAddresses())[0]?.detail).toBe(changed.detail);
      const cartKey = randomUUID(), cartInput = { productId, variantId: null, quantity: 2, customization: {} };
      const line = await commerce.addCartItem(cartInput, cartKey);
      expect((await commerce.addCartItem(cartInput, cartKey)).id).toBe(line.id);
      await commerce.updateCartItem(line.id, { quantity: 3, customization: {} }, line.updatedAt, randomUUID());
      const snapshot = await commerce.listCartSnapshot();
      expect(snapshot.items[0]).toMatchObject({ quantity: 3, product: { name: "合同商品", basePrice: 12 } });
      const checkout: CommerceCheckoutInput = { addressId: address.id, expectedCartVersion: snapshot.version,
        items: [{ productId, variantId: null, quantity: 3, expectedPriceVersion: priceVersion, customization: {} }] };
      expect((await commerce.preflightWithMetadata(checkout)).preflight).toMatchObject({ ready: true, total: 36, cartVersion: snapshot.version });
      const key = randomUUID(), session = randomUUID();
      expect((await commerce.prepareOrderSubmissionIntent(checkout, session, key)).replayed).toBe(false);
      expect((await commerce.prepareOrderSubmissionIntent(checkout, session, key)).replayed).toBe(true);
      expect(await commerce.getCurrentOrderSubmissionIntent(session)).toMatchObject({ idempotencyKey: key, status: "prepared" });
      await expect(commerce.commitOrderSubmissionIntent(key, randomUUID())).rejects.toMatchObject({ status: 404, code: "CHECKOUT_SUBMISSION_INTENT_NOT_FOUND" });
      expect(await commerce.getCurrentOrderSubmissionIntent(session)).toMatchObject({ status: "prepared" });
      const committed = await commerce.commitOrderSubmissionIntent(key, session);
      expect(committed.order).toMatchObject({ status: "pending_payment", paymentStatus: "unpaid", total: 36 });
      expect((await commerce.commitOrderSubmissionIntent(key, session)).replayed).toBe(true);
      const authority = await commerce.getOrderByIdempotencyKeyWithMetadata(key);
      expect(authority.order.id).toBe(committed.order.id);
      expect(authority.requestId).toBeTruthy();
      expect((await commerce.listOrderPage({ limit: 1 })).items[0]?.id).toBe(committed.order.id);
      expect((await commerce.getOrder(committed.order.id)).id).toBe(committed.order.id);
      expect(await commerce.listCart()).toEqual([]);
      await commerce.consumeOrderSubmissionIntent(key, session);
      expect(await commerce.getCurrentOrderSubmissionIntent(session)).toBeNull();
      expect(responses.filter(item => item.path.endsWith("/commit")).map(item => [item.status, item.replayed])).toEqual([[404, ""], [201, "false"], [200, "true"]]);
      switchAccount();
      expect(await commerce.listAddresses()).toEqual([]);
      expect((await commerce.listOrderPage()).items).toEqual([]);
      await expect(commerce.getOrder(committed.order.id)).rejects.toMatchObject({ status: 404, code: "ORDER_NOT_FOUND" });
    });
  });

  it("uses real PostgreSQL content serializers for draft 201 replay, publication 200 and authoritative public/owned GET", async () => {
    await withCurrentApi(async ({ publications, publicContent, responses, switchAccount, readCreditAccounts }) => {
      expect(readCreditAccounts()).toEqual([]);
      const key = randomUUID(), draftInput = { title: "本地合同草稿", body: "用于跨端序列化验证的合成说明" };
      const draft = await publications.createDraft(draftInput, key);
      expect(draft).toMatchObject({ replayed: false, publication: { kind: "design", publicationStatus: "draft", publicationVersion: 0 } });
      const provisionedAccounts = readCreditAccounts();
      expect(provisionedAccounts).toMatchObject([{ user_id: owner.accountId, available_credits: 100, reserved_credits: 0, lifetime_charged_credits: 0, plan_key: "starter" }]);
      expect((await publications.createDraft(draftInput, key)).replayed).toBe(true);
      expect(readCreditAccounts()).toEqual(provisionedAccounts);
      expect(responses.filter(item => item.path === "/api/creations").map(item => [item.status, item.replayed])).toEqual([[201, "false"], [201, "true"]]);
      await expect(publications.createDraft({ ...draftInput, title: "同键改变" }, key)).rejects.toMatchObject({ status: 409, code: "CONTENT_DRAFT_IDEMPOTENCY_CONFLICT" });
      expect((await publications.getPublication(draft.publication.id)).value).toMatchObject({ title: draftInput.title, body: draftInput.body });
      await expect(publicContent.getContentAuthority(draft.publication.id)).rejects.toMatchObject({ status: 404, code: "PUBLIC_CONTENT_NOT_FOUND" });
      const publishKey = randomUUID(), publishInput = { creationId: draft.publication.id, expectedVersion: 0, kind: "product" as const, ...draftInput };
      expect((await publications.publish(publishInput, publishKey)).publication).toMatchObject({ publicationStatus: "published", publicationVersion: 1 });
      expect((await publications.publish(publishInput, publishKey)).replayed).toBe(true);
      expect((await publicContent.getContentAuthority(draft.publication.id)).value).toMatchObject({ id: draft.publication.id, kind: "product", title: draftInput.title });
      expect((await publications.listPublicationPage({ limit: 1 })).value.items[0]?.id).toBe(draft.publication.id);
      await expect(publications.publish(publishInput, randomUUID())).rejects.toMatchObject({ status: 409, code: "CONTENT_PUBLICATION_VERSION_CONFLICT" });
      const withdrawal = { creationId: draft.publication.id, expectedVersion: 1, reason: "合同验证撤回" }, withdrawKey = randomUUID();
      expect((await publications.withdraw(withdrawal, withdrawKey)).publication).toMatchObject({ publicationStatus: "deleted", publicationVersion: 2, visibility: "private" });
      expect((await publications.withdraw(withdrawal, withdrawKey)).replayed).toBe(true);
      expect((await publications.getPublication(draft.publication.id)).value.publicationStatus).toBe("deleted");
      await expect(publicContent.getContent(draft.publication.id)).rejects.toMatchObject({ status: 404, code: "PUBLIC_CONTENT_NOT_FOUND" });
      // Repeated identity admission must preserve the same quota row and expiry.
      expect(readCreditAccounts()).toEqual(provisionedAccounts);
      switchAccount();
      await expect(publications.getPublication(draft.publication.id)).rejects.toMatchObject({ status: 404, code: "CREATION_NOT_FOUND" });
      const cursor = encodeOwnedPublicationCursor("2026-09-05T00:00:00.123456Z", draft.publication.id, owner.accountId);
      await expect(publications.listPublicationPage({ cursor })).rejects.toMatchObject({ status: 400, code: "CONTENT_PUBLICATION_CURSOR_ACCOUNT_MISMATCH" });
      expect(readCreditAccounts().map(item => item.user_id)).toEqual([owner.accountId, other.accountId]);
      expect(readCreditAccounts().find(item => item.user_id === owner.accountId)).toEqual(provisionedAccounts[0]);
    });
  });

  it("fails closed on mismatched intent headers, legacy checkout shape and wrong submission scope through real routes", async () => {
    await withCurrentApi(async ({ client, commerce }) => {
      const key = randomUUID();
      await expect(client.request("/api/account/profile", { method: "PATCH", auth: "required", idempotencyKey: key,
        body: { idempotency_key: randomUUID(), expected_version: 1, display_name: "合同昵称" } })).rejects.toMatchObject({ status: 400, code: "ACCOUNT_IDEMPOTENCY_KEY_MISMATCH" });
      await expect(client.request("/api/creations", { method: "POST", auth: "required", idempotencyKey: key,
        body: { idempotency_key: randomUUID(), title: "草稿", payload: {} } })).rejects.toMatchObject({ status: 400, code: "CONTENT_IDEMPOTENCY_KEY_MISMATCH" });
      await expect(client.request("/api/orders/preflight", { method: "POST", auth: "required", replayPolicy: "safe-read",
        body: { items: [{ product_id: productId, quantity: 1, expected_price_version: priceVersion, customization: {} }], addressId: randomUUID() } })).rejects.toMatchObject({ status: 400, code: "INVALID_RESOURCE_ID" });
      await expect(commerce.commitOrderSubmissionIntent(key, randomUUID())).rejects.toMatchObject({ status: 404, code: "CHECKOUT_SUBMISSION_INTENT_NOT_FOUND" });
      await expect(client.request(`/api/orders/submission-intents/${key}/commit`, { method: "POST", auth: "required", idempotencyKey: randomUUID(),
        body: { session_binding_id: randomUUID() } })).rejects.toMatchObject({ status: 400, code: "CHECKOUT_SUBMISSION_INTENT_KEY_MISMATCH" });
    });
  });
});
