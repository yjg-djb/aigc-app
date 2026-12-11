import { describe, expect, it, vi } from "vitest";

import type { MobileApiClient, MobileApiResponse } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { decodePublicContent } from "../../apps/mobile/src/shared/content/publicContentDecoder.ts";
import { createPublicContentRepository } from "../../apps/mobile/src/shared/content/publicContentRepository.ts";

const contentId = "50000000-0000-4000-8000-000000000001";
const otherContentId = "50000000-0000-4000-8000-000000000002";

const content = {
  id: contentId,
  kind: "scene",
  title: "雪线客厅",
  body: "真实公开作品",
  cover_url: "/content/cover.webp",
  video_url: null,
  author: { id: "50000000-0000-4000-8000-000000000003", name: "创作者", avatar_url: null },
  related_product_ids: [],
  publication_version: 1,
  published_at: "2026-09-04T01:00:00.000Z",
  like_count: 3,
  comment_count: 1,
  share_count: 0,
  viewer_liked: true,
  viewer_saved: false,
  viewer_following: true,
};

const comment = {
  id: "50000000-0000-4000-8000-000000000004",
  creation_id: contentId,
  parent_id: null,
  author: { id: "50000000-0000-4000-8000-000000000005", name: "用户", avatar_url: null },
  body: "真实评论",
  moderation_status: "active",
  presentation_state: "active",
  viewer_can_delete: true,
  created_at: "2026-09-04T01:01:00.000Z",
};

function metadata<T>(data: T, overrides: Partial<MobileApiResponse<T>> = {}): MobileApiResponse<T> {
  return {
    data,
    status: 200,
    clientRequestId: "client-authority",
    requestId: "server-authority",
    traceId: "trace-authority",
    idempotencyKey: null,
    idempotencyReplayed: null,
    ...overrides,
  };
}

