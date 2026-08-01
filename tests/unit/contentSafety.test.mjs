import { describe, expect, it } from "vitest";

import { buildContentSafetyCases, publicReportRecord } from "../../server/routes/content-safety.mjs";

describe("content safety case read model", () => {
  it("returns a privacy-minimized receipt to the reporting consumer",() => {
    const receipt=publicReportRecord({ id:"report-1",resource_type:"comment",resource_id:"comment-1",category:"spam",status:"pending",created_at:"2026-07-30T08:00:00.000Z",details:"private context",request_fingerprint:"secret",source_event_key:"secret-event",assigned_to:"admin" });
    expect(receipt).toEqual({ id:"report-1",resource_type:"comment",resource_id:"comment-1",category:"spam",status:"pending",created_at:"2026-07-30T08:00:00.000Z" });
    expect(JSON.stringify(receipt)).not.toMatch(/private|secret|admin/);
  });

  it("groups reports, appeals, and immutable events around the moderated resource", () => {
    const cases = buildContentSafetyCases({
      creations:[{ id:"creation-1",user_id:"owner-1",title:"测试作品",status:"published",moderation_status:"hidden",payload:{ item:{ story:"作品说明",img:"private://creation/image.png" } },created_at:"2026-07-29T00:00:00.000Z" }],
      reports:[{ id:"report-1",resource_type:"creation",resource_id:"creation-1",category:"infringement",details:"疑似侵权",status:"resolved",created_at:"2026-07-29T01:00:00.000Z" }],
      appeals:[{ id:"appeal-1",resource_type:"creation",resource_id:"creation-1",reason:"已补授权",status:"pending",created_at:"2026-07-29T02:00:00.000Z" }],
      events:[{ id:"event-1",resource_type:"creation",resource_id:"creation-1",action:"hide",from_status:"reviewing",to_status:"hidden",reason:"未提供授权",created_at:"2026-07-29T01:30:00.000Z" }],
    });

    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({ title:"测试作品",body:"作品说明",image_url:null,moderation_status:"hidden" });
    expect(cases[0].active_appeal.id).toBe("appeal-1");
    expect(cases[0].events[0].action).toBe("hide");
  });

  it("does not expose ordinary active resources without reports or moderation history", () => {
    expect(buildContentSafetyCases({ creations:[{ id:"safe",status:"published",moderation_status:"active",payload:{},created_at:"2026-07-29T00:00:00.000Z" }] })).toEqual([]);
  });

  it("routes pending publication review into the safety queue without exposing private prompts", () => {
    const cases=buildContentSafetyCases({
      creations:[{
        id:"pending-publication",
        user_id:"owner-1",
        title:"私人标题",
        public_title:"公开标题",
        public_body:"仅供审核的公开说明",
        publication_status:"pending_review",
        moderation_status:"active",
        payload:{ prompt:"私人提示词",item:{ story:"私人说明",img:"storage://ai-assets/private/path.png" } },
        created_at:"2026-07-30T05:00:00.000Z",
      }],
    });

    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({ title:"公开标题",body:"仅供审核的公开说明",image_url:null,publication_status:"pending_review" });
    expect(JSON.stringify(cases[0])).not.toContain("私人提示词");
    expect(JSON.stringify(cases[0])).not.toContain("storage://");
  });

  it("routes rejected publication appeals only to creation cases with safe fields", () => {
    const cases=buildContentSafetyCases({
      creations:[{ id:"appealed-creation",user_id:"owner-1",public_title:"被驳回作品",public_body:"公开说明",publication_status:"rejected",moderation_status:"active",payload:{ prompt:"私人提示词" },created_at:"2026-07-30T05:00:00.000Z" }],
      comments:[{ id:"appealed-creation",creation_id:"other",body:"同 UUID 评论不应绑定作品申诉",moderation_status:"active",created_at:"2026-07-30T05:00:00.000Z" }],
      publicationAppeals:[{ id:"publication-appeal-1",creation_id:"appealed-creation",publication_version:2,submitted_by:"owner-1",reason:"作品为原创并已补充时间线",status:"pending",request_fingerprint:"secret-fingerprint",source_event_key:"secret-event",created_at:"2026-07-30T06:00:00.000Z",updated_at:"2026-07-30T06:00:00.000Z" }],
    });

    expect(cases).toHaveLength(1);
    expect(cases[0].resource_type).toBe("creation");
    expect(cases[0].active_publication_appeal).toMatchObject({ id:"publication-appeal-1",publication_version:2,status:"pending" });
    expect(JSON.stringify(cases[0])).not.toContain("secret-fingerprint");
    expect(JSON.stringify(cases[0])).not.toContain("secret-event");
    expect(JSON.stringify(cases[0])).not.toContain("私人提示词");
  });
});
