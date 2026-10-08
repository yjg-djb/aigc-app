import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicContent, PublicContentFeedPage } from "./publicContentTypes.ts";

export type PublicContentFeedMerge = {
  readonly items: readonly PublicContent[];
  readonly nextCursor: string | null;
  readonly capped: boolean;
};

/** A follow belongs to an author; likes, saves and counts still belong to each work. */
export function applyPublicContentAuthority(current:readonly PublicContent[],content:PublicContent,followingOnly:boolean):readonly PublicContent[] {
  if(followingOnly&&!content.viewer.followingAuthor)return current.filter(item=>item.author.id!==content.author.id);
  return current.map(item=>item.id===content.id?{...content,...(item.publicationVersion===content.publicationVersion&&item.recommendation?{recommendation:item.recommendation}:{})}:item.author.id===content.author.id
    ? {...item,viewer:{...item.viewer,followingAuthor:content.viewer.followingAuthor}}:item);
}

export function assertPublicContentFeedRevision(requested: number, current: number): void {
  if (requested !== current) {
    throw new MobileApiError({
      kind: "protocol",
      code: "PUBLIC_CONTENT_FEED_PAGE_SUPERSEDED",
      message: "互动状态已在续页期间更新，请从当前权威内容流继续。",
      details: { requestedRevision: requested, currentRevision: current },
    });
  }
}

export function mergePublicContentFeedPage(
  current: readonly PublicContent[],
  requestedCursor: string,
  page: PublicContentFeedPage,
  maxLoaded: number,
): PublicContentFeedMerge {
  const existing = new Set(current.map((item) => item.id));
  const duplicateIds = page.items.filter((item) => existing.has(item.id)).map((item) => item.id);
  if (duplicateIds.length > 0 || page.nextCursor === requestedCursor) {
    throw new MobileApiError({
      kind: "protocol",
      code: "PUBLIC_CONTENT_FEED_CONTINUITY_INVALID",
      message: "内容流续页与已加载范围重叠或游标没有推进。",
      details: { duplicateIds, requestedCursor, nextCursor: page.nextCursor },
    });
  }
  const merged = [...current, ...page.items];
  const capped = merged.length > maxLoaded || (merged.length === maxLoaded && page.nextCursor !== null);
  return {
    items: merged.slice(0, maxLoaded),
    nextCursor: capped ? null : page.nextCursor,
    capped,
  };
}
