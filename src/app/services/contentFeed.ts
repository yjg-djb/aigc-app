import type { ProductItem } from "../domain/catalog";
import { getCreatorMeta, type ShareItem } from "../domain/content";
import { getPublicContent,listPublicContentFeed } from "./api/contentPublication";
import type { ContentFeedItem } from "./api/types";

export function mapContentFeedItem(item:ContentFeedItem,products:ProductItem[]):ShareItem | null {
  const product=products.find(candidate => candidate.remoteId === item.product?.id)
    ?? products.find(candidate => item.related_product_ids.includes(candidate.remoteId || ""));
  if (!product) return null;
  return {
    id:item.id,
    kind:item.kind,
    product,
    title:item.title,
    desc:item.body,
    creator:item.author.name,
    creatorId:item.author.id,
    avatarImg:item.author.avatar_url || getCreatorMeta("Zhang Wei").avatarImg,
    cover:item.cover_url,
    tag:"社区作品",
    category:product.type,
    price:product.price,
    likes:Number(item.like_count || 0),
    comments:Number(item.comment_count || 0),
    shares:Number(item.share_count || 0),
    viewerLiked:Boolean(item.viewer_liked),
    viewerSaved:Boolean(item.viewer_saved),
    viewerFollowing:Boolean(item.viewer_following),
    height:520,
    location:"IDO 社区",
    videoUrl:item.video_url || undefined,
    relatedProductIds:item.related_product_ids
      .map(id => products.find(candidate => candidate.remoteId === id)?.id)
      .filter((id):id is number => typeof id === "number"),
  };
}

export async function loadMappedContentFeed(products:ProductItem[],cursor:string | null,limit=20,feed:"recommend" | "following"="recommend") {
  const page=await listPublicContentFeed(cursor,limit,feed);
  return {
    items:page.items.map(item => mapContentFeedItem(item,products)).filter((item):item is ShareItem => Boolean(item)),
    nextCursor:page.next_cursor || null,
  };
}

export async function loadMappedContentItem(products:ProductItem[],creationId:string) {
  return mapContentFeedItem(await getPublicContent(creationId),products);
}
