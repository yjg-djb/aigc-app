import { useCallback, useEffect, useState } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { publicReadLoading, settlePublicRead, type PublicReadState } from "../../shared/api/publicReadState.ts";
import { contentMutationFingerprint } from "../../shared/content/contentMutationState.ts";
import { publicContent } from "../../shared/content/publicContent.ts";
import type {
  PublicContent,
  PublicContentAuthorityEvidence,
  PublicContentAuthorityRead,
  PublicContentCommentPage,
} from "../../shared/content/publicContentTypes.ts";
import { useContentMutationController } from "./useContentMutationController.ts";

type CommentsAuthority = {
  readonly comments: PublicContentAuthorityRead<PublicContentCommentPage>;
  readonly content: PublicContentAuthorityRead<PublicContent>;
};

function authorityEvidence(authority: CommentsAuthority): readonly PublicContentAuthorityEvidence[] {
  return [authority.comments, authority.content].map(({ scope, clientRequestId, requestId, traceId }) => ({
    scope,
    clientRequestId,
    requestId,
    traceId,
  }));
}

export function usePublicContentComments(contentId: string, visible: boolean, acceptContent: (content: PublicContent) => void) {
  const session = useMobileSession();
  const mutation = useContentMutationController(session.sessionBinding);
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${visible}:${contentId}:${session.sessionBinding ?? "anonymous"}:${attempt}`;
  const [result, setResult] = useState<{ readonly key: string; readonly state: PublicReadState<PublicContentCommentPage> }>({ key:requestKey,state:publicReadLoading });

  const readAuthority = useCallback(async (): Promise<CommentsAuthority> => {
    const [comments, content] = await Promise.all([
      publicContent.listCommentsAuthority(contentId, { limit: 30 }),
      publicContent.getContentAuthority(contentId),
    ]);
    return { comments, content };
  }, [contentId]);

  const acceptAuthority = useCallback((authority: CommentsAuthority) => {
    const comments = authority.comments.value;
    setResult({ key:requestKey,state:comments.items.length ? { status: "content", data: comments } : { status: "empty", data: comments } });
    acceptContent(authority.content.value);
  }, [acceptContent, requestKey]);

  useEffect(() => {
    if (!visible) return undefined;
    let active = true;
    void settlePublicRead(
      () => publicContent.listComments(contentId, { limit: 30 }),
      (page) => page.items.length === 0,
    ).then((next) => { if (active) setResult({ key:requestKey,state:next }); });
    return () => { active = false; };
  }, [contentId, requestKey, visible]);

  const retryRead = useCallback(() => setAttempt((current) => current + 1), []);
  const state = result.key === requestKey ? result.state : publicReadLoading;

  const createComment = useCallback(async (body: string) => {
    let createdId: string | null = null;
    return mutation.execute({
      fingerprint: contentMutationFingerprint({ contentId, body: body.normalize("NFKC").trim() }),
      operation: "content-comment-create",
      targetId: contentId,
      successMessage: "评论已提交，并完成评论列表与作品统计的服务端权威重读。",
      mutate: async (key) => {
        const receipt = await publicContent.createComment(contentId, body, null, key);
        if (receipt.value.creationId !== contentId) {
          throw new MobileApiError({
            kind: "protocol",
            code: "CONTENT_COMMENT_RECEIPT_TARGET_MISMATCH",
            message: "评论回执与请求作品不一致，当前结果尚未确认。",
            traceId: receipt.traceId,
            details: { requestId: receipt.requestId, expectedContentId: contentId, receivedContentId: receipt.value.creationId },
          });
        }
        createdId = receipt.value.id;
        return receipt;
      },
      readAuthority,
      authorityEvidence,
      acceptAuthority,
      verifyAuthority: (authority) => {
        const expectedId = createdId as string | null;
        if (!expectedId || !authority.comments.value.items.some((comment) => comment.id === expectedId && comment.presentationState !== "deleted")) {
          throw new MobileApiError({
            kind: "protocol",
            code: "CONTENT_COMMENT_AUTHORITY_MISMATCH",
            message: "评论回执与服务端权威重读不一致，当前结果尚未确认。",
            traceId: authority.comments.traceId,
            details: { requestId: authority.comments.requestId, scope: authority.comments.scope, expectedCommentId: expectedId },
          });
        }
      },
    });
  }, [acceptAuthority, contentId, mutation, readAuthority]);

  const deleteComment = useCallback(async (commentId: string) => mutation.execute({
    fingerprint: contentMutationFingerprint({ commentId, action: "delete" }),
    operation: "content-comment-delete",
    targetId: commentId,
    successMessage: "评论已删除，并完成评论列表与作品统计的服务端权威重读。",
    mutate: (key) => publicContent.deleteComment(commentId, key),
    readAuthority,
    authorityEvidence,
    acceptAuthority,
    verifyAuthority: (authority) => {
      if (!authority.comments.value.items.some((comment) => comment.id === commentId && comment.presentationState === "deleted")) {
        throw new MobileApiError({
          kind: "protocol",
          code: "CONTENT_COMMENT_DELETE_AUTHORITY_MISMATCH",
          message: "删除回执与服务端权威重读不一致，当前结果尚未确认。",
          traceId: authority.comments.traceId,
          details: { requestId: authority.comments.requestId, scope: authority.comments.scope, expectedCommentId: commentId },
        });
      }
    },
  }), [acceptAuthority, mutation, readAuthority]);

  return {
    authenticate: session.status === "unverified" ? session.verify : session.signIn,
    createComment,
    deleteComment,
    mutation,
    retryRead,
    sessionBusy: session.busy,
    sessionStatus: session.status,
    state,
  };
}
