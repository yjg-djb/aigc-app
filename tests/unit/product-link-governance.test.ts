import { describe, expect, it, vi } from "vitest";
import {
  assertConsumerCanLinkProducts,
} from "../../server/storage/postgres/product-link-governance-guards.ts";
import { randomUUID } from "node:crypto";
import {
  DEFAULT_STORE_LINK_POLICY,
  clampProductLinkPageLimit,
  decodeProductLinkCursor,
  encodeProductLinkCursor,
  evaluateLinkEligibility,
  normalizeProductLinkSearchQuery,
  parseConsumerLinkRequestInput,
  parseProductIdsList,
  parseProductLinkOverride,
  parseStoreLinkPolicy,
  parseStoreLinkReviewInput,
  parseStoreUnlinkInput,
  resolveEffectiveProductLinkPolicy,
  type ProductLinkGovernanceRepository,
} from "../../server/context/product-link-governance.ts";
import { createProductLinkGovernanceService } from "../../server/orchestration/product-link-governance-service.ts";

describe("product link governance domain rules", () => {
  it("defaults store policy to Option A (buyers_and_authorized) and resolves per-product overrides", () => {
    expect(DEFAULT_STORE_LINK_POLICY).toBe("buyers_and_authorized");
    expect(resolveEffectiveProductLinkPolicy("buyers_and_authorized", "inherit")).toBe("buyers_and_authorized");
    expect(resolveEffectiveProductLinkPolicy("open", "authorized_only")).toBe("authorized_only");
    expect(resolveEffectiveProductLinkPolicy("open", "disabled")).toBe("disabled");
  });

  it("enforces Option A (buyers_and_authorized): allows store members, verified buyers, and approved creators; blocks strangers", () => {
    const base = {
      productAvailable: true,
      storeDefaultPolicy: "buyers_and_authorized" as const,
      productOverride: "inherit" as const,
      isStoreMember: false,
      hasApprovedAuthorization: false,
      isVerifiedBuyer: false,
    };

    expect(evaluateLinkEligibility(base)).toEqual({
      canLink: false,
      reason: "requires_authorization",
      effectivePolicy: "buyers_and_authorized",
      canRequestAuthorization: true,
    });
    expect(evaluateLinkEligibility({ ...base, isVerifiedBuyer: true })).toMatchObject({
      canLink: true,
      reason: "verified_buyer",
      canRequestAuthorization: false,
    });
    expect(evaluateLinkEligibility({ ...base, hasApprovedAuthorization: true })).toMatchObject({
      canLink: true,
      reason: "authorized",
      canRequestAuthorization: false,
    });
    expect(evaluateLinkEligibility({ ...base, isStoreMember: true })).toMatchObject({
      canLink: true,
      reason: "store_owner_or_staff",
      canRequestAuthorization: false,
    });
  });

  it("enforces authorized_only, open, and disabled overrides accurately", () => {
    const buyer = {
      productAvailable: true,
      storeDefaultPolicy: "authorized_only" as const,
      productOverride: "inherit" as const,
      isStoreMember: false,
      hasApprovedAuthorization: false,
      isVerifiedBuyer: true,
    };
    expect(evaluateLinkEligibility(buyer)).toMatchObject({
      canLink: false,
      reason: "requires_authorization",
      effectivePolicy: "authorized_only",
      canRequestAuthorization: true,
    });

    expect(evaluateLinkEligibility({ ...buyer, productOverride: "open", isVerifiedBuyer: false })).toMatchObject({
      canLink: true,
      reason: "open_policy",
      effectivePolicy: "open",
    });

    expect(evaluateLinkEligibility({ ...buyer, productOverride: "disabled", hasApprovedAuthorization: true })).toMatchObject({
      canLink: false,
      reason: "product_disabled",
      effectivePolicy: "disabled",
      canRequestAuthorization: false,
    });

    expect(evaluateLinkEligibility({ ...buyer, productOverride: "disabled", isStoreMember: true })).toMatchObject({
      canLink: true,
      reason: "store_owner_or_staff",
      effectivePolicy: "disabled",
    });

    expect(evaluateLinkEligibility({ ...buyer, productAvailable: false, isStoreMember: true })).toMatchObject({
      canLink: false,
      reason: "product_unavailable",
      canRequestAuthorization: false,
    });
  });

  it("validates policy, request, review, and unlink inputs strictly", () => {
    const storeId = randomUUID();
    const productId = randomUUID();
    const idem = randomUUID();

    expect(parseStoreLinkPolicy({ default_policy: "authorized_only" })).toEqual({ defaultPolicy: "authorized_only" });
    expect(() => parseStoreLinkPolicy({ default_policy: "invalid" })).toThrowError(/无效/u);

    expect(parseProductLinkOverride({ policy: "disabled" })).toEqual({ policy: "disabled" });
    expect(() => parseProductLinkOverride({ policy: "unknown" })).toThrowError(/无效/u);

    expect(parseProductIdsList([productId, productId.toUpperCase()])).toEqual([productId.toLowerCase()]);
    expect(() => parseProductIdsList(["not-a-uuid"])).toThrowError(/商品编号格式无效/u);

    expect(parseConsumerLinkRequestInput({ store_id: storeId, product_id: productId, scope: "product", note: "合作推广" })).toEqual({
      storeId,
      productId,
      scope: "product",
      note: "合作推广",
    });
    expect(parseConsumerLinkRequestInput({ store_id: storeId, scope: "store", note: "" })).toEqual({
      storeId,
      productId: null,
      scope: "store",
      note: "",
    });
    expect(() => parseConsumerLinkRequestInput({ store_id: storeId, scope: "product" })).toThrowError(/必须指定商品编号/u);

    expect(parseStoreLinkReviewInput({ decision: "approve", expected_version: 1, expires_days: 90 }, idem)).toEqual({
      decision: "approve",
      reason: "",
      expiresDays: 90,
      expectedVersion: 1,
      idempotencyKey: idem,
    });
    expect(() => parseStoreLinkReviewInput({ decision: "reject", expected_version: 1, reason: "x" }, idem)).toThrowError(/至少 2 个字/u);
    expect(() => parseStoreLinkReviewInput({ decision: "revoke", expected_version: 1, reason: "合作到期" }, null)).toThrowError(/幂等键/u);

    expect(parseStoreUnlinkInput({ reason: "商品参数描述与实物不符" }, idem)).toEqual({
      reason: "商品参数描述与实物不符",
      idempotencyKey: idem,
    });
    expect(() => parseStoreUnlinkInput({ reason: "a" }, idem)).toThrowError(/2-300 字/u);

    // Nil UUID rejected while UUIDv7 is accepted
    const nilUuid = "00000000-0000-0000-0000-000000000000";
    const uuidV7 = "01941234-5678-7abc-8def-1234567890ab";
    expect(() => parseProductIdsList([nilUuid])).toThrowError(/商品编号格式无效/u);
    expect(parseProductIdsList([uuidV7])).toEqual([uuidV7]);
    expect(() => parseConsumerLinkRequestInput({ store_id: nilUuid, scope: "store" })).toThrowError(/店铺编号/u);
    expect(() => parseStoreLinkReviewInput({ decision: "approve", expected_version: 1, expires_days: 0 }, idem)).toThrowError(/1 到 1095/u);
    expect(() => parseStoreLinkReviewInput({ decision: "approve", expected_version: 1, expires_days: 1096 }, idem)).toThrowError(/1 到 1095/u);
    expect(parseStoreLinkReviewInput({ decision: "approve", expected_version: 1, expires_days: 1095 }, uuidV7).expiresDays).toBe(1095);
  });

  it("Item 06: assertConsumerCanLinkProducts fails closed on missing schema/function or missing item result while allowing 0-product publish", async () => {
    const userId = "11111111-1111-4111-8111-111111111111";
    const p1 = "22222222-2222-4222-8222-222222222221";
    const p2 = "22222222-2222-4222-8222-222222222222";
    const missingSchemaTx = {
      query: vi.fn(async () => ({ rows: [{ ok: false }] })),
    };

    // 0-product publish succeeds even when overlay tables are absent
    await expect(assertConsumerCanLinkProducts(missingSchemaTx as never, userId, [])).resolves.toBeUndefined();

    // Non-empty productIds fail closed with 503 when ordinary governance overlay is missing
    await expect(assertConsumerCanLinkProducts(missingSchemaTx as never, userId, [p1]))
      .rejects.toMatchObject({ statusCode: 503, code: "PRODUCT_LINK_GOVERNANCE_UNAVAILABLE" });

    // Restricted mode: missing ido_trust.consumer_linkability fails closed with 503
    const prevMode = process.env.WEB_CONSUMER_IDENTITY_SYNC;
    process.env.WEB_CONSUMER_IDENTITY_SYNC = "restricted-v1";
    try {
      await expect(assertConsumerCanLinkProducts(missingSchemaTx as never, userId, [p1]))
        .rejects.toMatchObject({ statusCode: 503, code: "PRODUCT_LINK_GOVERNANCE_UNAVAILABLE" });

      // Partial/missing result for one of two deduplicated products fails closed with 503
      const partialResultTx = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes("to_regprocedure")) return { rows: [{ ok: true }] };
          if (sql.includes("set_config")) return { rows: [] };
          return {
            rows: [{
              items: [{
                product_id: p1,
                store_id: "33333333-3333-4333-8333-333333333331",
                store_name: "测试店",
                product_name: "商品A",
                effective_policy: "buyers_and_authorized",
                can_link: true,
                reason: "verified_buyer",
                can_request_authorization: false,
                auth_status: null,
                is_verified_buyer: true,
                is_store_member: false,
              }],
            }],
          };
        }),
      };
      await expect(assertConsumerCanLinkProducts(partialResultTx as never, userId, [p1, p2, p1]))
        .rejects.toMatchObject({ statusCode: 503, code: "PRODUCT_LINK_GOVERNANCE_UNAVAILABLE" });

      // One allowed + one unauthorized rejects entire publish with 403
      const mixedResultTx = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes("to_regprocedure")) return { rows: [{ ok: true }] };
          if (sql.includes("set_config")) return { rows: [] };
          return {
            rows: [{
              items: [
                { product_id: p1, store_id: "33333333-3333-4333-8333-333333333331", store_name: "店A", product_name: "商品A", effective_policy: "buyers_and_authorized", can_link: true, reason: "verified_buyer", can_request_authorization: false, auth_status: null, is_verified_buyer: true, is_store_member: false },
                { product_id: p2, store_id: "33333333-3333-4333-8333-333333333332", store_name: "店B", product_name: "商品B", effective_policy: "buyers_and_authorized", can_link: false, reason: "authorization_required", can_request_authorization: true, auth_status: null, is_verified_buyer: false, is_store_member: false },
              ],
            }],
          };
        }),
      };
      await expect(assertConsumerCanLinkProducts(mixedResultTx as never, userId, [p1, p2]))
        .rejects.toMatchObject({ statusCode: 403, code: "PRODUCT_LINK_UNAUTHORIZED" });
    } finally {
      if (prevMode === undefined) delete process.env.WEB_CONSUMER_IDENTITY_SYNC;
      else process.env.WEB_CONSUMER_IDENTITY_SYNC = prevMode;
    }
  });

  it("Item 07: encodes/decodes stable microsecond keyset cursors (including NULL published_at) and forwards pagination + search params", async () => {
    const id = randomUUID();
    const cursor = encodeProductLinkCursor({ at: "2026-12-10T08:00:00.123456Z", id });
    expect(decodeProductLinkCursor(cursor)).toEqual({ at: "2026-12-10T08:00:00.123456Z", id });

    const nullCursor = encodeProductLinkCursor({ at: null, id });
    expect(decodeProductLinkCursor(nullCursor, { allowNullAt: true })).toEqual({ at: null, id });
    expect(() => decodeProductLinkCursor(nullCursor, { allowNullAt: false })).toThrow(/分页游标格式无效/);
    expect(() => decodeProductLinkCursor("not-valid-base64-cursor!!!")).toThrow(/分页游标格式无效/);

    expect(clampProductLinkPageLimit("250", 50)).toBe(100);
    expect(clampProductLinkPageLimit("0", 50)).toBe(50);
    expect(clampProductLinkPageLimit("20", 50)).toBe(20);
    expect(normalizeProductLinkSearchQuery("  极光  ")).toBe("极光");

    const listStoreLinkAuthorizations = vi.fn(async () => ({ items: [], next_cursor: null, has_more: false }));
    const listStoreLinkedCreations = vi.fn(async () => ({ items: [], next_cursor: null, has_more: false }));
    const service = createProductLinkGovernanceService({
      listStoreLinkAuthorizations,
      listStoreLinkedCreations,
    } as unknown as ProductLinkGovernanceRepository);
    const merchant = {
      accountId: randomUUID(),
      subject: randomUUID(),
      issuer: "https://audit.invalid/store",
      email: null,
      displayName: "测试店主",
      avatarUrl: null,
      role: "merchant" as const,
      accountDomain: "store" as const,
      assuranceLevel: "aal2" as const,
      authenticationMethods: [] as const,
    };

    await service.listStoreLinkAuthorizations(merchant, "approved", { q: "创作者101", limit: "50", cursor });
    expect(listStoreLinkAuthorizations).toHaveBeenCalledWith(merchant, {
      status: "approved",
      q: "创作者101",
      limit: 50,
      cursor: { at: "2026-12-10T08:00:00.123456Z", id },
    });

    await service.listStoreLinkedCreations(merchant, "50", { q: "第51篇作品", cursor: nullCursor });
    expect(listStoreLinkedCreations).toHaveBeenCalledWith(merchant, {
      q: "第51篇作品",
      limit: 50,
      cursor: { at: null, id },
    });
  });
});
