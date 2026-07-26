import { describe, expect, it } from "vitest";
import {
  isPlatformAdmin,
  resolveAccountRole,
  resolveMfaRequirement,
} from "../../src/app/domain/authSecurity";

describe("auth security gate", () => {
  it("requires a platform admin without a verified factor to enroll TOTP", () => {
    expect(resolveMfaRequirement({
      admin: true,
      currentLevel: "aal1",
      verifiedTotpFactorIds: [],
    })).toEqual({ type: "enroll" });
  });

  it("requires an existing verified factor when the session is only AAL1", () => {
    expect(resolveMfaRequirement({
      admin: false,
      currentLevel: "aal1",
      verifiedTotpFactorIds: ["factor-1"],
    })).toEqual({ type: "verify", factorIds: ["factor-1"] });
  });

  it("keeps every verified factor available for recovery login", () => {
    expect(resolveMfaRequirement({
      admin: true,
      currentLevel: "aal1",
      verifiedTotpFactorIds: ["factor-primary", "factor-backup"],
    })).toEqual({
      type: "verify",
      factorIds: ["factor-primary", "factor-backup"],
    });
  });

  it("does not block a normal user who has not enabled MFA", () => {
    expect(resolveMfaRequirement({
      admin: false,
      currentLevel: "aal1",
      verifiedTotpFactorIds: [],
    })).toEqual({ type: "ready" });
  });

  it("accepts an AAL2 session without another challenge", () => {
    expect(resolveMfaRequirement({
      admin: true,
      currentLevel: "aal2",
      verifiedTotpFactorIds: ["factor-1"],
    })).toEqual({ type: "ready" });
  });

  it("reads the administrator role only from app metadata", () => {
    expect(isPlatformAdmin({ role: "admin" })).toBe(true);
    expect(isPlatformAdmin({ role: "merchant" })).toBe(false);
    expect(isPlatformAdmin(undefined)).toBe(false);
  });

  it("derives mutually exclusive demo, consumer, merchant, and admin identities", () => {
    expect(resolveAccountRole({
      demo: true,
      appMetadata: { role: "admin" },
      hasActiveStore: true,
      storeStatus: "unavailable",
    })).toBe("demo");
    expect(resolveAccountRole({
      demo: false,
      appMetadata: {},
      hasActiveStore: false,
      storeStatus: "unavailable",
    })).toBe("unknown");
    expect(resolveAccountRole({
      demo: false,
      appMetadata: {},
      hasActiveStore: false,
      storeStatus: "ready",
    })).toBe("consumer");
    expect(resolveAccountRole({
      demo: false,
      appMetadata: {},
      hasActiveStore: true,
      storeStatus: "ready",
    })).toBe("merchant");
    expect(resolveAccountRole({
      demo: false,
      appMetadata: { role: "admin" },
      hasActiveStore: true,
      storeStatus: "unavailable",
    })).toBe("admin");
  });
});
