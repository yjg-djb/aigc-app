import { describe, expect, it, vi } from "vitest";

import type { MobileApiClient, MobileApiResponse } from "../../apps/mobile/src/platform/network/apiClient.ts";
import {
  assertPublicContentFeedRevision,
  applyPublicContentAuthority,
  mergePublicContentFeedPage,
} from "../../apps/mobile/src/shared/content/publicContentFeedContinuity.ts";
import { createPublicContentRepository } from "../../apps/mobile/src/shared/content/publicContentRepository.ts";
import type { PublicContent } from "../../apps/mobile/src/shared/content/publicContentTypes.ts";

function content(id: string): PublicContent {
  return {
    id,
    kind: "scene",
    title: `作品 ${id}`,
    body: "",
    coverUrl: null,
    videoUrl: null,
    author: { id: "50000000-0000-4000-8000-000000000099", name: "创作者", avatarUrl: null },
    relatedProductIds: [],
    publicationVersion: 1,
    publishedAt: "2026-09-04T01:00:00.000Z",
    metrics: { saves: null, likes: 0, comments: 0, shares: 0 },
    viewer: { liked: false, saved: false, followingAuthor: false },
  };
}

function wireContent(item: PublicContent) {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    body: item.body,
    cover_url: item.coverUrl,
    video_url: item.videoUrl,
    author: { id: item.author.id, name: item.author.name, avatar_url: item.author.avatarUrl },
    related_product_ids: item.relatedProductIds,
    publication_version: item.publicationVersion,
    published_at: item.publishedAt,
    like_count: item.metrics.likes,
    comment_count: item.metrics.comments,
    share_count: item.metrics.shares,
    viewer_liked: item.viewer.liked,
    viewer_saved: item.viewer.saved,
    viewer_following: item.viewer.followingAuthor,
  };
}

const first = content("50000000-0000-4000-8000-000000000001");
const second = content("50000000-0000-4000-8000-000000000002");

describe("author follow continuity",()=>{
  it("updates every loaded work by the author without copying another work's reaction or count",()=>{
    const other={...content("other"),author:{...first.author,id:"other-author"}};
    const savedSecond={...second,viewer:{...second.viewer,saved:true},metrics:{...second.metrics,likes:12}};
    const authoritative={...first,viewer:{liked:true,saved:false,followingAuthor:true},metrics:{...first.metrics,likes:1}};
    const result=applyPublicContentAuthority([first,savedSecond,other],authoritative,false);
    expect(result).toEqual([authoritative,{...savedSecond,viewer:{...savedSecond.viewer,followingAuthor:true}},other]);
    expect(savedSecond.viewer.followingAuthor).toBe(false);
    expect(applyPublicContentAuthority(result,first,false)).toEqual([first,savedSecond,other]);
  });
  it("removes all unfollowed-author works from following while leaving other authors",()=>{
    const other={...second,author:{...second.author,id:"other-author"}};
    expect(applyPublicContentAuthority([first,second,other],first,true)).toEqual([other]);
    expect(applyPublicContentAuthority([first,second],first,true)).toEqual([]);
  });
});

function metadata<T>(data: T): MobileApiResponse<T> {
  return {
    data,
    status: 200,
    clientRequestId: "client-presentation",
    requestId: "server-presentation",
    traceId: "trace-presentation",
    idempotencyKey: null,
    idempotencyReplayed: null,
  };
}

describe("mobile public-content feed continuity", () => {
  it("merges one disjoint page without reordering server authority", () => {
    expect(mergePublicContentFeedPage([first], "cursor-1", { items: [second], nextCursor: "cursor-2" }, 100)).toEqual({
      items: [first, second],
      nextCursor: "cursor-2",
      capped: false,
    });
  });

  it("rejects cross-page overlap and a cursor that does not advance", () => {
    expect(() => mergePublicContentFeedPage([first], "cursor-1", { items: [first], nextCursor: null }, 100))
      .toThrow(expect.objectContaining({ code: "PUBLIC_CONTENT_FEED_CONTINUITY_INVALID" }));
    expect(() => mergePublicContentFeedPage([first], "cursor-1", { items: [second], nextCursor: "cursor-1" }, 100))
      .toThrow(expect.objectContaining({ code: "PUBLIC_CONTENT_FEED_CONTINUITY_INVALID" }));
  });

  it("caps retained rows and removes continuation", () => {
    expect(mergePublicContentFeedPage([first], "cursor-1", { items: [second], nextCursor: "cursor-2" }, 2)).toEqual({
      items: [first, second],
      nextCursor: null,
      capped: true,
    });
  });

  it("rejects a continuation started before a local authority update", () => {
    expect(() => assertPublicContentFeedRevision(3, 4)).toThrow(expect.objectContaining({
      code: "PUBLIC_CONTENT_FEED_PAGE_SUPERSEDED",
      details: { requestedRevision: 3, currentRevision: 4 },
    }));
    expect(() => assertPublicContentFeedRevision(4, 4)).not.toThrow();
  });

  it("rejects duplicate IDs within a decoded repository page", async () => {
    const repository = createPublicContentRepository({
      request: vi.fn(),
      requestWithMetadata: vi.fn().mockResolvedValue(metadata({ items: [wireContent(first), wireContent(first)], next_cursor: null })),
    } as MobileApiClient);

    await expect(repository.listRecommended({ limit: 2 })).rejects.toMatchObject({
      code: "PUBLIC_CONTENT_FEED_PAGE_INVALID",
      details: { duplicateIds: [first.id] },
    });
  });

  it("rejects oversized pages and a continuation cursor that does not advance", async () => {
    const cursor = "opaque-feed-cursor";
    const requestWithMetadata = vi.fn()
      .mockResolvedValueOnce(metadata({ items: [wireContent(first), wireContent(second)], next_cursor: null }))
      .mockResolvedValueOnce(metadata({ items: [wireContent(second)], next_cursor: cursor }));
    const repository = createPublicContentRepository({ request: vi.fn(), requestWithMetadata } as MobileApiClient);

    await expect(repository.listRecommended({ limit: 1 })).rejects.toMatchObject({
      code: "PUBLIC_CONTENT_FEED_PAGE_INVALID",
      details: { requestedLimit: 1, receivedCount: 2 },
    });
    await expect(repository.listRecommended({ limit: 1, cursor })).rejects.toMatchObject({
      code: "PUBLIC_CONTENT_FEED_PAGE_INVALID",
      details: { requestedCursor: cursor, nextCursor: cursor },
    });
  });
});
