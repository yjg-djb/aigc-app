import { describe, expect, it } from "vitest";
import {
  DEFAULT_BACKGROUND_RESET_THRESHOLD_MS,
  shouldResetToDiscoverOnResume,
} from "../src/platform/navigation/foregroundResumePolicy.ts";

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
  });
});
