import { describe, expect, it } from "vitest";
import {
  TRUST_DEFAULT_UNVERIFIED_AI_MONTHLY_LIMIT,
  TRUST_DEFAULT_VERIFIED_AI_MONTHLY_LIMIT,
  TRUST_RISK_LIMITS,
  evaluateAfterSaleFastRefundRisk,
  evaluateReviewRisk,
  hashChineseIdNumber,
  manualReviewIdentityProvider,
  maskChineseIdNumber,
  maskChineseName,
  maskCreditCode,
  normalizeCreatorCertificationInput,
  normalizeStoreRenewalInput,
  normalizeTrustAiQuotaUpdate,
  normalizeUserRiskControlInput,
  resolveIdentityVerificationProvider,
  validateChineseIdNumber,
  validateChineseRealName,
  validateTrustPrivateImage,
  validateUnifiedSocialCreditCode,
} from "../../server/context/trust-governance";
import { normalizeStoreApplication } from "../../server/context/merchant-catalog";
import { managementAccountId } from "../../server/context/management-account";
import { permissionsFor } from "../../server/context/platform-governance";
import { createStoreOnboardingService } from "../../server/orchestration/store-onboarding-service";

function buildValidChineseId(prefix17: string): string {
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const checkChars = "10X98765432";
  let sum = 0;
  for (let i = 0; i < 17; i += 1) sum += Number(prefix17[i]) * weights[i]!;
  return `${prefix17}${checkChars[sum % 11]}`;
}

function buildValidUscc(prefix17: string): string {
  const charset = "0123456789ABCDEFGHJKLMNPQRTUWXY";
  const weights = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28];
  let sum = 0;
  for (let i = 0; i < 17; i += 1) sum += charset.indexOf(prefix17[i]!) * weights[i]!;
  return `${prefix17}${charset[(31 - (sum % 31)) % 31]}`;
}

