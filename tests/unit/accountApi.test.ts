import { beforeEach,describe,expect,it,vi } from "vitest";

const apiRequest=vi.hoisted(()=>vi.fn());
vi.mock("../../src/app/services/api/client",()=>({ apiRequest }));

import {
  cancelAccountDeletion,
  downloadAccountDataExport,
  getAccountCenter,
  getAccountPreferences,
  requestAccountDataExport,
  requestAccountDeletion,
  updateAccountPreferences,
  updateAccountProfile,
} from "../../src/app/services/api/account";

describe("account API",()=>{
  beforeEach(()=>apiRequest.mockReset().mockResolvedValue({}));

  it("uses bounded account endpoints without placing identifiers in query strings",async()=>{
    await getAccountCenter();
    await getAccountPreferences();
    await updateAccountProfile({ expected_version:2,display_name:"IDO 用户",bio:null,avatar_url:null,avatar_object_path:null,idempotency_key:"11111111-1111-4111-8111-111111111111" });
    await updateAccountPreferences({ auto_save_creations:true,publish_public_by_default:false,personalized_recommendations:false,analytics_consent:false,discoverable_profile:true,version:2,updated_at:null,expected_version:2,idempotency_key:"22222222-2222-4222-8222-222222222222" });
    await requestAccountDataExport("33333333-3333-4333-8333-333333333333");
    await downloadAccountDataExport("44444444-4444-4444-8444-444444444444");
    await requestAccountDeletion("55555555-5555-4555-8555-555555555555");
    await cancelAccountDeletion({ request_id:"66666666-6666-4666-8666-666666666666",expected_version:1,idempotency_key:"77777777-7777-4777-8777-777777777777" });
    expect(apiRequest.mock.calls.map(call=>call[0])).toEqual([
      "/api/account","/api/account/preferences","/api/account/profile","/api/account/preferences","/api/account/exports",
      "/api/account/exports/44444444-4444-4444-8444-444444444444/download","/api/account/deletion",
      "/api/account/deletion/66666666-6666-4666-8666-666666666666",
    ]);
    expect(apiRequest.mock.calls[3][1].body).not.toContain("updated_at");
    expect(apiRequest.mock.calls[3][1].body).not.toContain('"version"');
  });
});
