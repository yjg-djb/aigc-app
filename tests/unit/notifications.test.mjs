import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe,expect,it } from "vitest";

import {
  enqueueLocalInteractionNotification,
  notificationTarget,
  paginateLocalNotifications,
  publicNotificationRecord,
} from "../../server/services/notifications.mjs";

const userId="11111111-1111-4111-8111-111111111111";
const actorId="22222222-2222-4222-8222-222222222222";
const creationId="33333333-3333-4333-8333-333333333333";

describe("notification service boundary",()=>{
  it("returns only whitelisted fields and safe internal targets",()=>{
    const record=publicNotificationRecord({ id:"44444444-4444-4444-8444-444444444444",user_id:userId,type:"content_reply",category:"interaction",title:"回复",body:"安全摘要",data:{ creation_id:creationId,comment_id:"55555555-5555-4555-8555-555555555555",url:"https://evil.example" },source_event_key:"private",request_fingerprint:"private",is_read:false,created_at:"2026-07-30T08:00:00.000Z" });
    expect(record).toMatchObject({ category:"interaction",target:{ type:"content",resource_id:creationId } });
    expect(record).not.toHaveProperty("user_id");
    expect(record).not.toHaveProperty("data");
    expect(record).not.toHaveProperty("source_event_key");
    expect(JSON.stringify(record)).not.toContain("evil.example");
    expect(notificationTarget({ target_type:"content",target_resource_id:"javascript:alert(1)" })).toBeNull();
  });

  it("honors account preferences, self-action suppression and source deduplication",()=>{
    const db={ notifications:[],notificationPreferences:[{ user_id:userId,follow_enabled:false,interaction_enabled:true }] };
    expect(enqueueLocalInteractionNotification(db,{ recipientId:userId,actorId,kind:"follow",sourceEventKey:"notify:follow" })).toBeNull();
    expect(enqueueLocalInteractionNotification(db,{ recipientId:userId,actorId:userId,kind:"like",creationId,sourceEventKey:"notify:self" })).toBeNull();
    expect(enqueueLocalInteractionNotification(db,{ recipientId:userId,actorId,kind:"reply",creationId,commentId:"55555555-5555-4555-8555-555555555555",sourceEventKey:"notify:reply" })).not.toBeNull();
    expect(enqueueLocalInteractionNotification(db,{ recipientId:userId,actorId,kind:"reply",creationId,sourceEventKey:"notify:reply" })).toBeNull();
    expect(db.notifications).toHaveLength(1);
    expect(db.notifications[0].data).not.toHaveProperty("body");
    expect(db.notifications[0]).not.toHaveProperty("actor_id");
  });

  it("paginates within the current account and category",()=>{
    const rows=[
      { id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",user_id:userId,type:"content_like",category:"interaction",created_at:"2026-07-30T08:00:00.000Z" },
      { id:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",user_id:actorId,type:"content_like",category:"interaction",created_at:"2026-07-30T09:00:00.000Z" },
      { id:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",user_id:userId,type:"order",category:"order",created_at:"2026-07-30T07:00:00.000Z" },
    ];
    expect(paginateLocalNotifications(rows,{ userId,category:"interaction",cursor:null,limit:20 }).map(item=>item.id)).toEqual([rows[0].id]);
  });
});

describe("notification and abuse migration contract",()=>{
  it("keeps preferences and delivery service-owned with transactional deduplication",async()=>{
    const sql=await readFile(path.join(process.cwd(),"supabase/migrations/20260730084852_add_interaction_notifications_and_abuse_limits.sql"),"utf8");
    expect(sql).toMatch(/alter table public\.notification_preferences enable row level security/i);
    expect(sql).toMatch(/revoke all on public\.notifications,public\.notification_preferences[\s\S]*from public,anon,authenticated,service_role/i);
    expect(sql).toMatch(/notifications_source_event_key_idx[\s\S]*where source_event_key is not null/i);
    expect(sql).toMatch(/on conflict\(source_event_key\)[\s\S]*do nothing/i);
    expect(sql).toMatch(/security invoker set search_path = ''/i);
    expect(sql).not.toMatch(/grant (?:select|insert|update|delete|execute)[\s\S]*to (?:anon|authenticated)/i);
  });

  it("enforces follow, reaction and share limits without copying comment text",async()=>{
    const sql=await readFile(path.join(process.cwd(),"supabase/migrations/20260730084852_add_interaction_notifications_and_abuse_limits.sql"),"utf8");
    expect(sql).toMatch(/CONTENT_FOLLOW_RATE_LIMITED/);
    expect(sql).toMatch(/CONTENT_REACTION_RATE_LIMITED/);
    expect(sql).toMatch(/CONTENT_SHARE_RATE_LIMITED/);
    expect(sql).toMatch(/count\(\*\) >= 30[\s\S]*interval '1 hour'/i);
    expect(sql).toMatch(/count\(\*\) >= 120[\s\S]*interval '1 hour'/i);
    expect(sql).toMatch(/count\(\*\) >= 60[\s\S]*interval '1 hour'/i);
    expect(sql).toMatch(/评论正文不会进入通知元数据/);
    expect(sql).not.toMatch(/enqueue_interaction_notification\([\s\S]{0,300}p_body/i);
  });
});
