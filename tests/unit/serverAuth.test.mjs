import { describe, expect, it } from "vitest";

import {
  assertPlatformAdminSession,
  decodeBearerClaims,
} from "../../server/auth.mjs";

function bearer(claims) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" }))
    .toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return { headers: { authorization: `Bearer ${header}.${payload}.test-signature` } };
}

describe("platform admin MFA enforcement", () => {
  const admin = { id: "admin-1", app_metadata: { role: "admin" } };

  it("decodes the already-validated bearer token claims", () => {
    expect(decodeBearerClaims(bearer({ sub: "admin-1", aal: "aal2" })))
      .toEqual({ sub: "admin-1", aal: "aal2" });
    expect(decodeBearerClaims({ headers: { authorization: "Bearer malformed" } }))
      .toBeNull();
  });

  it("requires both the admin role and a matching AAL2 subject", () => {
    expect(assertPlatformAdminSession(
      admin,
      { sub: "admin-1", aal: "aal2" },
    )).toBe(admin);

    for (const claims of [
      { sub: "admin-1", aal: "aal1" },
      { sub: "other-user", aal: "aal2" },
      null,
    ]) {
      expect(() => assertPlatformAdminSession(admin, claims))
        .toThrowError("请先完成双重验证后再进入平台后台");
    }

    expect(() => assertPlatformAdminSession(
      { id: "user-1", app_metadata: { role: "user" } },
      { sub: "user-1", aal: "aal2" },
    )).toThrowError("当前账号没有平台审核权限");
  });

  it("keeps the local database-free demo path available", () => {
    expect(assertPlatformAdminSession(admin, null, false)).toBe(admin);
  });
});
