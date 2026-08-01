import { beforeEach,describe,expect,it,vi } from "vitest";

const apiRequest=vi.hoisted(()=>vi.fn());
vi.mock("../../src/app/services/api/client",()=>({ apiRequest }));

import { getNotificationPreferences,listNotifications,markNotificationsRead,updateNotificationPreferences } from "../../src/app/services/api/notifications";

describe("notification API",()=>{
  beforeEach(()=>apiRequest.mockReset().mockResolvedValue({}));

  it("encodes category pagination and uses bounded mutation payloads",async()=>{
    await listNotifications({ category:"interaction",cursor:"opaque+/cursor=",limit:20 });
    await markNotificationsRead(["11111111-1111-4111-8111-111111111111"]);
    await getNotificationPreferences();
    await updateNotificationPreferences({ follow_enabled:false,interaction_enabled:true,include_message_preview:false });
    expect(apiRequest.mock.calls).toEqual([
      ["/api/notifications?limit=20&category=interaction&cursor=opaque%2B%2Fcursor%3D"],
      ["/api/notifications/read",expect.objectContaining({ method:"PATCH",body:expect.stringContaining("11111111") })],
      ["/api/notifications/preferences"],
      ["/api/notifications/preferences",expect.objectContaining({ method:"PATCH",body:expect.stringContaining("follow_enabled") })],
    ]);
  });
});
