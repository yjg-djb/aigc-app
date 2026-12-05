import { useCallback } from "react";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { contentMutationFingerprint } from "../../shared/content/contentMutationState.ts";
import type { PublicContentRepository } from "../../shared/content/publicContentRepository.ts";
import type {
  PublicContent,
  PublicContentAuthorityRead,
  PublicContentMutationReceipt,
} from "../../shared/content/publicContentTypes.ts";
import { useContentMutationController, type ContentMutationOperation } from "./useContentMutationController.ts";

type ViewerField = "liked" | "saved" | "followingAuthor";

export function usePublicContentActions(content: PublicContent, acceptAuthoritative: (content: PublicContent) => void) {
  const contentId = content.id, authorId = content.author.id;
  const { liked, saved, followingAuthor } = content.viewer;
  const session = useMobileSession();
  const redirectToLogin = useLoginRedirect();
  const mutation = useContentMutationController(session.sessionBinding, contentId);

  const toggle = useCallback(async (
    operation: ContentMutationOperation,
    field: ViewerField,
    desired: boolean,
    mutate: (idempotencyKey: string, repository: PublicContentRepository) => Promise<PublicContentMutationReceipt<boolean>>,
    successMessage: string,
  ) => {
    if (mutation.feedback.status === "failure" && mutation.feedback.retryPolicy === "same-key") {
      return mutation.feedback.operation === operation ? mutation.retry() : "failure";
    }
    return mutation.execute({
    fingerprint: contentMutationFingerprint({ contentId: contentId, field, desired }),
    operation,
    targetId: contentId,
    successMessage,
    mutate: async (key, repository) => {
      const receipt = await mutate(key, repository);
      if (receipt.value !== desired) {
        throw new MobileApiError({
          kind: "protocol",
          code: "CONTENT_INTERACTION_RECEIPT_MISMATCH",
          message: "互动回执与请求状态不一致，当前结果尚未确认。",
          traceId: receipt.traceId,
          details: { requestId: receipt.requestId },
        });
      }
      return receipt;
    },
    readAuthority: (repository) => repository.getContentAuthority(contentId),
    authorityEvidence: ({ scope, clientRequestId, requestId, traceId }: PublicContentAuthorityRead<PublicContent>) => [{
      scope,
      clientRequestId,
      requestId,
      traceId,
    }],
    acceptAuthority: (authoritative) => acceptAuthoritative(authoritative.value),
    verifyAuthority: (authoritative) => {
      if (authoritative.value.viewer[field] !== desired) {
        throw new MobileApiError({
          kind: "protocol",
          code: "CONTENT_AUTHORITY_MISMATCH",
          message: "互动回执与服务端权威重读不一致，当前结果尚未确认。",
          traceId: authoritative.traceId,
          details: { requestId: authoritative.requestId, scope: authoritative.scope },
        });
      }
    },
    });
  }, [acceptAuthoritative, contentId, mutation]);

  const toggleLike = useCallback(() => toggle(
    "content-like",
    "liked",
    !liked,
    (key, repository) => repository.setReaction(contentId, "like", !liked, key),
    liked ? "已取消点赞" : "已点赞",
  ), [contentId, liked, toggle]);

  const toggleSave = useCallback(() => toggle(
    "content-save",
    "saved",
    !saved,
    (key, repository) => repository.setReaction(contentId, "save", !saved, key),
    saved ? "已取消收藏" : "已收藏",
  ), [contentId, saved, toggle]);

  const toggleFollow = useCallback(() => toggle(
    "content-follow",
    "followingAuthor",
    !followingAuthor,
    (key, repository) => repository.setFollow(authorId, !followingAuthor, key),
    followingAuthor ? "已取消关注" : "已关注创作者",
  ), [authorId, followingAuthor, toggle]);

  return {
    authenticate: redirectToLogin ?? (session.status === "unverified" ? session.verify : session.signIn),
    sessionBinding: session.sessionBinding,
    sessionBusy: session.busy,
    sessionStatus: session.status,
    mutation,
    toggleFollow,
    toggleLike,
    toggleSave,
  };
}
