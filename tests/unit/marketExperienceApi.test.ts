import { beforeEach,describe,expect,it,vi } from "vitest";

const apiRequest=vi.hoisted(()=>vi.fn());
vi.mock("../../src/app/services/api/client",()=>({ apiRequest }));

import { getPublicMarketExperience,listAdminMarketExperience,transitionMarketExperienceVersion } from "../../src/app/services/api/marketExperience";

describe("market experience API",()=>{
  beforeEach(()=>apiRequest.mockReset().mockResolvedValue({}));

  it("bounds public pagination and encodes opaque cursors",async()=>{
    await getPublicMarketExperience("opaque+/cursor=",100);
    expect(apiRequest).toHaveBeenCalledWith("/api/market/experience?limit=50&cursor=opaque%2B%2Fcursor%3D");
  });

  it("keeps platform operations on explicit admin endpoints",async()=>{
    await listAdminMarketExperience();
    await transitionMarketExperienceVersion("11111111-1111-4111-8111-111111111111","publish","完成资质复核","idem-key");
    expect(apiRequest.mock.calls).toEqual([
      ["/api/admin/market-experience"],
      ["/api/admin/market-experience/11111111-1111-4111-8111-111111111111/transition",expect.objectContaining({ method:"POST",body:expect.stringContaining('"action":"publish"') })],
    ]);
  });
});
