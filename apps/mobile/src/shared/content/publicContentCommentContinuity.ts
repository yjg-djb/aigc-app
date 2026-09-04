import { MobileApiError } from "../../platform/network/apiError.ts";
import type {
  PublicContentAuthorityRead,
  PublicContentComment,
  PublicContentCommentPage,
} from "./publicContentTypes.ts";

export type PublicContentCommentView = PublicContentCommentPage & { readonly capped: boolean };

export type PublicContentCommentAuthority = {
  readonly value: PublicContentCommentView;
  readonly reads: readonly PublicContentAuthorityRead<PublicContentCommentPage>[];
};

export function assertPublicContentCommentRevision(requested: number, current: number): void {
  if (requested !== current) {
    throw new MobileApiError({
      kind: "protocol",
      code: "PUBLIC_CONTENT_COMMENT_PAGE_SUPERSEDED",
      message: "评论权威状态已在续页期间更新，请从当前列表继续。",
      details: { requestedRevision: requested, currentRevision: current },
    });
  }
}

export function mergePublicContentCommentPage(
  current: readonly PublicContentComment[],
  requestedCursor: string | null,
  page: PublicContentCommentPage,
  maxLoaded: number,
): PublicContentCommentView {
  const existing = new Set(current.map((comment) => comment.id));
  const pageIds = new Set<string>();
  const duplicateIds: string[] = [];
  for (const comment of page.items) {
    if (existing.has(comment.id) || pageIds.has(comment.id)) duplicateIds.push(comment.id);
    pageIds.add(comment.id);
  }
  if (duplicateIds.length > 0 || (requestedCursor !== null && page.nextCursor === requestedCursor)) {
    throw new MobileApiError({
      kind: "protocol",
      code: "PUBLIC_CONTENT_COMMENT_CONTINUITY_INVALID",
      message: "评论续页与已加载范围重叠或游标没有推进。",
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

export async function readBoundedPublicContentCommentAuthority(
  readPage: (cursor: string | null) => Promise<PublicContentAuthorityRead<PublicContentCommentPage>>,
  pageSize: number,
  maxLoaded: number,
): Promise<PublicContentCommentAuthority> {
  const maxPages = Math.ceil(maxLoaded / pageSize);
  const reads: PublicContentAuthorityRead<PublicContentCommentPage>[] = [];
  let value: PublicContentCommentView = { items: [], nextCursor: null, capped: false };
  let cursor: string | null = null;

  for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
    const read = await readPage(cursor);
    reads.push(read);
    value = mergePublicContentCommentPage(value.items, cursor, read.value, maxLoaded);
    if (!value.nextCursor || value.capped) return { value, reads };
    cursor = value.nextCursor;
  }

  return {
    value: { ...value, nextCursor: null, capped: value.nextCursor !== null || value.capped },
    reads,
  };
}
