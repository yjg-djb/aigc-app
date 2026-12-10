import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  DEFAULT_STORE_LINK_POLICY,
  evaluateLinkEligibility,
  parseConsumerLinkRequestInput,
  parseProductIdsList,
  parseProductLinkOverride,
  parseStoreLinkPolicy,
  parseStoreLinkReviewInput,
  parseStoreUnlinkInput,
  resolveEffectiveProductLinkPolicy,
} from "../../server/context/product-link-governance.ts";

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
});
