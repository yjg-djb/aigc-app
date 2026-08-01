import { describe, expect, it } from "vitest";
import { commentSamplesFor } from "../../src/app/pages/DiscoverPage";
import { mapContentFeedItem } from "../../src/app/services/contentFeed";
import { HOME_VIDEO_STORIES } from "../../src/app/data/homeVideoStories";
import { productById } from "../../src/app/domain/catalog";
import { getCreatorMeta, type ShareItem } from "../../src/app/domain/content";

describe("discover content relationships", () => {
  it("uses sport comments for a snow story instead of jewelry copy", () => {
    const source = HOME_VIDEO_STORIES[0];
    const creator = getCreatorMeta(source.creatorMetaName);
    const story: ShareItem = {
      ...source,
      kind: "video",
      product: productById(source.productId),
      creatorId: creator.id,
      avatarImg: creator.avatarImg,
      price: productById(source.productId).price,
    };
    const comments = commentSamplesFor(story);
    const copy = comments.map(comment => comment.text).join(" ");

    expect(copy).toMatch(/雪|滑/);
    expect(copy).not.toMatch(/戒指|项链|送礼/);
  });

  it("maps only content attached to a known active catalog product", () => {
    const product={ ...productById(1),remoteId:"22222222-2222-4222-8222-222222222222" };
    const feedItem={
      id:"11111111-1111-4111-8111-111111111111",
      kind:"product" as const,
      title:"公开标题",
      body:"公开说明",
      cover_url:"/generated/11111111-1111-4111-8111-111111111111.webp",
      cover_expires_at:null,
      video_url:null,
      video_expires_at:null,
      author:{ id:"33333333-3333-4333-8333-333333333333",name:"公开作者",avatar_url:null },
      product:{ id:product.remoteId,name:product.title,category:product.type,cover_url:product.img,base_price:Number(product.price),currency:"CNY",customizable:true },
      related_product_ids:[product.remoteId],
      publication_version:1,
      published_at:"2026-07-30T05:00:00.000Z",
      like_count:17,
      comment_count:4,
      share_count:3,
      viewer_liked:true,
      viewer_saved:false,
      viewer_following:true,
    };

    expect(mapContentFeedItem(feedItem,[product])).toMatchObject({ id:feedItem.id,title:"公开标题",creatorId:feedItem.author.id,likes:17,comments:4,shares:3,viewerLiked:true,viewerSaved:false,viewerFollowing:true });
    expect(mapContentFeedItem({ ...feedItem,product:null,related_product_ids:[] },[product])).toBeNull();
  });
});
