import { describe,expect,it,vi } from "vitest";

import type { MobileApiClient,MobileApiResponse } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createPublicContentRepository } from "../../apps/mobile/src/shared/content/publicContentRepository.ts";

const contentId="50000000-0000-4000-8000-000000000001",key="50000000-0000-5000-8000-000000000002";
function response<T>(data:T,requestId:string|null="server-write",status=200):MobileApiResponse<T>{return{data,status,clientRequestId:"client-write",requestId,traceId:"trace-write",idempotencyKey:key,idempotencyReplayed:false};}
function repository(result:MobileApiResponse<unknown>){return createPublicContentRepository({request:vi.fn(),requestWithMetadata:vi.fn().mockResolvedValue(result)} as MobileApiClient);}

describe("mobile public-content mutation receipts",()=>{
  it("returns server receipt evidence with the decoded interaction value",async()=>{await expect(repository(response({kind:"like",active:true})).setReaction(contentId,"like",true,key)).resolves.toEqual({value:true,idempotencyKey:key,replayed:false,requestId:"server-write",traceId:"trace-write"});});
  it("requires a server Request ID before accepting the payload",async()=>{await expect(repository(response({active:true},null)).setFollow(contentId,true,key)).rejects.toMatchObject({code:"CONTENT_IDEMPOTENCY_RECEIPT_INVALID",traceId:"trace-write",details:{requestId:null}});});
  it("retains the 201 comment receipt after normalizing assets",async()=>{
    const comment={id:"50000000-0000-4000-8000-000000000003",creation_id:contentId,parent_id:null,author:{id:contentId,name:"用户",avatar_url:"/avatar.webp"},body:"评论",moderation_status:"active",presentation_state:"active",viewer_can_delete:true,created_at:"2026-09-04T01:00:00Z"};
    await expect(createPublicContentRepository({request:vi.fn(),requestWithMetadata:vi.fn().mockResolvedValue(response(comment,"server-comment",201))} as MobileApiClient,{publicAssetOrigin:"https://staging.example.test"}).createComment(contentId,"评论",null,key)).resolves.toMatchObject({value:{id:comment.id,author:{avatarUrl:"https://staging.example.test/avatar.webp"}},requestId:"server-comment"});
  });

  it.each([200, 201])("reads the server recommendation result for HTTP %i", async status => {
    for (const recorded of [true, false]) {
      const payload = { recorded, channel: "recommend" };
      await expect(repository(response(payload, "server-share", status)).recordShare(contentId, "recommend", key))
        .resolves.toEqual(payload);
    }
  });

  it.each([null, {}, { recorded: "true", channel: "recommend" }, { recorded: true, channel: "system_share" }])(
    "rejects a missing or mismatched recommendation receipt (%j)",
    async payload => {
      await expect(repository(response(payload)).recordShare(contentId, "recommend", key))
        .rejects.toMatchObject({ code: "INVALID_PUBLIC_CONTENT_RESPONSE", traceId: "trace-write" });
    },
  );

});
