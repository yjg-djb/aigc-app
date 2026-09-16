import { useCallback } from "react";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { contentMutationFingerprint } from "../../shared/content/contentMutationState.ts";
import { publicContent } from "../../shared/content/publicContent.ts";
import type {
  PublicContent,
  PublicContentAuthorityRead,
  PublicContentMutationReceipt,
} from "../../shared/content/publicContentTypes.ts";
import { useContentMutationController, type ContentMutationOperation } from "./useContentMutationController.ts";

type ViewerField = "liked" | "saved" | "followingAuthor";

export function usePublicContentActions(content: PublicContent, acceptAuthoritative: (content: PublicContent) => void) {
  const session = useMobileSession();
  const redirectToLogin = useLoginRedirect();
  const mutation = useContentMutationController(session.sessionBinding, content.id);

  const toggle = useCallback(async (
    operation: ContentMutationOperation,
    field: ViewerField,
    desired: boolean,
    mutate: (idempotencyKey: string) => Promise<PublicContentMutationReceipt<boolean>>,
    successMessage: string,
  ) => {
    if (mutation.feedback.status === "failure" && mutation.feedback.retryPolicy === "same-key") {
      return mutation.feedback.operation === operation ? mutation.retry() : "failure";
    }
    return mutation.execute({
    fingerprint: contentMutationFingerprint({ contentId: content.id, field, desired }),
    operation,
    targetId: content.id,
    successMessage,
    mutate: async (key) => {
      const receipt = await mutate(key);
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
    readAuthority: () => publicContent.getContentAuthority(content.id),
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
  }, [acceptAuthoritative, content.id, mutation]);

  const toggleLike = useCallback(() => toggle(
    "content-like",
    "liked",
    !content.viewer.liked,
    (key) => publicContent.setReaction(content.id, "like", !content.viewer.liked, key),
    content.viewer.liked ? "已取消点赞" : "已点赞",
  ), [content.id, content.viewer.liked, toggle]);

  const toggleSave = useCallback(() => toggle(
    "content-save",
    "saved",
    !content.viewer.saved,
    (key) => publicContent.setReaction(content.id, "save", !content.viewer.saved, key),
    content.viewer.saved ? "已取消收藏" : "已收藏",
  ), [content.id, content.viewer.saved, toggle]);

  const toggleFollow = useCallback(() => toggle(
    "content-follow",
    "followingAuthor",
    !content.viewer.followingAuthor,
    (key) => publicContent.setFollow(content.author.id, !content.viewer.followingAuthor, key),
    content.viewer.followingAuthor ? "已取消关注" : "已关注创作者",
  ), [content.author.id, content.viewer.followingAuthor, toggle]);

  return {
    authenticate: redirectToLogin ?? (session.status === "unverified" ? session.verify : session.signIn),
    sessionBusy: session.busy,
    sessionStatus: session.status,
    mutation,
    toggleFollow,
    toggleLike,
    toggleSave,
  };
}
