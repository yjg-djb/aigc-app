import { describe, expect, it, vi } from "vitest";
import { candidate as androidCandidate } from "../config/alipay-android-candidate.cjs";
import { candidate as iosCandidate } from "../config/alipay-main-candidate.cjs";
import { createMainAlipayRuntime, isMainAlipayCandidateAvailable } from "../src/platform/payments/mainAlipayRuntime.ts";
import { paymentRuntime } from "../src/shared/payments/paymentRuntime.ts";

const now = () => Date.parse(androidCandidate.acceptedAt) + 1000;
const androidNative = { candidateId: androidCandidate.id, applicationId: androidCandidate.applicationId, expiresAt: androidCandidate.expiresAt };
const iosNative = { candidateId: iosCandidate.id, bundleId: iosCandidate.bundleId, paymentScheme: iosCandidate.paymentScheme, expiresAt: iosCandidate.expiresAt };
const module = (configuration: unknown) => ({ pay: vi.fn(), configuration: () => configuration });
const options = (platform: string, configuration: unknown) => ({ module: module(configuration), platform, apiBaseUrl: androidCandidate.apiBaseUrl, now,
  binding: "synthetic-android-alipay-session", currentSessionBinding: () => "synthetic-android-alipay-session", privacyAccepted: () => true,
  client: { request: vi.fn(), requestWithMetadata: vi.fn() } as never });

describe("Android Alipay runtime selection", () => {
  it("admits the Android native candidate only on Android", () => {
    expect(isMainAlipayCandidateAvailable(options("android", androidNative))).toBe(true);
    expect(isMainAlipayCandidateAvailable(options("ios", androidNative))).toBe(false);
    expect(createMainAlipayRuntime(options("android", androidNative))).not.toBe(paymentRuntime);
  });

  it("never lets one platform's native configuration unlock the other", () => {
    expect(isMainAlipayCandidateAvailable(options("android", iosNative))).toBe(false);
    expect(isMainAlipayCandidateAvailable(options("android", {}))).toBe(false); // Native module inert without manifest markers.
    expect(isMainAlipayCandidateAvailable({ ...options("android", androidNative), module: null })).toBe(false);
    expect(createMainAlipayRuntime(options("android", {}))).toBe(paymentRuntime);
  });

  it("closes at the fixed Android deadline", () => {
    const expired = { ...options("android", androidNative), now: () => Date.parse(androidCandidate.expiresAt) };
    expect(isMainAlipayCandidateAvailable(expired)).toBe(false);
  });
});
