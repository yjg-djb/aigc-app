import { describe,expect,it } from "vitest";

import { isPlatformAdmin,resolveMfaRequirement } from "../../src/app/features/auth/authSecurity";

describe("authentication security policy",()=>{
  it("requires admins without factors to enroll and AAL1 factor owners to verify",()=>{
    expect(resolveMfaRequirement({ admin:true,currentLevel:"aal1",verifiedTotpFactorIds:[] })).toEqual({ type:"enroll" });
    expect(resolveMfaRequirement({ admin:false,currentLevel:"aal1",verifiedTotpFactorIds:["factor-1"] })).toEqual({ type:"verify",factorIds:["factor-1"] });
    expect(resolveMfaRequirement({ admin:true,currentLevel:"aal2",verifiedTotpFactorIds:["factor-1"] })).toEqual({ type:"ready" });
  });
  it("reads administrator authority only from protected app metadata",()=>{
    expect(isPlatformAdmin({ role:"admin" })).toBe(true);
    expect(isPlatformAdmin({ role:"merchant" })).toBe(false);
    expect(isPlatformAdmin(undefined)).toBe(false);
  });
});
