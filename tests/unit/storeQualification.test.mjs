import { describe, expect, it } from "vitest";

import {
  getStoreQualificationState,
  isStoreQualificationCurrent,
} from "../../server/services/store-qualification.mjs";

describe("store qualification lifecycle", () => {
  const now = Date.parse("2026-07-29T00:00:00.000Z");

  it("classifies missing, expired, expiring, and current qualifications", () => {
    expect(getStoreQualificationState({}, now)).toBe("missing");
    expect(getStoreQualificationState({ qualification_expires_at:"2026-07-28T23:59:59.000Z" }, now)).toBe("expired");
    expect(getStoreQualificationState({ qualification_expires_at:"2026-08-10T00:00:00.000Z" }, now)).toBe("expiring");
    expect(getStoreQualificationState({ qualification_expires_at:"2026-10-10T00:00:00.000Z" }, now)).toBe("current");
  });

  it("requires both an active store and a non-expired qualification", () => {
    expect(isStoreQualificationCurrent({ status:"active", qualification_expires_at:"2026-08-10T00:00:00.000Z" }, now)).toBe(true);
    expect(isStoreQualificationCurrent({ status:"disabled", qualification_expires_at:"2026-08-10T00:00:00.000Z" }, now)).toBe(false);
    expect(isStoreQualificationCurrent({ status:"active", qualification_expires_at:"2026-07-28T00:00:00.000Z" }, now)).toBe(false);
  });
});
