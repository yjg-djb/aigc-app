import { describe, expect, it } from "vitest";
import {
  DEFAULT_BACKGROUND_RESET_THRESHOLD_MS,
  shouldResetToDiscoverOnResume,
} from "../src/platform/navigation/foregroundResumePolicy.ts";
import { experienceLimitMessage, isMonthlyIdentityQuotaError } from "../src/shared/messages/experienceLimits.ts";
import { groupTradeNotifications } from "../src/features/messages/tradeNotificationModel.ts";
import type { MessageInboxItem } from "../src/shared/messages/messageCenterTypes.ts";

describe("mobile foreground resume policy (15-minute threshold)", () => {
  it("uses 15 minutes as default threshold and stays in place when away < 15 minutes", () => {
    expect(DEFAULT_BACKGROUND_RESET_THRESHOLD_MS).toBe(15 * 60 * 1000);
    expect(
      shouldResetToDiscoverOnResume({
        awayDurationMs: 14 * 60 * 1000 + 59_000,
        activeEntry: "market",
        activeRoute: "public-product-detail",
        hasPendingProtectedLink: false,
        hasActiveAiWork: false,
        signingOut: false,
      }),
    ).toEqual({ reset: false, refreshFeed: false, reason: "within-threshold" });
  });

  it("resets back to main discover feed when away >= 15 minutes on ordinary tabs or detail pages", () => {
    expect(
      shouldResetToDiscoverOnResume({
        awayDurationMs: 15 * 60 * 1000,
        activeEntry: "profile",
        activeRoute: "order-center",
        hasPendingProtectedLink: false,
        hasActiveAiWork: false,
        signingOut: false,
      }),
    ).toEqual({ reset: true, refreshFeed: true, reason: "away-threshold-exceeded" });

    expect(
      shouldResetToDiscoverOnResume({
        awayDurationMs: 30 * 60 * 1000,
        activeEntry: "create",
        activeRoute: undefined,
        hasPendingProtectedLink: false,
        hasActiveAiWork: false,
        signingOut: false,
      }),
    ).toEqual({ reset: true, refreshFeed: true, reason: "away-threshold-exceeded" });
  });

  it("refreshes discover feed without redundant stack reset when already on discover root after >= 15 minutes", () => {
    expect(
      shouldResetToDiscoverOnResume({
        awayDurationMs: 20 * 60 * 1000,
        activeEntry: "discover",
        activeRoute: undefined,
        hasPendingProtectedLink: false,
        hasActiveAiWork: false,
        signingOut: false,
      }),
    ).toEqual({ reset: false, refreshFeed: true, reason: "already-discover-refresh" });
  });

  it("protects checkout, login, pending protected deep links, active AI jobs, and sign-out from background reset", () => {
    const longAway = 45 * 60 * 1000;
    expect(
      shouldResetToDiscoverOnResume({
        awayDurationMs: longAway,
        activeEntry: "market",
        activeRoute: "checkout",
        hasPendingProtectedLink: false,
        hasActiveAiWork: false,
        signingOut: false,
      }),
    ).toEqual({ reset: false, refreshFeed: false, reason: "protected-route" });

    expect(
      shouldResetToDiscoverOnResume({
        awayDurationMs: longAway,
        activeEntry: "profile",
        activeRoute: "login",
        hasPendingProtectedLink: false,
        hasActiveAiWork: false,
        signingOut: false,
      }),
    ).toEqual({ reset: false, refreshFeed: false, reason: "protected-route" });

    expect(
      shouldResetToDiscoverOnResume({
        awayDurationMs: longAway,
        activeEntry: "profile",
        activeRoute: "account-center",
        hasPendingProtectedLink: true,
        hasActiveAiWork: false,
        signingOut: false,
      }),
    ).toEqual({ reset: false, refreshFeed: false, reason: "pending-protected-link" });

    expect(
      shouldResetToDiscoverOnResume({
        awayDurationMs: longAway,
        activeEntry: "create",
        activeRoute: undefined,
        hasPendingProtectedLink: false,
        hasActiveAiWork: true,
        signingOut: false,
      }),
    ).toEqual({ reset: false, refreshFeed: false, reason: "active-ai-work" });

    expect(
      shouldResetToDiscoverOnResume({
        awayDurationMs: longAway,
        activeEntry: "studio",
        activeRoute: undefined,
        hasPendingProtectedLink: false,
        hasActiveAiWork: true,
        signingOut: false,
      }),
    ).toEqual({ reset: false, refreshFeed: false, reason: "active-ai-work" });

    expect(
      shouldResetToDiscoverOnResume({
        awayDurationMs: longAway,
        activeEntry: "market",
        activeRoute: undefined,
        hasPendingProtectedLink: false,
        hasActiveAiWork: false,
        signingOut: true,
      }),
    ).toEqual({ reset: false, refreshFeed: false, reason: "signing-out" });

    for (const protectedRoute of ["order-detail", "content-publishing", "after-sales", "account-center", "message-conversation"] as const) {
      expect(
        shouldResetToDiscoverOnResume({
          awayDurationMs: longAway,
          activeEntry: "profile",
          activeRoute: protectedRoute,
          hasPendingProtectedLink: false,
          hasActiveAiWork: false,
          signingOut: false,
        }),
      ).toEqual({ reset: false, refreshFeed: false, reason: "protected-route" });
    }
  });

  it("Item 09: protects cart-checkout -> address-center, direct-checkout -> address-center, and unsaved standalone address drafts across 14m59s / 15m00s / >15m", () => {
    const durations = [14 * 60 * 1000 + 59_000, 15 * 60 * 1000, 25 * 60 * 1000];
    // Cart checkout -> address-center
    for (const awayDurationMs of durations) {
      const expectedReason = awayDurationMs < 15 * 60 * 1000 ? "within-threshold" : "protected-route";
      expect(
        shouldResetToDiscoverOnResume({
          awayDurationMs,
          activeEntry: "market",
          activeRoute: "address-center",
          routeStack: ["cart", "checkout", "address-center"],
          hasUnsavedFormDraft: true,
          hasPendingProtectedLink: false,
          hasActiveAiWork: false,
          signingOut: false,
        }),
      ).toEqual({ reset: false, refreshFeed: false, reason: expectedReason });
    }
    // Direct buy-now checkout -> address-center
    for (const awayDurationMs of durations) {
      const expectedReason = awayDurationMs < 15 * 60 * 1000 ? "within-threshold" : "protected-route";
      expect(
        shouldResetToDiscoverOnResume({
          awayDurationMs,
          activeEntry: "market",
          activeRoute: "address-center",
          routeStack: ["public-product-detail", "checkout", "address-center"],
          hasUnsavedFormDraft: false,
          hasPendingProtectedLink: false,
          hasActiveAiWork: false,
          signingOut: false,
        }),
      ).toEqual({ reset: false, refreshFeed: false, reason: expectedReason });
    }
    // Standalone profile -> address-center WITH unsaved editor draft stays protected
    expect(
      shouldResetToDiscoverOnResume({
        awayDurationMs: 20 * 60 * 1000,
        activeEntry: "profile",
        activeRoute: "address-center",
        routeStack: ["address-center"],
        hasUnsavedFormDraft: true,
        hasPendingProtectedLink: false,
        hasActiveAiWork: false,
        signingOut: false,
      }),
    ).toEqual({ reset: false, refreshFeed: false, reason: "unsaved-form-draft" });

    // Standalone profile -> address-center WITHOUT checkout or unsaved draft resets after >= 15m
    expect(
      shouldResetToDiscoverOnResume({
        awayDurationMs: 15 * 60 * 1000,
        activeEntry: "profile",
        activeRoute: "address-center",
        routeStack: ["address-center"],
        hasUnsavedFormDraft: false,
        hasPendingProtectedLink: false,
        hasActiveAiWork: false,
        signingOut: false,
      }),
    ).toEqual({ reset: true, refreshFeed: true, reason: "away-threshold-exceeded" });
  });

  it("formats 4-tier daily quota, zero-order real-name gate, buyer boost notice, and dialogue rate limit messages cleanly", () => {
    const l1QuotaErr = {
      code: "AI_DAILY_IDENTITY_QUOTA_EXCEEDED",
      message: "raw",
      details: { can_upgrade_by_real_name: true, daily_limit: 15, verified_daily_limit: 30 },
    };
    expect(isMonthlyIdentityQuotaError(l1QuotaErr)).toBe(true);
    expect(experienceLimitMessage(l1QuotaErr)).toContain("30 次/天");

    const requireRnErr = {
      code: "AI_REAL_NAME_REQUIRED_FOR_QUOTA",
      message: "raw",
      details: { requires_real_name_for_quota: true, daily_limit: 15, verified_daily_limit: 30 },
    };
    expect(isMonthlyIdentityQuotaError(requireRnErr)).toBe(true);
    expect(experienceLimitMessage(requireRnErr)).toContain("请先完成实名认证");

    const buyerErr = {
      code: "AI_DAILY_IDENTITY_QUOTA_EXCEEDED",
      message: "raw",
      details: { is_buyer: true, daily_limit: 50 },
    };
    expect(experienceLimitMessage(buyerErr)).toContain("提示平台");

    // Backward-compatible legacy monthly code still formats cleanly
    const legacyErr = {
      code: "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED",
      message: "raw",
      details: { can_upgrade_by_real_name: true, monthly_limit: 15, verified_monthly_limit: 30 },
    };
    expect(isMonthlyIdentityQuotaError(legacyErr)).toBe(true);
    expect(experienceLimitMessage(legacyErr)).toContain("30");

    expect(experienceLimitMessage({ code: "AI_DIALOGUE_RATE_LIMITED", message: "" })).toContain("频繁");
  });

  it("routes trade order group based on the latest milestone rather than stale after-sale IDs", () => {
    const olderAfterSale: MessageInboxItem = {
      id: "n-old",
      kind: "notification",
      role: "订单",
      title: "退款已完成",
      preview: "已原路退回",
      updatedAt: "2026-12-09T10:00:00.000Z",
      unread: 0,
      notificationType: "after_sale",
      target: { kind: "after-sale", id: "as-1" },
      tradeMeta: { orderId: "ord-1", orderNo: "OD202612090001", afterSaleId: "as-1", status: "refund_confirmed" },
    };
    const newerOrderDelivery: MessageInboxItem = {
      id: "n-new",
      kind: "notification",
      role: "订单",
      title: "包裹已送达",
      preview: "请查收包裹",
      updatedAt: "2026-12-10T10:00:00.000Z",
      unread: 1,
      notificationType: "store_fulfillment",
      target: { kind: "order", id: "ord-1" },
      tradeMeta: { orderId: "ord-1", orderNo: "OD202612090001", status: "delivered" },
    };
    const groups = groupTradeNotifications([olderAfterSale, newerOrderDelivery]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.latest.id).toBe("n-new");
    expect(groups[0]!.latestAfterSaleId).toBeUndefined();
    expect(groups[0]!.actionLabel).toBe("查看订单 ›");
  });
});