describe("trust-governance domain core", () => {
  const validId = buildValidChineseId("44030519950615001");
  const validUscc = buildValidUscc("91440300MA5D12345");
  const sampleUuid = "11111111-1111-4111-8111-111111111111";

  it("validates GB 11643 Chinese IDs, masks PII, and produces deterministic salted hashes", () => {
    const res = validateChineseIdNumber(validId, new Date("2026-12-10T00:00:00Z"));
    expect(res.normalized).toBe(validId);
    expect(res.birthDate).toBe("1995-06-15");
    expect(res.masked).toBe(`4403**********${validId.slice(-4)}`);
    expect(maskChineseIdNumber(validId)).toBe(res.masked);

    expect(validateChineseRealName("张伟").masked).toBe("张*");
    expect(validateChineseRealName("欧阳娜娜").masked).toBe("欧**娜");
    expect(maskChineseName("李明轩")).toBe("李*轩");

    const h1 = hashChineseIdNumber(validId, "salt-a");
    const h2 = hashChineseIdNumber(validId.toLowerCase(), "salt-a");
    const h3 = hashChineseIdNumber(validId, "salt-b");
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);

    // Bad checksum
    const badCheck = `${validId.slice(0, 17)}${validId[17] === "0" ? "1" : "0"}`;
    expect(() => validateChineseIdNumber(badCheck, new Date("2026-12-10T00:00:00Z"))).toThrow(/校验位/);
    // Invalid province
    expect(() => validateChineseIdNumber(buildValidChineseId("99030519950615001"), new Date("2026-12-10T00:00:00Z"))).toThrow(/行政区划/);
    // Invalid date (Feb 30)
    expect(() => validateChineseIdNumber(buildValidChineseId("44030519950230001"), new Date("2026-12-10T00:00:00Z"))).toThrow(/出生日期/);
    // Underage (< 14)
    expect(() => validateChineseIdNumber(buildValidChineseId("44030520180615001"), new Date("2026-12-10T00:00:00Z"))).toThrow(/14 周岁/);
  });

  it("validates GB 32100 Unified Social Credit Codes and masks middle segment", () => {
    const res = validateUnifiedSocialCreditCode(validUscc);
    expect(res.normalized).toBe(validUscc);
    expect(res.masked).toBe(`914403********${validUscc.slice(-4)}`);
    expect(maskCreditCode(validUscc)).toBe(res.masked);

    const wrongCheck = `${validUscc.slice(0, 17)}${validUscc[17] === "0" ? "1" : "0"}`;
    expect(() => validateUnifiedSocialCreditCode(wrongCheck)).toThrow(/校验位/);
    expect(() => validateUnifiedSocialCreditCode("INVALID-123")).toThrow(/18 位统一社会信用代码/);
  });

  it("validates private credential images by magic bytes and rejects forged headers", () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2]);
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1]);
    const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 20, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20, 1, 2]);

    expect(validateTrustPrivateImage("id-front.png", "image/png", pngBytes).contentType).toBe("image/png");
    expect(validateTrustPrivateImage("id-back.jpg", "image/jpeg", jpegBytes).contentType).toBe("image/jpeg");
    expect(validateTrustPrivateImage("license.webp", "image/webp", webpBytes).contentType).toBe("image/webp");

    // Forged content-type mismatch
    expect(() => validateTrustPrivateImage("fake.png", "image/png", jpegBytes)).toThrow(/仅支持有效/);
    // Plain text pretending to be JPEG
    expect(() => validateTrustPrivateImage("text.jpg", "image/jpeg", new TextEncoder().encode("<html>not an image at all</html>"))).toThrow(/仅支持有效/);
    // Too small
    expect(() => validateTrustPrivateImage("tiny.png", "image/png", new Uint8Array([1, 2, 3]))).toThrow(/16 字节/);
  });

  it("enforces default 10/30 AI monthly limits and validates dynamic admin updates", () => {
    expect(TRUST_DEFAULT_UNVERIFIED_AI_MONTHLY_LIMIT).toBe(10);
    expect(TRUST_DEFAULT_VERIFIED_AI_MONTHLY_LIMIT).toBe(30);

    const normalized = normalizeTrustAiQuotaUpdate(
      {
        unverified_monthly_limit: 12,
        verified_monthly_limit: 40,
        expected_version: 1,
        reason: "暑期活动提升实名用户免费额度",
        idempotency_key: sampleUuid,
      },
      sampleUuid,
    );
    expect(normalized).toMatchObject({ unverified_monthly_limit: 12, verified_monthly_limit: 40, expected_version: 1 });

    // Verified cannot be lower than unverified
    expect(() =>
      normalizeTrustAiQuotaUpdate({
        unverified_monthly_limit: 20,
        verified_monthly_limit: 10,
        expected_version: 1,
        reason: "错误倒挂配置",
        idempotency_key: sampleUuid,
      }),
    ).toThrow(/不能低于未实名/);

    // Header/body idempotency mismatch
    expect(() =>
      normalizeTrustAiQuotaUpdate(
        {
          unverified_monthly_limit: 10,
          verified_monthly_limit: 30,
          expected_version: 1,
          reason: "正常变更说明",
          idempotency_key: sampleUuid,
        },
        "22222222-2222-4222-8222-222222222222",
      ),
    ).toThrow(/幂等键不一致/);
  });

  it("normalizes creator certifications, store renewals, store onboarding, and user risk controls", () => {
    const creator = normalizeCreatorCertificationInput({
      display_title: "独立首饰设计师",
      bio: "专注银饰与 3D 打印定制首饰设计超过五年，支持来图共创。",
      specialties: ["珠宝饰品", "3D 打印", "珠宝饰品"],
      portfolio_note: "代表作包含极简几何系列",
    });
    expect(creator.specialties).toEqual(["珠宝饰品", "3D 打印"]);

    const renewal = normalizeStoreRenewalInput({
      entity_type: "sole_proprietor",
      entity_name: "深圳南山日常衣橱定制工作室",
      credit_code: validUscc,
      legal_rep_name: "陈思远",
      license_file_id: sampleUuid,
      requested_expires_at: "2029-12-31T15:59:59.000Z",
      note: "年报换照续期",
    });
    expect(renewal.credit_code).toBe(validUscc);

    const risk = normalizeUserRiskControlInput(
      {
        restrict_review_direct: true,
        restrict_fast_refund: false,
        restrict_checkout: false,
        risk_note: "疑似同号码刷评价",
        expected_version: 2,
        reason: "核实同一收货号码短期密集刷评",
        idempotency_key: sampleUuid,
      },
      sampleUuid,
    );
    expect(risk.restrict_review_direct).toBe(true);

    // Store onboarding accepts sole_proprietor + optional GB 32100 USCC, AND keeps legacy individual compatible
    const appNew = normalizeStoreApplication({
      name: "极光定制工坊",
      store_type: "merchant",
      description: "专注原创潮牌卫衣与小批量数码直喷定制",
      entity_type: "sole_proprietor",
      entity_name: "深圳极光定制工作室",
      contact_name: "林晓",
      contact_phone: "13800138000",
      product_categories: ["服装鞋帽"],
      credit_code: validUscc,
      legal_rep_name: "林晓",
      license_file_id: sampleUuid,
      accept_agreement: true,
    });
    expect(appNew.application.entity_type).toBe("sole_proprietor");
    expect(appNew.application.credit_code).toBe(validUscc);

    const appLegacy = normalizeStoreApplication({
      name: "兼容回归测试店",
      store_type: "merchant",
      description: "兼容历史入驻自动化回归脚本",
      entity_type: "individual",
      entity_name: "测试个体",
      contact_name: "回归联系人",
      contact_phone: "13900139000",
      product_categories: ["礼物定制"],
      accept_agreement: true,
    });
    expect(appLegacy.application.entity_type).toBe("individual");
  });

  it("evaluates generous anti-abuse review and after-sale rules without harming ordinary shoppers", () => {
    expect(TRUST_RISK_LIMITS.maxPendingPaymentOrders).toBe(5);
    expect(TRUST_RISK_LIMITS.cancelCooldownThreshold).toBe(8);

    // Ordinary shopper: passes review directly and retains fast refund
    expect(
      evaluateReviewRisk({
        paidAmountYuan: 199,
        samePhoneStoreReviews7d: 2,
        accountAgeDays: 1,
        isVerifiedL2: false,
        rating: 5,
        adminRestrictReviewDirect: false,
      }),
    ).toEqual({ requireModeration: false, reasons: [] });

    // Soft-routed review signals
    expect(
      evaluateReviewRisk({
        paidAmountYuan: 0.1,
        samePhoneStoreReviews7d: 0,
        accountAgeDays: 30,
        isVerifiedL2: true,
        rating: 5,
        adminRestrictReviewDirect: false,
      }).reasons,
    ).toContain("ultra_low_amount");

    expect(
      evaluateReviewRisk({
        paidAmountYuan: 199,
        samePhoneStoreReviews7d: 5,
        accountAgeDays: 30,
        isVerifiedL2: true,
        rating: 5,
        adminRestrictReviewDirect: false,
      }).reasons,
    ).toContain("same_phone_high_frequency");

    expect(
      evaluateReviewRisk({
        paidAmountYuan: 199,
        samePhoneStoreReviews7d: 0,
        accountAgeDays: 1,
        isVerifiedL2: false,
        rating: 1,
        adminRestrictReviewDirect: false,
      }).reasons,
    ).toContain("new_unverified_low_rating");

    // Verified L2 new account leaving a low rating is NOT flagged as new_unverified_low_rating
    expect(
      evaluateReviewRisk({
        paidAmountYuan: 199,
        samePhoneStoreReviews7d: 0,
        accountAgeDays: 1,
        isVerifiedL2: true,
        rating: 1,
        adminRestrictReviewDirect: false,
      }).requireModeration,
    ).toBe(false);

    // Ordinary buyer with 2 refunds out of 2 orders (< 5 threshold) keeps fast refund
    expect(
      evaluateAfterSaleFastRefundRisk({ afterSales30d: 2, orders30d: 2, adminRestrictFastRefund: false }),
    ).toEqual({ disableFastRefund: false, reasons: [] });

    // High-frequency abuser (>= 5 after-sales, >= 5 orders, >= 60% ratio) loses fast auto-refund
    expect(
      evaluateAfterSaleFastRefundRisk({ afterSales30d: 5, orders30d: 6, adminRestrictFastRefund: false }),
    ).toEqual({ disableFastRefund: true, reasons: ["high_frequency_after_sale_rate"] });

    // Admin explicit restriction
    expect(
      evaluateAfterSaleFastRefundRisk({ afterSales30d: 0, orders30d: 1, adminRestrictFastRefund: true }),
    ).toEqual({ disableFastRefund: true, reasons: ["admin_fast_refund_restriction"] });
  });

  it("provides pluggable manual_review default identity provider", async () => {
    const provider = resolveIdentityVerificationProvider({});
    expect(provider.name).toBe("manual_review");
    expect(provider).toBe(manualReviewIdentityProvider);
    const outcome = await provider.verify({ userId: sampleUuid, realName: "张伟", idNumber: validId });
    expect(outcome).toEqual({ provider: "manual_review", decision: "pending", providerRef: null, reason: null });
  });

  it("isolates platform trust read/review permissions from ai_operator and auditor raw-PII review", () => {
    const superPerms = permissionsFor(["super_admin"]);
    const auditorPerms = permissionsFor(["auditor"]);
    const aiPerms = permissionsFor(["ai_operator"]);

    expect(superPerms).toContain("*");
    expect(auditorPerms).toContain("platform.trust.read");
    expect(auditorPerms).not.toContain("platform.trust.review");
    expect(aiPerms).not.toContain("platform.trust.read");
    expect(aiPerms).not.toContain("platform.trust.review");
  });

  it("accepts UUIDv7 and rejects Nil UUID in trust governance inputs", () => {
    const uuidV7 = "01941234-5678-7abc-8def-1234567890ab";
    const nilUuid = "00000000-0000-0000-0000-000000000000";
    expect(
      normalizeTrustAiQuotaUpdate(
        { unverified_monthly_limit: 10, verified_monthly_limit: 30, expected_version: 1, reason: "UUIDv7 兼容性检查", idempotency_key: uuidV7 },
        uuidV7,
      ).idempotency_key,
    ).toBe(uuidV7);
    expect(() =>
      normalizeTrustAiQuotaUpdate(
        { unverified_monthly_limit: 10, verified_monthly_limit: 30, expected_version: 1, reason: "非法 Nil UUID", idempotency_key: nilUuid },
        nilUuid,
      ),
    ).toThrow(/幂等键/u);
  });

  it("allows credit_code, legal_rep_name, and license_file_id through store-onboarding-service allowlist", async () => {
    let submitted: unknown = null;
    const service = createStoreOnboardingService({
      read: async () => ({ authorized: false, store: null, revision: null }),
      submit: async (_principal, app) => {
        submitted = app;
        return { authorized: false, store: null, revision: null };
      },
    });
    const storeIssuer = "https://audit.invalid/store";
    const principal = {
      accountId: managementAccountId("store", storeIssuer, sampleUuid),
      subject: sampleUuid,
      issuer: storeIssuer,
      email: null,
      displayName: "测试商家",
      avatarUrl: null,
      role: "merchant" as const,
      accountDomain: "store" as const,
      assuranceLevel: "aal2" as const,
      authenticationMethods: [] as const,
    };
    await service.submit(
      principal,
      {
        name: "星河定制工坊",
        store_type: "merchant",
        description: "专业定制数码印花与个性服饰工坊",
        entity_type: "sole_proprietor",
        entity_name: "深圳星河定制工作室",
        credit_code: validUscc,
        legal_rep_name: "陈星河",
        license_file_id: sampleUuid,
        contact_name: "陈星河",
        contact_phone: "13800138000",
        product_categories: ["服装鞋帽"],
        accept_agreement: true,
        expected_revision: null,
      },
      sampleUuid,
    );
    expect(submitted).toMatchObject({
      application: {
        credit_code: validUscc,
        legal_rep_name: "陈星河",
        license_file_id: sampleUuid,
      },
    });
  });
});
