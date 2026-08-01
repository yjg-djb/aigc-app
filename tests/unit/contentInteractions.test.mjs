import { readFile } from "node:fs/promises";
import path from "node:path";

import { describe,expect,it } from "vitest";

import {
  assertLocalActionRate,
  commentPresentationState,
  decodeCommentCursor,
  encodeCommentCursor,
  normalizeCommentBody,
  paginateLocalComments,
  publicCommentRecord,
} from "../../server/services/content-interactions.mjs";

const creationId="11111111-1111-4111-8111-111111111111";

describe("content interaction service boundary",() => {
  it("normalizes comment text and rejects empty or oversized input",() => {
    expect(normalizeCommentBody("  ＡＢＣ  ")).toBe("ABC");
    expect(() => normalizeCommentBody("   ")).toThrow(/1 至 1000/);
    expect(() => normalizeCommentBody("a".repeat(1001))).toThrow(/1 至 1000/);
  });

  it("uses opaque stable cursors and excludes moderated comments",() => {
    const rows=[
      { id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",creation_id:creationId,status:"published",moderation_status:"active",created_at:"2026-07-30T07:00:00.000Z" },
      { id:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",creation_id:creationId,status:"published",moderation_status:"active",created_at:"2026-07-30T06:00:00.000Z" },
      { id:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",creation_id:creationId,status:"published",moderation_status:"hidden",created_at:"2026-07-30T05:00:00.000Z" },
    ];
    const encoded=encodeCommentCursor(rows[0]);
    expect(encoded).not.toContain(rows[0].id);
    expect(paginateLocalComments(rows,creationId,decodeCommentCursor(encoded),20).map(item => item.id)).toEqual([rows[1].id]);
  });

  it("whitelists the public comment shape",() => {
    const record=publicCommentRecord({ id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",creation_id:creationId,parent_id:null,user_id:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",body:"公开评论",moderation_status:"active",created_at:"2026-07-30T07:00:00.000Z",source_event_key:"private",profiles:{ display_name:"用户",avatar_url:null } });
    expect(record).toMatchObject({ body:"公开评论",author:{ name:"用户" } });
    expect(record).not.toHaveProperty("source_event_key");
  });

  it("keeps reply context while redacting deleted or hidden parents",() => {
    const parent={ id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",creation_id:creationId,user_id:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",status:"deleted",moderation_status:"active",body:"private",created_at:"2026-07-30T07:00:00.000Z" };
    const reply={ id:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",creation_id:creationId,parent_id:parent.id,user_id:"dddddddd-dddd-4ddd-8ddd-dddddddddddd",status:"published",moderation_status:"active",body:"仍然可见的回复",created_at:"2026-07-30T06:00:00.000Z" };
    const rows=paginateLocalComments([parent,reply],creationId,null,20,"viewer");
    expect(rows.map(item => item.id)).toEqual([parent.id,reply.id]);
    expect(publicCommentRecord(parent)).toMatchObject({ body:"该评论已删除",presentation_state:"deleted",viewer_can_delete:false });
    expect(commentPresentationState({ status:"published",moderation_status:"hidden" })).toBe("hidden");
  });

  it("enforces local comment rate limits without blocking a permitted burst",() => {
    const events=Array.from({ length:12 },(_,index) => ({ user_id:"user-1",action:"comment",created_at:new Date(1_000_000-index).toISOString() }));
    expect(() => assertLocalActionRate(events.slice(0,11),{ userId:"user-1",action:"comment",max:12,windowMs:60000,now:1_000_000 })).not.toThrow();
    expect(() => assertLocalActionRate(events,{ userId:"user-1",action:"comment",max:12,windowMs:60000,now:1_000_000 })).toThrow(/频繁/);
  });
});

describe("content interaction migration security contract",() => {
  it("keeps state service-owned and event records append-only",async () => {
    const sql=await readFile(path.join(process.cwd(),"supabase/migrations/20260730070801_add_content_social_interactions.sql"),"utf8");
    expect(sql).toMatch(/alter table public\.content_follows enable row level security/i);
    expect(sql).toMatch(/alter table public\.content_reactions enable row level security/i);
    expect(sql).toMatch(/revoke all on public\.content_follows,public\.content_reactions,[\s\S]*from public,anon,authenticated,service_role/i);
    expect(sql).toMatch(/grant select,insert,update,delete on public\.content_follows,public\.content_reactions to service_role/i);
    expect(sql).toMatch(/before update or delete on public\.content_share_events/i);
    expect(sql).toMatch(/before update or delete on public\.content_interaction_events/i);
    expect(sql).not.toMatch(/grant (?:select|insert|update|delete|execute)[\s\S]*to authenticated/i);
  });

  it("uses indexed uniqueness, idempotent transactions and safe feed aggregation",async () => {
    const sql=await readFile(path.join(process.cwd(),"supabase/migrations/20260730070801_add_content_social_interactions.sql"),"utf8");
    expect(sql).toMatch(/primary key \(follower_id,creator_id\)/i);
    expect(sql).toMatch(/primary key \(user_id,creation_id,reaction_kind\)/i);
    expect(sql).toMatch(/content_comments_public_created_idx[\s\S]*where status='published' and moderation_status='active'/i);
    expect(sql).toMatch(/pg_advisory_xact_lock/i);
    expect(sql).toMatch(/CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT/i);
    expect(sql).toMatch(/security invoker set search_path = ''/i);
    expect(sql).toMatch(/p_following_only[\s\S]*viewer_follow\.creator_id is not null/i);
    expect(sql).toMatch(/share_event\.channel <> 'download'/i);
    expect(sql).toMatch(/p_moderation_status not in \('active','reviewing'\)/i);
    expect(sql).toMatch(/not between 8 and 180[\s\S]*p_source_event_key \|\| ':interaction'/i);
    expect(sql).toMatch(/jsonb_build_object\('comment_id',v_comment_id,'parent_id',p_parent_id,'moderation_status',p_moderation_status\)/i);
    expect(sql).not.toMatch(/jsonb_build_object\([^)]*p_body/i);
  });

  it("adds author deletion, report abuse controls and privacy-safe thread placeholders",async () => {
    const sql=await readFile(path.join(process.cwd(),"supabase/migrations/20260730080028_add_comment_governance_and_abuse_controls.sql"),"utf8");
    expect(sql).toMatch(/delete_content_comment_idempotent/i);
    expect(sql).toMatch(/v_comment\.user_id is distinct from p_user_id/i);
    expect(sql).toMatch(/set status='deleted',body='\[已删除\]'/i);
    expect(sql).toMatch(/CONTENT_COMMENT_RATE_LIMITED/i);
    expect(sql).toMatch(/CONTENT_REPORT_ALREADY_PENDING/i);
    expect(sql).toMatch(/CONTENT_REPORT_SELF_INVALID/i);
    expect(sql).toMatch(/created_at >= pg_catalog\.now\(\) - interval '1 hour'/i);
    expect(sql).toMatch(/list_public_content_comments_v2/i);
    expect(sql).toMatch(/该评论因违反社区规则已隐藏/);
    expect(sql).toMatch(/security invoker set search_path = ''/i);
    expect(sql).toMatch(/from public,anon,authenticated,service_role/i);
    expect(sql).not.toMatch(/grant execute[\s\S]*to (?:anon|authenticated)/i);
    expect(sql).not.toMatch(/reason,report_id[\s\S]*v_details/i);
  });
});
