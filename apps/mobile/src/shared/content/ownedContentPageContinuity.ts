import { MobileApiError } from "../../platform/network/apiError.ts";
import type { OwnedContentPublication,OwnedContentPublicationPage } from "./ownedContentTypes.ts";

export type OwnedContentPageMerge={
  readonly items:readonly OwnedContentPublication[];
  readonly nextCursor:string|null;
  readonly capped:boolean;
};

function sorted(items:readonly OwnedContentPublication[]):readonly OwnedContentPublication[]{return[...items].sort((left,right)=>right.updatedAt.localeCompare(left.updatedAt)||right.id.localeCompare(left.id));}

export function mergeOwnedContentAuthorityPage(current:readonly OwnedContentPublication[],requestedCursor:string,page:OwnedContentPublicationPage,maxLoaded:number):OwnedContentPageMerge{
  const existing=new Set(current.map(item=>item.id)),duplicateIds=page.items.filter(item=>existing.has(item.id)).map(item=>item.id);
  if(duplicateIds.length||page.nextCursor===requestedCursor)throw new MobileApiError({kind:"protocol",code:"OWNED_CONTENT_PAGE_CONTINUITY_INVALID",message:"个人作品续页与已加载范围重叠或游标未推进。",details:{duplicateIds,requestedCursor,nextCursor:page.nextCursor}});
  const merged=sorted([...current,...page.items]),capped=merged.length>maxLoaded||(merged.length===maxLoaded&&page.nextCursor!==null);
  return{items:merged.slice(0,maxLoaded),nextCursor:capped?null:page.nextCursor,capped};
}
