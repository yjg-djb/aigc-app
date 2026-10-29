import { describe, expect, it } from "vitest";
import { assertRecentStoreAuthentication, STORE_RECENT_AUTH_SECONDS, type IdentityPrincipal } from "../../server/context/account.ts";
import { assertStoreApplicant } from "../../server/context/store-onboarding.ts";
import { managementAccountId } from "../../server/context/management-account.ts";

const issuer = "https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-store", subject = "11111111-1111-4111-8111-111111111111";
const store = (patch: Partial<IdentityPrincipal> = {}): IdentityPrincipal => ({ accountDomain: "store", accountId: managementAccountId("store", issuer, subject), subject, issuer,
  email: null, displayName: "店主", avatarUrl: null, role: "merchant", assuranceLevel: "aal1", authenticationMethods: [], ...patch });
const now = 1_800_000_000;

describe("store sign-in without a one-time code", () => {
  it("lets a password-only store account apply for a store", () => {
    expect(() => assertStoreApplicant(store())).not.toThrow();
  });

  it("allows a money action within 10 minutes of entering the password and refuses it after", () => {
    expect(() => assertRecentStoreAuthentication(store({ authenticatedAt: now - 60 }), now)).not.toThrow();
    expect(() => assertRecentStoreAuthentication(store({ authenticatedAt: now - STORE_RECENT_AUTH_SECONDS }), now)).not.toThrow();
    for (const authenticatedAt of [now - STORE_RECENT_AUTH_SECONDS - 1, undefined, 0, now + 3600])
      expect(() => assertRecentStoreAuthentication(store({ authenticatedAt }), now)).toThrowError(expect.objectContaining({ code: "STORE_RECENT_AUTH_REQUIRED", statusCode: 403 }));
  });
});
