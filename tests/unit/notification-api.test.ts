import { beforeEach,describe,expect,it,vi } from "vitest";

const {apiRequest,apiRequestWithMetadata}=vi.hoisted(()=>({apiRequest:vi.fn(),apiRequestWithMetadata:vi.fn()}));
vi.mock("../../src/app/services/httpClient",()=>({apiRequest,apiRequestWithMetadata}));

import { listNotifications,markNotificationsRead,setNotificationPreferences } from "../../src/app/features/notifications/api.ts";

const key="94000000-0000-4000-8000-000000000001",notification="94000000-0000-4000-8000-000000000002";

describe("web notification api authority",()=>{
  beforeEach(()=>{apiRequest.mockReset();apiRequestWithMetadata.mockReset();});
  it("forwards cursor and strict page size",async()=>{apiRequest.mockResolvedValue({items:[],next_cursor:null,has_more:false,unread_count:0});await listNotifications({cursor:"opaque-cursor",limit:20});expect(apiRequest).toHaveBeenCalledWith("/api/notifications?cursor=opaque-cursor&limit=20");});
  it("requires a matching read receipt",async()=>{apiRequestWithMetadata.mockResolvedValue({data:{ok:true,updated_count:1,notification_ids:[notification]},idempotencyKey:key,idempotencyReplayed:false});await expect(markNotificationsRead([notification],key)).resolves.toMatchObject({updated_count:1});expect(apiRequestWithMetadata).toHaveBeenCalledWith("/api/notifications/read",expect.objectContaining({headers:{"Idempotency-Key":key},body:JSON.stringify({ids:[notification],idempotency_key:key})}));apiRequestWithMetadata.mockResolvedValue({data:{},idempotencyKey:null,idempotencyReplayed:null});await expect(markNotificationsRead([notification],key)).rejects.toThrow(/回执校验失败/u);});
  it("sends expected version and validates preference receipt",async()=>{apiRequestWithMetadata.mockResolvedValue({data:{version:2},idempotencyKey:key,idempotencyReplayed:true});await setNotificationPreferences({follow_enabled:true,interaction_enabled:false,include_message_preview:true},1,key);expect(apiRequestWithMetadata).toHaveBeenCalledWith("/api/notifications/preferences",expect.objectContaining({body:JSON.stringify({follow_enabled:true,interaction_enabled:false,include_message_preview:true,expected_version:1,idempotency_key:key})}));});
});
