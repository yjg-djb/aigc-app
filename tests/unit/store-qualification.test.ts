import { describe, expect, it } from "vitest";
import { qualificationWarning, storeQualification } from "../../src/app/features/management/storeQualification";

const NOW = Date.parse("2026-10-17T04:00:00.000Z");
const at = (days: number) => new Date(NOW + days * 86_400_000).toISOString();

describe("store qualification notice", () => {
  it("matches the server visibility rule: missing or expired hides products, 30 days is the warning window", () => {
    expect(storeQualification({ qualification_expires_at: null }, NOW).state).toBe("missing");
    expect(storeQualification({ qualification_expires_at: at(-1) }, NOW)).toMatchObject({ state: "expired", daysLeft: 0 });
    expect(storeQualification({ qualification_expires_at: at(0) }, NOW).state).toBe("expired");
    expect(storeQualification({ qualification_expires_at: at(30) }, NOW)).toMatchObject({ state: "expiring", daysLeft: 30 });
    expect(storeQualification({ qualification_expires_at: at(30.5) }, NOW).state).toBe("current");
    expect(storeQualification({ qualification_expires_at: "not-a-date" }, NOW)).toMatchObject({ state: "expired", expiresOn: null });
  });

  it("shows the expiry as a Beijing date and only warns when action is needed", () => {
    // 2026-11-01T17:00Z is already 2 November in Beijing.
    const expiring = storeQualification({ qualification_expires_at: "2026-11-01T17:00:00.000Z" }, NOW);
    expect(expiring).toMatchObject({ state: "expiring", expiresOn: "2026-11-02", daysLeft: 16 });
    expect(qualificationWarning(expiring)).toContain("2026-11-02 到期（还剩 16 天）");
    expect(qualificationWarning(storeQualification({ qualification_expires_at: at(-3) }, NOW))).toContain("已暂停在 APP 展示和销售");
    expect(qualificationWarning(storeQualification({ qualification_expires_at: null }, NOW))).toContain("尚未登记");
    expect(qualificationWarning(storeQualification({ qualification_expires_at: at(90) }, NOW))).toBeNull();
  });
});
