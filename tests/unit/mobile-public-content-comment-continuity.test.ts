import { describe, expect, it, vi } from "vitest";

import {
  assertPublicContentCommentRevision,
  mergePublicContentCommentPage,
  readBoundedPublicContentCommentAuthority,
} from "../../apps/mobile/src/shared/content/publicContentCommentContinuity.ts";
import type {
  PublicContentAuthorityRead,
  PublicContentComment,
  PublicContentCommentPage,
} from "../../apps/mobile/src/shared/content/publicContentTypes.ts";

function comment(id: string): PublicContentComment {
  return {
    id,
    creationId: "50000000-0000-4000-8000-000000000001",
    parentId: null,
    author: { id: "50000000-0000-4000-8000-000000000099", name: "用户", avatarUrl: null },
    body: `评论 ${id}`,
    moderationStatus: "active",
    presentationState: "active",
    viewerCanDelete: true,
    createdAt: "2026-09-04T01:00:00.000Z",
  };
}

function authority(page: number, value: PublicContentCommentPage): PublicContentAuthorityRead<PublicContentCommentPage> {
  return {
    value,
    scope: "content-comments",
    clientRequestId: `client-${page}`,
    requestId: `server-${page}`,
    traceId: `trace-${page}`,
  };
}

const first = comment("50000000-0000-4000-8000-000000000011");
const second = comment("50000000-0000-4000-8000-000000000012");
const third = comment("50000000-0000-4000-8000-000000000013");

describe("mobile public-content comment continuity", () => {
  it("keeps server order while merging a disjoint continuation", () => {
    expect(mergePublicContentCommentPage([first], "cursor-1", { items: [second], nextCursor: "cursor-2" }, 100)).toEqual({
      items: [first, second],
      nextCursor: "cursor-2",
      capped: false,
    });
  });

  it("rejects within-page and cross-page duplicates plus a stalled cursor", () => {
    expect(() => mergePublicContentCommentPage([first], "cursor-1", { items: [second, second], nextCursor: null }, 100))
      .toThrow(expect.objectContaining({ code: "PUBLIC_CONTENT_COMMENT_CONTINUITY_INVALID" }));
    expect(() => mergePublicContentCommentPage([first], "cursor-1", { items: [first], nextCursor: null }, 100))
      .toThrow(expect.objectContaining({ code: "PUBLIC_CONTENT_COMMENT_CONTINUITY_INVALID" }));
    expect(() => mergePublicContentCommentPage([first], "cursor-1", { items: [second], nextCursor: "cursor-1" }, 100))
      .toThrow(expect.objectContaining({ code: "PUBLIC_CONTENT_COMMENT_CONTINUITY_INVALID" }));
  });

  it("caps retained comments and fences a stale continuation", () => {
    expect(mergePublicContentCommentPage([first, second], "cursor-2", { items: [third], nextCursor: "cursor-3" }, 3)).toEqual({
      items: [first, second, third],
      nextCursor: null,
      capped: true,
    });
    expect(() => assertPublicContentCommentRevision(2, 3)).toThrow(expect.objectContaining({
      code: "PUBLIC_CONTENT_COMMENT_PAGE_SUPERSEDED",
      details: { requestedRevision: 2, currentRevision: 3 },
    }));
    expect(() => assertPublicContentCommentRevision(3, 3)).not.toThrow();
  });

  it("rereads authority in bounded pages and retains every server Request ID", async () => {
    const readPage = vi.fn()
      .mockResolvedValueOnce(authority(1, { items: [first], nextCursor: "cursor-1" }))
      .mockResolvedValueOnce(authority(2, { items: [second], nextCursor: "cursor-2" }))
      .mockResolvedValueOnce(authority(3, { items: [third], nextCursor: null }));

    await expect(readBoundedPublicContentCommentAuthority(readPage, 2, 5)).resolves.toEqual({
      value: { items: [first, second, third], nextCursor: null, capped: false },
      reads: [
        authority(1, { items: [first], nextCursor: "cursor-1" }),
        authority(2, { items: [second], nextCursor: "cursor-2" }),
        authority(3, { items: [third], nextCursor: null }),
      ],
    });
    expect(readPage.mock.calls).toEqual([[null], ["cursor-1"], ["cursor-2"]]);
  });

  it("stops after the calculated request ceiling even when sparse pages keep a cursor", async () => {
    const readPage = vi.fn()
      .mockResolvedValueOnce(authority(1, { items: [first], nextCursor: "cursor-1" }))
      .mockResolvedValueOnce(authority(2, { items: [second], nextCursor: "cursor-2" }));

    await expect(readBoundedPublicContentCommentAuthority(readPage, 2, 3)).resolves.toMatchObject({
      value: { items: [first, second], nextCursor: null, capped: true },
      reads: [{ requestId: "server-1" }, { requestId: "server-2" }],
    });
    expect(readPage).toHaveBeenCalledTimes(2);
  });
});
