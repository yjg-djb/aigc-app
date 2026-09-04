import { describe,expect,it,vi } from "vitest";

import type { MobileApiClient,MobileApiResponse } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createOwnedContentRepository } from "../../apps/mobile/src/shared/content/ownedContentRepository.ts";

const id="51000000-0000-4000-8000-000000000001";
const publication={id,title:"作品",body:"说明",kind:"design",creation_status:"draft",publication_status:"draft",moderation_status:"active",visibility:"private",publication_version:0,policy_decision:"allow",review_note:null,cover_asset_ref:null,video_asset_ref:null,related_product_ids:[],published_at:null,created_at:"2026-09-04T01:00:00.000Z",updated_at:"2026-09-04T01:00:00.000Z"};
function response<T>(data:T,status=200,requestId:string|null="server-read"):MobileApiResponse<T>{return{data,status,clientRequestId:"client-read",requestId,traceId:"trace-read",idempotencyKey:null,idempotencyReplayed:null};}
function repository(result:MobileApiResponse<unknown>){return createOwnedContentRepository({request:vi.fn(),requestWithMetadata:vi.fn().mockResolvedValue(result)} as MobileApiClient);}

describe("mobile owned-content authority reads",()=>{
  it("retains server evidence for bounded list and exact item reads",async()=>{
    await expect(repository(response({items:[publication],next_cursor:null})).listPublicationPage({limit:1})).resolves.toMatchObject({value:{items:[{id}],nextCursor:null},requestId:"server-read",traceId:"trace-read"});
    await expect(repository(response(publication)).getPublication(id)).resolves.toMatchObject({value:{id},requestId:"server-read"});
  });

  it("rejects missing metadata and oversized pages before authority acceptance",async()=>{
    await expect(repository(response({items:[],next_cursor:null},200,null)).listPublicationPage()).rejects.toMatchObject({code:"OWNED_CONTENT_AUTHORITY_METADATA_INVALID",traceId:"trace-read"});
    await expect(repository(response({items:[publication,{...publication,id:"51000000-0000-4000-8000-000000000002"}],next_cursor:null})).listPublicationPage({limit:1})).rejects.toMatchObject({code:"OWNED_CONTENT_PAGE_LIMIT_EXCEEDED"});
  });

  it("rejects a decoded item that does not match the requested creation",async()=>{
    await expect(repository(response({...publication,id:"51000000-0000-4000-8000-000000000099"})).getPublication(id)).rejects.toMatchObject({code:"OWNED_CONTENT_AUTHORITY_TARGET_MISMATCH",details:{expectedId:id}});
  });
});
