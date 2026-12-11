// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildAccountDeletionEraseUpgradeSql } from "../../server/storage/postgres/account-deletion-runtime-schema";
import {
  TRUST_DEFAULT_AUTO_DEGRADE_ZERO_ORDER_RISK,
  TRUST_DEFAULT_BUYER_AI_DAILY_LIMIT,
  TRUST_DEFAULT_BUYER_ALERT_USAGE_PERCENT,
  TRUST_DEFAULT_RISK_DEGRADED_DAILY_LIMIT,
  TRUST_DEFAULT_UNVERIFIED_AI_DAILY_LIMIT,
  TRUST_DEFAULT_UNVERIFIED_AI_MONTHLY_LIMIT,
  TRUST_DEFAULT_UNVERIFIED_ZERO_ORDER_REAL_NAME_THRESHOLD,
  TRUST_DEFAULT_VERIFIED_AI_DAILY_LIMIT,
  TRUST_DEFAULT_VERIFIED_AI_MONTHLY_LIMIT,
  TRUST_DEFAULT_VERIFIED_ZERO_ORDER_RISK_ALERT_THRESHOLD,
  TRUST_DEFAULT_VIP_AI_DAILY_LIMIT,
  TRUST_DEFAULT_ZERO_ORDER_WINDOW_DAYS,
  TRUST_ID_LEGACY_DEFAULT_SALT,
  TRUST_RISK_LIMITS,
  assertTrustConsentHeader,
  computeChineseIdHashBundle,
  defaultTrustAiQuotaSettings,
  evaluateAfterSaleFastRefundRisk,
  evaluateReviewRisk,
  evaluateUserAiQuotaPolicy,
  formatAiQuotaBlockMessage,
  hashChineseIdNumber,
  manualReviewIdentityProvider,
  maskChineseIdNumber,
  maskChineseName,
  maskCreditCode,
  normalizeCreatorCertificationInput,
  normalizeStoreRenewalInput,
  normalizeTrustAiQuotaAlertHandleInput,
  normalizeTrustAiQuotaUpdate,
  normalizeUserRiskControlInput,
  resolveIdentityVerificationProvider,
  resolveTrustIdHashConfig,
  validateChineseIdNumber,
  validateChineseRealName,
  validateTrustPrivateImage,
  validateUnifiedSocialCreditCode,
  type TrustGovernanceRepository,
} from "../../server/context/trust-governance";
import { createTrustGovernanceService } from "../../server/orchestration/trust-governance-service";
import { managementOperation } from "../../server/candidates/management-store-operations";
import { managementBookScope } from "../../server/candidates/management-book-reader";
import { recordConsumerAiQuotaAlerts, type ConsumerIdentityAiQuotaStatus } from "../../server/storage/postgres/trust-governance-guards";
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

    const keyA = "synthetic-hmac-key-a-for-unit-test-only-0001";
    const keyB = "synthetic-hmac-key-b-for-unit-test-only-0002";
    const h1 = hashChineseIdNumber(validId, { key: keyA, version: "v1" });
    const h2 = hashChineseIdNumber(validId.toLowerCase(), { key: keyA, version: "v1" });
    const h3 = hashChineseIdNumber(validId, { key: keyB, version: "v1" });
    const h4 = hashChineseIdNumber(validId, { key: keyA, version: "v2" });
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).not.toBe(h4);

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

  it("enforces default 15/30/50/100 4-tier daily AI limits, double zero-order thresholds, and validates dynamic admin updates", () => {
    expect(TRUST_DEFAULT_UNVERIFIED_AI_DAILY_LIMIT).toBe(15);
    expect(TRUST_DEFAULT_VERIFIED_AI_DAILY_LIMIT).toBe(30);
    expect(TRUST_DEFAULT_BUYER_AI_DAILY_LIMIT).toBe(50);
    expect(TRUST_DEFAULT_VIP_AI_DAILY_LIMIT).toBe(100);
    expect(TRUST_DEFAULT_ZERO_ORDER_WINDOW_DAYS).toBe(30);
    expect(TRUST_DEFAULT_UNVERIFIED_ZERO_ORDER_REAL_NAME_THRESHOLD).toBe(45);
    expect(TRUST_DEFAULT_VERIFIED_ZERO_ORDER_RISK_ALERT_THRESHOLD).toBe(150);
    expect(TRUST_DEFAULT_AUTO_DEGRADE_ZERO_ORDER_RISK).toBe(false);
    expect(TRUST_DEFAULT_RISK_DEGRADED_DAILY_LIMIT).toBe(5);
    expect(TRUST_DEFAULT_BUYER_ALERT_USAGE_PERCENT).toBe(80);
    // Legacy aliases remain synced with unverified/verified daily defaults
    expect(TRUST_DEFAULT_UNVERIFIED_AI_MONTHLY_LIMIT).toBe(15);
    expect(TRUST_DEFAULT_VERIFIED_AI_MONTHLY_LIMIT).toBe(30);

    const normalized = normalizeTrustAiQuotaUpdate(
      {
        unverified_daily_limit: 18,
        verified_daily_limit: 35,
        buyer_daily_limit: 60,
        vip_daily_limit: 120,
        zero_order_window_days: 30,
        unverified_zero_order_real_name_threshold: 45,
        verified_zero_order_risk_alert_threshold: 160,
        auto_degrade_zero_order_risk: false,
        risk_degraded_daily_limit: 5,
        buyer_alert_usage_percent: 80,
        expected_version: 1,
        reason: "提升定制用户每日免费体验额度",
        idempotency_key: sampleUuid,
      },
      sampleUuid,
    );
    expect(normalized).toMatchObject({
      unverified_daily_limit: 18,
      verified_daily_limit: 35,
      buyer_daily_limit: 60,
      vip_daily_limit: 120,
      unverified_monthly_limit: 18,
      verified_monthly_limit: 35,
      expected_version: 1,
    });

    // Verified cannot be lower than unverified
    expect(() =>
      normalizeTrustAiQuotaUpdate({
        unverified_daily_limit: 20,
        verified_daily_limit: 10,
        buyer_daily_limit: 50,
        vip_daily_limit: 100,
        expected_version: 1,
        reason: "错误倒挂配置",
        idempotency_key: sampleUuid,
      }),
    ).toThrow(/不能低于未实名/);

    // Buyer cannot be lower than verified; VIP cannot be lower than buyer
    expect(() =>
      normalizeTrustAiQuotaUpdate({
        unverified_daily_limit: 15,
        verified_daily_limit: 30,
        buyer_daily_limit: 25,
        vip_daily_limit: 100,
        expected_version: 1,
        reason: "错误倒挂配置",
        idempotency_key: sampleUuid,
      }),
    ).toThrow(/不能低于已实名/);

    expect(() =>
      normalizeTrustAiQuotaUpdate({
        unverified_daily_limit: 15,
        verified_daily_limit: 30,
        buyer_daily_limit: 50,
        vip_daily_limit: 40,
        expected_version: 1,
        reason: "错误倒挂配置",
        idempotency_key: sampleUuid,
      }),
    ).toThrow(/不能低于真实下单/);

    // Header/body idempotency mismatch
    expect(() =>
      normalizeTrustAiQuotaUpdate(
        {
          unverified_daily_limit: 15,
          verified_daily_limit: 30,
          expected_version: 1,
          reason: "正常变更说明",
          idempotency_key: sampleUuid,
        },
        "22222222-2222-4222-8222-222222222222",
      ),
    ).toThrow(/幂等键不一致/);
  });

  it("evaluates 4-tier daily quotas, zero-order real-name gating, verified risk alerts, and real-buyer boost prompts", () => {
    const settings = defaultTrustAiQuotaSettings();

    // 1. Fresh L1 unverified user: 15/day, no risk trigger
    const freshL1 = evaluateUserAiQuotaPolicy({
      settings,
      isL2: false,
      validPaidOrders: 0,
      paidAmountFen: 0,
      dailyUsed: 5,
      windowUsed: 20,
    });
    expect(freshL1.tier).toBe("unverified");
    expect(freshL1.daily_limit).toBe(15);
    expect(freshL1.daily_remaining).toBe(10);
    expect(freshL1.requires_real_name_for_quota).toBe(false);
    expect(freshL1.should_alert_zero_order_risk).toBe(false);

    // 2. Parameter 1: L1 unverified user with 0 paid orders reaching 45 generations -> blocked, requires real-name verification
    const blockedL1 = evaluateUserAiQuotaPolicy({
      settings,
      isL2: false,
      validPaidOrders: 0,
      paidAmountFen: 0,
      dailyUsed: 2,
      windowUsed: 45,
    });
    expect(blockedL1.requires_real_name_for_quota).toBe(true);
    expect(blockedL1.daily_remaining).toBe(0);
    expect(blockedL1.can_upgrade_by_real_name).toBe(true);
    expect(formatAiQuotaBlockMessage({ ...blockedL1, verified_daily_limit: 30 })).toContain("请先完成实名认证");

    // 3. Same user completes real-name verification -> unlocked to L2 30/day
    const upgradedL2 = evaluateUserAiQuotaPolicy({
      settings,
      isL2: true,
      validPaidOrders: 0,
      paidAmountFen: 0,
      dailyUsed: 2,
      windowUsed: 45,
    });
    expect(upgradedL2.tier).toBe("verified");
    expect(upgradedL2.daily_limit).toBe(30);
    expect(upgradedL2.daily_remaining).toBe(28);
    expect(upgradedL2.requires_real_name_for_quota).toBe(false);
    expect(upgradedL2.zero_order_risk_flagged).toBe(false);

    // 4. Parameter 2 (Option 2A default: auto_degrade=false): L2 0-order hits 150 -> alerts platform without cutting quota
    const flaggedL2 = evaluateUserAiQuotaPolicy({
      settings,
      isL2: true,
      validPaidOrders: 0,
      paidAmountFen: 0,
      dailyUsed: 10,
      windowUsed: 150,
    });
    expect(flaggedL2.zero_order_risk_flagged).toBe(true);
    expect(flaggedL2.should_alert_zero_order_risk).toBe(true);
    expect(flaggedL2.tier).toBe("verified");
    expect(flaggedL2.daily_limit).toBe(30);

    // 5. Parameter 2 with auto_degrade=true -> automatically caps to 5/day restricted tier
    const degradedL2 = evaluateUserAiQuotaPolicy({
      settings: { ...settings, auto_degrade_zero_order_risk: true },
      isL2: true,
      validPaidOrders: 0,
      paidAmountFen: 0,
      dailyUsed: 5,
      windowUsed: 150,
    });
    expect(degradedL2.tier).toBe("restricted");
    expect(degradedL2.risk_degraded).toBe(true);
    expect(degradedL2.daily_limit).toBe(5);
    expect(degradedL2.daily_remaining).toBe(0);

    // 6. Real buyer (>= 1 valid paid order) -> auto-promoted to L3 50/day, immune to zero-order risk, triggers platform boost alert at >= 80% (40/50)
    const realBuyer = evaluateUserAiQuotaPolicy({
      settings,
      isL2: false,
      validPaidOrders: 2,
      paidAmountFen: 39800,
      dailyUsed: 40,
      windowUsed: 220,
    });
    expect(realBuyer.tier).toBe("buyer");
    expect(realBuyer.daily_limit).toBe(50);
    expect(realBuyer.daily_remaining).toBe(10);
    expect(realBuyer.requires_real_name_for_quota).toBe(false);
    expect(realBuyer.zero_order_risk_flagged).toBe(false);
    expect(realBuyer.should_alert_buyer_boost).toBe(true);
    expect(formatAiQuotaBlockMessage({ ...realBuyer, daily_limit: 50 })).toContain("提示平台");

    // 7. Admin promotes buyer to L4 VIP (100/day) or sets custom daily limit (180/day)
    const vipBuyer = evaluateUserAiQuotaPolicy({
      settings,
      isL2: true,
      validPaidOrders: 5,
      paidAmountFen: 150000,
      dailyUsed: 12,
      windowUsed: 200,
      aiQuotaTierOverride: "vip",
    });
    expect(vipBuyer.tier).toBe("vip");
    expect(vipBuyer.daily_limit).toBe(100);
    expect(vipBuyer.daily_remaining).toBe(88);

    const customBuyer = evaluateUserAiQuotaPolicy({
      settings,
      isL2: true,
      validPaidOrders: 5,
      paidAmountFen: 150000,
      dailyUsed: 10,
      windowUsed: 200,
      aiQuotaTierOverride: "vip",
      aiDailyLimitOverride: 180,
    });
    expect(customBuyer.daily_limit).toBe(180);

    // 8. Alert handle input validation
    const handleVip = normalizeTrustAiQuotaAlertHandleInput(
      { action: "upgrade_vip", reason: "高复购客户升级 VIP 每日额度", expected_version: 1, idempotency_key: sampleUuid },
      sampleUuid,
    );
    expect(handleVip.action).toBe("upgrade_vip");
    expect(() =>
      normalizeTrustAiQuotaAlertHandleInput({ action: "custom_limit", reason: "自定义每日额度", expected_version: 1, idempotency_key: sampleUuid }),
    ).toThrow(/每日 AI 次数/);

    // 9. Additive SQL upgrade artifact stays least-privilege, avoids post-insert double count, & blocks full-refund gaming
    const upgradeSql = readFileSync(resolve(process.cwd(), "ops/production-daily-quota-20261212/upgrade.sql"), "utf8");
    expect(upgradeSql).toContain("CREATE TABLE IF NOT EXISTS public.trust_ai_quota_alerts");
    expect(upgradeSql).toContain("REVOKE ALL ON FUNCTION");
    expect(upgradeSql).toContain("ido_trust.eval_user_ai_quota");
    expect(upgradeSql).toContain("AI_REAL_NAME_REQUIRED_FOR_QUOTA");
    expect(upgradeSql).toContain("AI_DAILY_IDENTITY_QUOTA_EXCEEDED");
    expect(upgradeSql).toContain("after_sale_requests");
    expect(upgradeSql).toContain("PERFORM ido_trust.upsert_user_ai_quota_alerts(actor, 0, false, instant);");
  });

  it("registers AI quota alert routes in independent management-book scope and enforces read vs manage permissions", async () => {
    const alertId = "33333333-3333-4333-8333-333333333333";
    expect(managementOperation("GET", "/api/admin/trust/ai-quota")).toBe("platform.ai.read");
    expect(managementOperation("GET", "/api/admin/trust/ai-quota-alerts")).toBe("platform.ai.read");
    expect(managementOperation("PATCH", `/api/admin/trust/ai-quota-alerts/${alertId}`)).toBe("platform.ai.manage");
    expect(managementBookScope("GET", "/api/admin/trust/ai-quota-alerts")).toBe("platform.ai.read");
    expect(managementBookScope("PATCH", `/api/admin/trust/ai-quota-alerts/${alertId}`)).toBe("platform.ai.manage");
    // Unmatched verbs stay denied (null)
    expect(managementOperation("DELETE", `/api/admin/trust/ai-quota-alerts/${alertId}`)).toBeNull();
    expect(managementOperation("POST", "/api/admin/trust/ai-quota-alerts")).toBeNull();

    const handledKeys = new Map<string, unknown>();
    const fakeRepo = {
      adminListAiQuotaAlerts: vi.fn(async () => ({ items: [], counts: { open_buyer_boost: 0, open_zero_order_risk: 0, open_total: 0 } })),
      adminHandleAiQuotaAlert: vi.fn(async (_actorId: string, id: string, input: { idempotency_key: string; action: string }) => {
        if (handledKeys.has(input.idempotency_key)) {
          return { replayed: true, item: handledKeys.get(input.idempotency_key) };
        }
        const item = { id, status: "handled", handle_action: input.action, version: 2 };
        handledKeys.set(input.idempotency_key, item);
        return { replayed: false, item };
      }),
    } as unknown as TrustGovernanceRepository;

    const makePrincipal = (id: string) => ({
      accountId: id,
      subject: id,
      issuer: "https://auth.example/realms/ido-platform",
      email: "admin@example.com",
      displayName: "Admin",
      avatarUrl: null,
      role: "admin" as const,
      accountDomain: "platform" as const,
      assuranceLevel: "aal2" as const,
      authenticationMethods: [{ method: "pwd", timestamp: Date.now() }],
    });

    const platformFor = (roles: ("auditor" | "super_admin")[]) => ({
      ensurePrincipal: vi.fn(async () => undefined),
      access: vi.fn(async (uid: string) => ({ userId: uid, roles, permissions: permissionsFor(roles), source: "postgres" as const })),
    }) as unknown as Parameters<typeof createTrustGovernanceService>[1];

    // Read-only auditor can list alerts, but CANNOT handle/mutate alerts (403)
    const auditorService = createTrustGovernanceService(fakeRepo, platformFor(["auditor"]));
    const auditorPrincipal = makePrincipal("44444444-4444-4444-8444-444444444444");
    await expect(auditorService.adminListAiQuotaAlerts(auditorPrincipal, "all", "open", "20")).resolves.toMatchObject({ items: [] });
    await expect(
      auditorService.adminHandleAiQuotaAlert(
        auditorPrincipal,
        alertId,
        { action: "upgrade_vip", reason: "尝试越权升级 VIP", expected_version: 1, idempotency_key: sampleUuid },
        sampleUuid,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Super admin with platform.ai.manage can handle alert, and retry with same idempotency_key replays without double-applying
    const superService = createTrustGovernanceService(fakeRepo, platformFor(["super_admin"]));
    const superPrincipal = makePrincipal("55555555-5555-4555-8555-555555555555");
    const first = await superService.adminHandleAiQuotaAlert(
      superPrincipal,
      alertId,
      { action: "upgrade_vip", reason: "高复购客户升级 VIP", expected_version: 1, idempotency_key: sampleUuid },
      sampleUuid,
    );
    const second = await superService.adminHandleAiQuotaAlert(
      superPrincipal,
      alertId,
      { action: "upgrade_vip", reason: "高复购客户升级 VIP", expected_version: 1, idempotency_key: sampleUuid },
      sampleUuid,
    );
    expect(first).toMatchObject({ replayed: false, item: { id: alertId, status: "handled" } });
    expect(second).toMatchObject({ replayed: true, item: { id: alertId, status: "handled" } });
  });

  it("emits exact post-reservation alert counts in ordinary mode (buyer 39->40/50 and verified zero-order 149->150)", async () => {
    const prevRestricted = process.env.WEB_CONSUMER_IDENTITY_SYNC;
    delete process.env.WEB_CONSUMER_IDENTITY_SYNC;
    try {
      const inserts: Array<{ kind: string; dailyUsed: number; dailyLimit: number; windowUsed: number; message: string }> = [];
      const mockTx = {
        query: vi.fn(async (sql: string, params?: unknown[]) => {
          if (sql.includes("to_regclass('public.trust_ai_quota_alerts')")) {
            return { rows: [{ ok: true }], rowCount: 1 };
          }
          if (sql.includes("insert into public.trust_ai_quota_alerts")) {
            inserts.push({
              kind: String(params?.[1]),
              dailyUsed: Number(params?.[4]),
              dailyLimit: Number(params?.[5]),
              windowUsed: Number(params?.[6]),
              message: String(params?.[9]),
            });
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
      } as unknown as Parameters<typeof recordConsumerAiQuotaAlerts>[0];

      const baseQuota = (overrides: Partial<ConsumerIdentityAiQuotaStatus>): ConsumerIdentityAiQuotaStatus => ({
        level: "L2",
        tier: "verified",
        tier_label: "L2 已实名用户",
        daily_limit: 30,
        daily_used: 0,
        daily_remaining: 30,
        day: "2026-12-12",
        resets_at: "2026-12-12T16:00:00.000Z",
        unverified_daily_limit: 15,
        verified_daily_limit: 30,
        buyer_daily_limit: 50,
        vip_daily_limit: 100,
        valid_paid_orders: 0,
        paid_amount_fen: 0,
        window_days: 30,
        window_used: 0,
        is_buyer: false,
        requires_real_name_for_quota: false,
        zero_order_risk_flagged: false,
        risk_degraded: false,
        can_upgrade_by_real_name: false,
        should_alert_zero_order_risk: false,
        should_alert_buyer_boost: false,
        ai_quota_tier_override: "auto",
        ai_daily_limit_override: null,
        ai_risk_exempt: false,
        verified_zero_order_risk_alert_threshold: 150,
        buyer_alert_usage_percent: 80,
        monthly_limit: 30,
        monthly_used: 0,
        monthly_remaining: 30,
        unverified_monthly_limit: 15,
        verified_monthly_limit: 30,
        month: "2026-12",
        ...overrides,
      });

      const userId = "66666666-6666-4666-8666-666666666666";

      // Buyer 38 -> 39 (below 40 cutoff): 0 alerts
      await recordConsumerAiQuotaAlerts(mockTx, userId, baseQuota({
        tier: "buyer", is_buyer: true, valid_paid_orders: 2, paid_amount_fen: 29900,
        daily_limit: 50, daily_used: 38, daily_remaining: 12,
      }), { usedDelta: 1 });
      expect(inserts).toHaveLength(0);

      // Buyer 39 -> 40 (exact 80% cutoff): 1 alert showing 40/50
      await recordConsumerAiQuotaAlerts(mockTx, userId, baseQuota({
        tier: "buyer", is_buyer: true, valid_paid_orders: 2, paid_amount_fen: 29900,
        daily_limit: 50, daily_used: 39, daily_remaining: 11,
      }), { usedDelta: 1 });
      expect(inserts).toHaveLength(1);
      expect(inserts[0]).toMatchObject({ kind: "buyer_quota_boost", dailyUsed: 40, dailyLimit: 50 });
      expect(inserts[0]!.message).toContain("40/50");

      // Buyer 49 -> 50 (at cap): updates to exact 50/50 (never 51/50)
      await recordConsumerAiQuotaAlerts(mockTx, userId, baseQuota({
        tier: "buyer", is_buyer: true, valid_paid_orders: 2, paid_amount_fen: 29900,
        daily_limit: 50, daily_used: 49, daily_remaining: 1,
      }), { usedDelta: 1 });
      expect(inserts).toHaveLength(2);
      expect(inserts[1]).toMatchObject({ kind: "buyer_quota_boost", dailyUsed: 50, dailyLimit: 50 });
      expect(inserts[1]!.message).toContain("50/50");

      // Verified zero-order 148 -> 149: 0 zero_order_risk alerts
      inserts.length = 0;
      await recordConsumerAiQuotaAlerts(mockTx, userId, baseQuota({
        level: "L2", tier: "verified", is_buyer: false, valid_paid_orders: 0,
        daily_limit: 30, daily_used: 10, daily_remaining: 20, window_used: 148,
      }), { usedDelta: 1 });
      expect(inserts).toHaveLength(0);

      // Verified zero-order 149 -> 150 (exact threshold): MUST emit 1 zero_order_risk alert immediately on the 150th request!
      await recordConsumerAiQuotaAlerts(mockTx, userId, baseQuota({
        level: "L2", tier: "verified", is_buyer: false, valid_paid_orders: 0,
        daily_limit: 30, daily_used: 11, daily_remaining: 19, window_used: 149,
      }), { usedDelta: 1 });
      expect(inserts).toHaveLength(1);
      expect(inserts[0]).toMatchObject({ kind: "zero_order_risk", windowUsed: 150, dailyLimit: 30 });
      expect(inserts[0]!.message).toContain("150 次");
    } finally {
      if (prevRestricted !== undefined) process.env.WEB_CONSUMER_IDENTITY_SYNC = prevRestricted;
    }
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

  const savedHmacEnv = {
    TRUST_ID_HMAC_KEY: process.env.TRUST_ID_HMAC_KEY,
    TRUST_ID_HMAC_KEY_VERSION: process.env.TRUST_ID_HMAC_KEY_VERSION,
    TRUST_ID_HMAC_PREVIOUS_KEYS: process.env.TRUST_ID_HMAC_PREVIOUS_KEYS,
    TRUST_ID_LEGACY_HASH_SALT: process.env.TRUST_ID_LEGACY_HASH_SALT,
  };
  afterEach(() => {
    for (const [k, v] of Object.entries(savedHmacEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("Item 05: fails closed (503) when TRUST_ID_HMAC_KEY is missing, weak, or hardcoded default, and supports versioned key rotation + legacy compat", () => {
    expect(() => resolveTrustIdHashConfig({})).toThrow(/REAL_NAME_SERVICE_UNCONFIGURED|密钥未正确配置/);
    expect(() => resolveTrustIdHashConfig({ TRUST_ID_HMAC_KEY: "too-short" })).toThrow(/密钥未正确配置/);
    expect(() => resolveTrustIdHashConfig({ TRUST_ID_HMAC_KEY: TRUST_ID_LEGACY_DEFAULT_SALT })).toThrow(/密钥未正确配置/);

    const keyV1 = "synthetic-test-hmac-key-version-1-abcdef0123456789";
    const keyV2 = "synthetic-test-hmac-key-version-2-fedcba9876543210";
    const legacySalt = "synthetic-old-legacy-salt-for-compat-test";
    const legacyDigest = createHash("sha256").update(`${legacySalt}:${validId}`).digest("hex");
    const v1Digest = hashChineseIdNumber(validId, { key: keyV1, version: "v1" });

    const rotatedBundle = computeChineseIdHashBundle(validId, {
      TRUST_ID_HMAC_KEY: keyV2,
      TRUST_ID_HMAC_KEY_VERSION: "v2",
      TRUST_ID_HMAC_PREVIOUS_KEYS: `v1:${keyV1},legacy_sha256:${legacySalt}`,
    });
    expect(rotatedBundle.keyVersion).toBe("v2");
    expect(rotatedBundle.currentHash).toHaveLength(64);
    expect(rotatedBundle.currentHash).not.toBe(v1Digest);
    expect(rotatedBundle.candidateHashes).toContain(rotatedBundle.currentHash);
    expect(rotatedBundle.candidateHashes).toContain(v1Digest);
    expect(rotatedBundle.candidateHashes).toContain(legacyDigest);
  });

  it("Items 04 & 05: enforces consent before upload, requires front+back evidence on manual_review submit, supports supplement, and passes actorId to adminReadFile", async () => {
    expect(() => assertTrustConsentHeader(undefined)).toThrow(/隐私保护协议/);
    expect(() => assertTrustConsentHeader("declined")).toThrow(/隐私保护协议/);
    expect(() => assertTrustConsentHeader("accepted")).not.toThrow();

    const consumer = {
      accountId: sampleUuid,
      subject: sampleUuid,
      issuer: "https://audit.invalid/consumer",
      email: null,
      displayName: "测试消费者",
      avatarUrl: null,
      role: "consumer" as const,
      accountDomain: "consumer" as const,
      assuranceLevel: "aal1" as const,
      authenticationMethods: [] as const,
    };
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1]);
    const frontId = "22222222-2222-4222-8222-222222222222";
    const backId = "33333333-3333-4333-8333-333333333333";

    const uploadConsumerFile = vi.fn(async () => ({
      replayed: false,
      item: { id: frontId, purpose: "id_front" as const, file_name: "f.jpg", content_type: "image/jpeg", byte_length: jpegBytes.length, sha256: "a".repeat(64) },
    }));
    const submitRealName = vi.fn(async () => ({ identity: { status: "pending" } }));
    const supplementRealNameEvidence = vi.fn(async () => ({ identity: { status: "pending", front_file_id: frontId, back_file_id: backId } }));
    const adminReadFile = vi.fn(async () => ({ id: frontId, purpose: "id_front" as const, file_name: "f.jpg", content_type: "image/jpeg", byte_length: jpegBytes.length, sha256: "a".repeat(64), bytes: jpegBytes }));
    const cleanupOrphanFiles = vi.fn(async () => 2);

    const repo = {
      uploadConsumerFile,
      submitRealName,
      supplementRealNameEvidence,
      adminReadFile,
      cleanupOrphanFiles,
    } as unknown as TrustGovernanceRepository;

    const platform = {
      ensurePrincipal: vi.fn(async () => {}),
      access: vi.fn(async (userId: string) => ({
        userId,
        roles: ["super_admin" as const],
        permissions: ["*" as const],
        source: "postgres" as const,
      })),
    };
    const service = createTrustGovernanceService(repo, platform as never, manualReviewIdentityProvider);

    // Unconsented upload fails BEFORE touching repository
    await expect(
      service.uploadConsumerIdFile(consumer, "id_front", "f.jpg", "image/jpeg", jpegBytes, sampleUuid, undefined),
    ).rejects.toMatchObject({ statusCode: 400, code: "REAL_NAME_CONSENT_REQUIRED" });
    expect(uploadConsumerFile).not.toHaveBeenCalled();

    // Missing HMAC key blocks ID photo upload BEFORE reading/writing raw bytes AND blocks real-name submit (503)
    delete process.env.TRUST_ID_HMAC_KEY;
    await expect(
      service.uploadConsumerIdFile(consumer, "id_front", "f.jpg", "image/jpeg", jpegBytes, sampleUuid, "accepted"),
    ).rejects.toMatchObject({ statusCode: 503, code: "REAL_NAME_SERVICE_UNCONFIGURED" });
    expect(uploadConsumerFile).not.toHaveBeenCalled();
    await expect(
      service.submitRealName(consumer, { real_name: "张伟", id_number: validId, front_file_id: frontId, back_file_id: backId, consent_accepted: true }),
    ).rejects.toMatchObject({ statusCode: 503, code: "REAL_NAME_SERVICE_UNCONFIGURED" });

    // Configure valid HMAC key -> consented upload succeeds, missing front/back photo is rejected (400 REAL_NAME_EVIDENCE_REQUIRED)
    process.env.TRUST_ID_HMAC_KEY = "synthetic-service-test-hmac-key-0123456789abcdef";
    process.env.TRUST_ID_HMAC_KEY_VERSION = "v2";
    await service.uploadConsumerIdFile(consumer, "id_front", "f.jpg", "image/jpeg", jpegBytes, sampleUuid, "accepted");
    expect(uploadConsumerFile).toHaveBeenCalledTimes(1);
    await expect(
      service.submitRealName(consumer, { real_name: "张伟", id_number: validId, front_file_id: null, back_file_id: null, consent_accepted: true }),
    ).rejects.toMatchObject({ statusCode: 400, code: "REAL_NAME_EVIDENCE_REQUIRED" });
    expect(submitRealName).not.toHaveBeenCalled();

    // Complete submission passes versioned HMAC hash bundle + front & back file IDs
    await service.submitRealName(consumer, { real_name: "张伟", id_number: validId, front_file_id: frontId, back_file_id: backId, consent_accepted: true });
    expect(submitRealName).toHaveBeenCalledWith(
      consumer,
      expect.objectContaining({
        idHashKeyVersion: "v2",
        frontFileId: frontId,
        backFileId: backId,
      }),
    );

    // Supplement evidence requires consent + both photos
    await expect(
      service.supplementRealNameEvidence(consumer, { front_file_id: frontId, back_file_id: null, consent_accepted: true }),
    ).rejects.toMatchObject({ statusCode: 400, code: "REAL_NAME_EVIDENCE_REQUIRED" });
    await service.supplementRealNameEvidence(consumer, { front_file_id: frontId, back_file_id: backId, consent_accepted: true });
    expect(supplementRealNameEvidence).toHaveBeenCalledWith(consumer, frontId, backId);

    // Admin reading ID photo forwards actorId for immutable view audit logging
    const admin = { ...consumer, accountId: "44444444-4444-4444-8444-444444444444", role: "admin" as const, accountDomain: "platform" as const, assuranceLevel: "aal2" as const };
    await service.adminReadFile(admin, frontId, "identity");
    expect(adminReadFile).toHaveBeenCalledWith(admin.accountId, frontId, "identity");

    // Admin orphan-file cleanup endpoint forwards bounded older_than_hours
    await expect(service.adminCleanupOrphanFiles(admin, { older_than_hours: -1 })).rejects.toMatchObject({ statusCode: 400, code: "TRUST_CLEANUP_HOURS_INVALID" });
    await expect(service.adminCleanupOrphanFiles(admin, { older_than_hours: 48 })).resolves.toEqual({ removed_count: 2, older_than_hours: 48 });
    expect(cleanupOrphanFiles).toHaveBeenCalledWith(48);
  });

  it("keeps least-privilege platform after-sale read permissions aligned across built-in roles", () => {
    const financePerms = permissionsFor(["finance_operator"]);
    expect(financePerms).toContain("platform.finance.read");
    expect(financePerms).toContain("platform.finance.manage");
    expect(financePerms).not.toContain("platform.after_sales.read");
    expect(financePerms).not.toContain("platform.after_sales.manage");
    expect(financePerms).not.toContain("platform.orders.manage");

    const auditorPerms = permissionsFor(["auditor"]);
    expect(auditorPerms).toContain("platform.after_sales.read");
    expect(auditorPerms).not.toContain("platform.after_sales.manage");

    const orderOpPerms = permissionsFor(["order_operator"]);
    expect(orderOpPerms).toContain("platform.after_sales.read");
    expect(orderOpPerms).toContain("platform.orders.read");

    const merchantReviewerPerms = permissionsFor(["merchant_reviewer"]);
    expect(merchantReviewerPerms).not.toContain("platform.after_sales.read");
  });

  it("keeps standalone account deletion erase upgrade SQL byte-synced with schema generator", () => {
    const upgradeSql = readFileSync(
      resolve(process.cwd(), "ops/consumer-permissions-20261210/upgrade-account-deletion-runtime-trust.sql"),
      "utf8",
    ).replace(/\r\n/g, "\n");
    expect(upgradeSql).toBe(buildAccountDeletionEraseUpgradeSql());
  });
});