describe("mobile public-content authority reads", () => {
  it("keeps anonymous presentation reads separate from authenticated authority reads", async () => {
    const request = vi.fn();
    const requestWithMetadata = vi.fn().mockImplementation((_path: string, options: { readonly auth: string }) => Promise.resolve(metadata(content, {
      requestId: options.auth === "optional" ? "server-presentation" : "server-authority",
    })));
    const repository = createPublicContentRepository({ request, requestWithMetadata } as MobileApiClient, {
      publicAssetOrigin: "https://staging.example.test",
    });

    await expect(repository.getContent(contentId.toUpperCase())).resolves.toMatchObject({
      value: { id: contentId, coverUrl: "https://staging.example.test/content/cover.webp" },
      scope: "public-content-detail",
      requestId: "server-presentation",
    });
    await expect(repository.getContentAuthority(contentId)).resolves.toEqual(expect.objectContaining({
      value: expect.objectContaining({ id: contentId, coverUrl: "https://staging.example.test/content/cover.webp" }),
      scope: "content-detail",
      clientRequestId: "client-authority",
      requestId: "server-authority",
      traceId: "trace-authority",
    }));

    expect(request).not.toHaveBeenCalled();
    expect(requestWithMetadata).toHaveBeenNthCalledWith(1, `/api/content/creations/${contentId}`, { auth: "optional" });
    expect(requestWithMetadata).toHaveBeenCalledWith(`/api/content/creations/${contentId}`, { auth: "required" });
  });

  it("requires HTTP 200 and a server Request ID before decoding presentation", async () => {
    const repository = createPublicContentRepository({
      request: vi.fn(),
      requestWithMetadata: vi.fn().mockResolvedValue(metadata(content, { status: 201, requestId: null })),
    } as MobileApiClient);

    await expect(repository.getContent(contentId)).rejects.toMatchObject({
      code: "PUBLIC_CONTENT_PRESENTATION_METADATA_INVALID",
      status: 201,
      traceId: "trace-authority",
      details: { expectedStatus: 200, requestId: null, scope: "public-content-detail" },
    });
  });

  it("keeps presentation target failures distinct from authenticated authority", async () => {
    const repository = createPublicContentRepository({
      request: vi.fn(),
      requestWithMetadata: vi.fn().mockResolvedValue(metadata({ ...content, id: otherContentId }, { traceId: "trace-presentation-target" })),
    } as MobileApiClient);

    await expect(repository.getContent(contentId)).rejects.toMatchObject({
      code: "PUBLIC_CONTENT_PRESENTATION_TARGET_MISMATCH",
      traceId: "trace-presentation-target",
      details: { expectedContentId: contentId, receivedContentId: otherContentId },
    });
  });

  it("requires HTTP 200 and a server Request ID before decoding authority", async () => {
    const repository = createPublicContentRepository({
      request: vi.fn(),
      requestWithMetadata: vi.fn().mockResolvedValue(metadata(content, { status: 201, requestId: null })),
    } as MobileApiClient);

    await expect(repository.getContentAuthority(contentId)).rejects.toMatchObject({
      code: "PUBLIC_CONTENT_AUTHORITY_METADATA_INVALID",
      status: 201,
      traceId: "trace-authority",
      details: { expectedStatus: 200, requestId: null, scope: "content-detail" },
    });
  });

  it("rejects a detail payload for a different target", async () => {
    const repository = createPublicContentRepository({
      request: vi.fn(),
      requestWithMetadata: vi.fn().mockResolvedValue(metadata({ ...content, id: otherContentId })),
    } as MobileApiClient);

    await expect(repository.getContentAuthority(contentId)).rejects.toMatchObject({
      code: "PUBLIC_CONTENT_AUTHORITY_TARGET_MISMATCH",
      traceId: "trace-authority",
      details: { expectedContentId: contentId, receivedContentId: otherContentId },
    });
  });

  it("returns independently scoped comment evidence and rejects cross-content rows", async () => {
    const requestWithMetadata = vi.fn()
      .mockResolvedValueOnce(metadata({ items: [comment], next_cursor: null }, { requestId: "server-comments" }))
      .mockResolvedValueOnce(metadata({ items: [{ ...comment, creation_id: otherContentId }], next_cursor: null }));
    const repository = createPublicContentRepository({ request: vi.fn(), requestWithMetadata } as MobileApiClient);

    await expect(repository.listCommentsAuthority(contentId, { limit: 30 })).resolves.toMatchObject({
      value: { items: [{ id: comment.id, creationId: contentId }] },
      scope: "content-comments",
      requestId: "server-comments",
    });
    await expect(repository.listCommentsAuthority(contentId, { limit: 30 })).rejects.toMatchObject({
      code: "PUBLIC_CONTENT_AUTHORITY_TARGET_MISMATCH",
      details: { expectedContentId: contentId, receivedContentId: otherContentId, commentId: comment.id },
    });
  });

  it("rejects duplicate rows and a continuation cursor that does not advance", async () => {
    const cursor = "opaque-comment-cursor";
    const requestWithMetadata = vi.fn()
      .mockResolvedValueOnce(metadata({ items: [comment, comment], next_cursor: null }))
      .mockResolvedValueOnce(metadata({ items: [comment], next_cursor: cursor }));
    const repository = createPublicContentRepository({ request: vi.fn(), requestWithMetadata } as MobileApiClient);

    await expect(repository.listCommentsAuthority(contentId, { limit: 2 })).rejects.toMatchObject({
      code: "PUBLIC_CONTENT_COMMENT_PAGE_INVALID",
      details: { commentId: comment.id },
    });
    await expect(repository.listCommentsAuthority(contentId, { limit: 2, cursor })).rejects.toMatchObject({
      code: "PUBLIC_CONTENT_COMMENT_PAGE_INVALID",
      details: { requestedCursor: cursor, nextCursor: cursor },
    });
  });
});

it("decodes explicit AI provenance and omits it for legacy responses", () => {
  expect(decodePublicContent(content)).not.toHaveProperty("aiGenerated");
  for (const flag of [false, true]) expect(decodePublicContent({ ...content, ai_generated: flag }).aiGenerated).toBe(flag);
  for (const value of ["true", 1, null]) expect(() => decodePublicContent({ ...content, ai_generated: value })).toThrow();
});
