import { describe, expect, it } from "vitest";

import { mergeNotificationAuthorityPage } from "../../apps/mobile/src/shared/notifications/notificationPageContinuity.ts";

const first={id:"93000000-0000-4000-8000-000000000001",type:"order",title:"一",body:"一",isRead:false,createdAt:"2026-09-04T02:00:00.000Z"};
const second={id:"93000000-0000-4000-8000-000000000002",type:"order",title:"二",body:"二",isRead:true,createdAt:"2026-09-04T01:00:00.000Z"};

describe("mobile notification page continuity",()=>{
  it("appends one disjoint page and preserves its continuation authority",()=>{
    expect(mergeNotificationAuthorityPage([first],"cursor-1",{items:[second],nextCursor:"cursor-2",hasMore:true,unreadCount:1},100)).toEqual({items:[first,second],nextCursor:"cursor-2",unreadCount:1,capped:false});
  });

  it("rejects cross-page duplicates and a non-advancing cursor",()=>{
    expect(()=>mergeNotificationAuthorityPage([first],"cursor-1",{items:[first],nextCursor:null,hasMore:false,unreadCount:1},100)).toThrow(expect.objectContaining({code:"NOTIFICATION_PAGE_CONTINUITY_INVALID"}));
    expect(()=>mergeNotificationAuthorityPage([first],"cursor-1",{items:[second],nextCursor:"cursor-1",hasMore:true,unreadCount:1},100)).toThrow(expect.objectContaining({code:"NOTIFICATION_PAGE_CONTINUITY_INVALID"}));
  });

  it("caps the retained set without exposing a cursor that would exceed memory",()=>{
    expect(mergeNotificationAuthorityPage([first],"cursor-1",{items:[second],nextCursor:"cursor-2",hasMore:true,unreadCount:0},2)).toMatchObject({items:[first,second],nextCursor:null,capped:true});
  });
});
