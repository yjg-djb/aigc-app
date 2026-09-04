import { describe,expect,it } from "vitest";

import { mergeOwnedContentAuthorityPage } from "../../apps/mobile/src/shared/content/ownedContentPageContinuity.ts";
import type { OwnedContentPublication } from "../../apps/mobile/src/shared/content/ownedContentTypes.ts";

function publication(id:string,updatedAt:string):OwnedContentPublication{return{id,title:id,body:"说明",kind:"design",creationStatus:"draft",publicationStatus:"draft",moderationStatus:"active",visibility:"private",publicationVersion:0,policyDecision:"allow",reviewNote:null,coverAssetRef:null,videoAssetRef:null,relatedProductIds:[],publishedAt:null,createdAt:updatedAt,updatedAt};}
const first=publication("51000000-0000-4000-8000-000000000001","2026-09-04T02:00:00.000Z"),second=publication("51000000-0000-4000-8000-000000000002","2026-09-04T01:00:00.000Z");

describe("mobile owned-content page continuity",()=>{
  it("merges one disjoint continuation within the memory bound",()=>{expect(mergeOwnedContentAuthorityPage([first],"cursor-1",{items:[second],nextCursor:"cursor-2"},100)).toEqual({items:[first,second],nextCursor:"cursor-2",capped:false});});
  it("rejects cross-page duplicates and non-advancing cursors",()=>{
    expect(()=>mergeOwnedContentAuthorityPage([first],"cursor-1",{items:[first],nextCursor:null},100)).toThrow(expect.objectContaining({code:"OWNED_CONTENT_PAGE_CONTINUITY_INVALID"}));
    expect(()=>mergeOwnedContentAuthorityPage([first],"cursor-1",{items:[second],nextCursor:"cursor-1"},100)).toThrow(expect.objectContaining({code:"OWNED_CONTENT_PAGE_CONTINUITY_INVALID"}));
  });
  it("caps retained rows and removes continuation",()=>{expect(mergeOwnedContentAuthorityPage([first],"cursor-1",{items:[second],nextCursor:"cursor-2"},2)).toMatchObject({items:[first,second],nextCursor:null,capped:true});});
});
