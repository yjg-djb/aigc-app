import { describe,expect,it,vi } from "vitest";

import type { MobileApiClient,MobileApiResponse } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createMobileNotificationRepository } from "../../apps/mobile/src/shared/notifications/notificationRepository.ts";

const notification="93000000-0000-4000-8000-000000000001",key="93000000-0000-4000-8000-000000000002";
function response<T>(data:T,receiptKey:string|null=key,replayed:boolean|null=false):MobileApiResponse<T>{return{data,status:200,clientRequestId:"client-1",requestId:"request-1",traceId:"trace-1",idempotencyKey:receiptKey,idempotencyReplayed:replayed};}
function authority<T>(data:T,status=200,requestId:string|null="request-1"):MobileApiResponse<T>{return{data,status,clientRequestId:"client-1",requestId,traceId:"trace-1",idempotencyKey:null,idempotencyReplayed:null};}
function client(overrides:Partial<MobileApiClient>={}):MobileApiClient{return{request:vi.fn(),requestWithMetadata:vi.fn(),...overrides};}

describe("mobile notification repository",()=>{
  it("decodes a bounded authoritative page and rejects inconsistent continuation state",async()=>{
    const requestWithMetadata=vi.fn().mockResolvedValue(authority({items:[{id:notification,type:"order",title:"订单更新",body:"订单已确认",is_read:false,created_at:"2026-09-02T08:00:00.123456Z"}],next_cursor:null,has_more:false,unread_count:1})),repository=createMobileNotificationRepository(client({requestWithMetadata}));
    await expect(repository.listPage({limit:20})).resolves.toMatchObject({value:{items:[{id:notification,isRead:false}],nextCursor:null,hasMore:false,unreadCount:1},requestId:"request-1",traceId:"trace-1"});
    expect(requestWithMetadata).toHaveBeenCalledWith("/api/notifications?limit=20",{auth:"required"});
    await expect(repository.listPage({limit:51})).rejects.toMatchObject({code:"INVALID_NOTIFICATION_PAGE_LIMIT"});
    const invalid=createMobileNotificationRepository(client({requestWithMetadata:vi.fn().mockResolvedValue(authority({items:[],next_cursor:null,has_more:true,unread_count:0}))}));
    await expect(invalid.listPage()).rejects.toMatchObject({code:"NOTIFICATION_RESPONSE_INVALID"});
    const oversized=createMobileNotificationRepository(client({requestWithMetadata:vi.fn().mockResolvedValue(authority({items:[
      {id:notification,type:"order",title:"订单更新",body:"订单已确认",is_read:false,created_at:"2026-09-02T08:00:00Z"},
      {id:"93000000-0000-4000-8000-000000000003",type:"order",title:"订单更新 2",body:"订单已确认",is_read:false,created_at:"2026-09-02T07:00:00Z"},
    ],next_cursor:null,has_more:false,unread_count:2}))}));
    await expect(oversized.listPage({limit:1})).rejects.toMatchObject({code:"NOTIFICATION_PAGE_LIMIT_EXCEEDED"});
    const duplicate=createMobileNotificationRepository(client({requestWithMetadata:vi.fn().mockResolvedValue(authority({items:[
      {id:notification,type:"order",title:"订单更新",body:"订单已确认",is_read:false,created_at:"2026-09-02T08:00:00Z"},
      {id:notification,type:"order",title:"订单更新",body:"订单已确认",is_read:false,created_at:"2026-09-02T08:00:00Z"},
    ],next_cursor:null,has_more:false,unread_count:1}))}));
    await expect(duplicate.listPage()).rejects.toMatchObject({code:"NOTIFICATION_RESPONSE_INVALID"});
    await expect(createMobileNotificationRepository(client({requestWithMetadata:vi.fn().mockResolvedValue(authority({items:[],next_cursor:null,has_more:false,unread_count:0},200,null))})).listPage()).rejects.toMatchObject({code:"NOTIFICATION_AUTHORITY_METADATA_INVALID",traceId:"trace-1"});
    await expect(createMobileNotificationRepository(client({requestWithMetadata:vi.fn().mockResolvedValue(authority({follow_enabled:true,interaction_enabled:true,include_message_preview:true,version:1,updated_at:null},201))})).getPreferences()).rejects.toMatchObject({code:"NOTIFICATION_AUTHORITY_METADATA_INVALID",status:201});
  });

  it("sends exact ids and validates the idempotency receipt",async()=>{
    const requestWithMetadata=vi.fn().mockResolvedValue(response({ok:true,updated_count:1,notification_ids:[notification]})),repository=createMobileNotificationRepository(client({requestWithMetadata}));
    await expect(repository.markRead([notification],key)).resolves.toMatchObject({value:{updatedCount:1,notificationIds:[notification]},idempotencyKey:key,replayed:false,requestId:"request-1"});
    expect(requestWithMetadata).toHaveBeenCalledWith("/api/notifications/read",expect.objectContaining({method:"PATCH",auth:"required",idempotencyKey:key,body:{ids:[notification],idempotency_key:key}}));
    await expect(createMobileNotificationRepository(client({requestWithMetadata:vi.fn().mockResolvedValue(response({ok:true,updated_count:1,notification_ids:[notification]},null,null))})).markRead([notification],key)).rejects.toMatchObject({code:"NOTIFICATION_IDEMPOTENCY_RECEIPT_INVALID"});
    await expect(repository.markRead([],key)).rejects.toMatchObject({code:"INVALID_NOTIFICATION_READ_COUNT"});
  });

  it("requires expected version and returns versioned preferences only with a receipt",async()=>{
    const payload={follow_enabled:false,interaction_enabled:true,include_message_preview:false,version:4,updated_at:"2026-09-02T09:00:00Z"},requestWithMetadata=vi.fn().mockResolvedValue(response(payload)),repository=createMobileNotificationRepository(client({requestWithMetadata}));
    await expect(repository.updatePreferences({followEnabled:false,interactionEnabled:true,includeMessagePreview:false},3,key)).resolves.toMatchObject({value:{followEnabled:false,interactionEnabled:true,includeMessagePreview:false,version:4},idempotencyKey:key});
    expect(requestWithMetadata).toHaveBeenCalledWith("/api/notifications/preferences",expect.objectContaining({body:{follow_enabled:false,interaction_enabled:true,include_message_preview:false,expected_version:3,idempotency_key:key}}));
    await expect(repository.updatePreferences({followEnabled:false,interactionEnabled:true,includeMessagePreview:false},0,key)).rejects.toMatchObject({code:"INVALID_NOTIFICATION_PREFERENCE_VERSION"});
  });
});
