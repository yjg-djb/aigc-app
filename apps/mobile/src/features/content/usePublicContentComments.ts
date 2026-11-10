import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { classifyPublicReadFailure, publicReadLoading, settlePublicRead, type PublicReadState } from "../../shared/api/publicReadState.ts";
import { contentMutationFingerprint } from "../../shared/content/contentMutationState.ts";
import { publicContent } from "../../shared/content/publicContent.ts";
import type { PublicContentRepository } from "../../shared/content/publicContentRepository.ts";
import {
  assertPublicContentCommentRevision,
  mergePublicContentCommentPage,
  readBoundedPublicContentCommentAuthority,
  type PublicContentCommentAuthority,
  type PublicContentCommentView,
} from "../../shared/content/publicContentCommentContinuity.ts";
import type {
  PublicContent,
  PublicContentAuthorityEvidence,
  PublicContentAuthorityRead,
  PublicContentPresentationEvidence,
} from "../../shared/content/publicContentTypes.ts";
import { useContentMutationController } from "./useContentMutationController.ts";

type CommentsAuthority = {
  readonly comments: PublicContentCommentAuthority;
  readonly content: PublicContentAuthorityRead<PublicContent>;
};

function authorityEvidence(authority: CommentsAuthority): readonly PublicContentAuthorityEvidence[] {
  const { scope, clientRequestId, requestId, traceId } = authority.content;
  return [
    ...authority.comments.reads.map(({ scope, clientRequestId, requestId, traceId }, index) => ({
      scope,
      clientRequestId,
      requestId,
      traceId,
      page: index + 1,
    })),
    { scope, clientRequestId, requestId, traceId },
  ];
}

const PAGE_SIZE = 30;
const MAX_LOADED = 100;

type PublicContentCommentListView = PublicContentCommentView & {
  readonly presentationEvidence: PublicContentPresentationEvidence | null;
};

export function usePublicContentComments(contentId: string, visible: boolean, acceptContent: (content: PublicContent) => void) {
  const session = useMobileSession();
  const redirectToLogin = useLoginRedirect();
  const mutation = useContentMutationController(session.sessionBinding, contentId, visible);
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${visible}:${contentId}:${session.status}:${session.sessionBinding ?? "anonymous"}:${attempt}`;
  const authorityOwner=`${contentId}:${session.status}:${session.sessionBinding??"anonymous"}`;
  const authorityOwnerRef=useRef(authorityOwner);
  useLayoutEffect(()=>{authorityOwnerRef.current=authorityOwner;return()=>{authorityOwnerRef.current="";};},[authorityOwner]);
  const scopeRef = useRef(requestKey);
  const paginationInFlight = useRef<string | null>(null);
  const acceptedAuthorityRevision = useRef(0);
  const [result, setResult] = useState<{ readonly key: string; readonly state: PublicReadState<PublicContentCommentListView> }>({ key:requestKey,state:publicReadLoading });
  // A future opening is a new read, even when its boolean request key matches the last opening.
  // The sheet owns its short-lived exit presentation; the controller must not reuse a closed read.
  if (result.key !== requestKey) setResult({ key: requestKey, state: publicReadLoading });
  const [pageActivity, setPageActivity] = useState<{ readonly key: string; readonly loading: boolean; readonly error: MobileApiError | null }>({ key:requestKey,loading:false,error:null });

  const readAuthority = useCallback(async (repository: PublicContentRepository): Promise<CommentsAuthority> => {
    const [comments, content] = await Promise.all([
      readBoundedPublicContentCommentAuthority(
        (cursor) => repository.listCommentsAuthority(contentId, { cursor, limit: PAGE_SIZE }),
        PAGE_SIZE,
        MAX_LOADED,
      ),
      repository.getContentAuthority(contentId),
    ]);
    return { comments, content };
  }, [contentId]);

  const acceptAuthority = useCallback((authority: CommentsAuthority) => {
    if(authorityOwnerRef.current!==authorityOwner)return;
    acceptedAuthorityRevision.current += 1;
    const comments = authority.comments.value;
    const data = { ...comments, presentationEvidence: null };
    setResult({ key:scopeRef.current,state:comments.items.length ? { status: "content", data } : { status: "empty", data } });
    setPageActivity({ key:scopeRef.current,loading:false,error:null });
    acceptContent(authority.content.value);
  }, [acceptContent, authorityOwner]);

  useEffect(() => {
    scopeRef.current = requestKey;
    paginationInFlight.current = null;
    acceptedAuthorityRevision.current = 0;
    void Promise.resolve().then(() => {
      if (scopeRef.current === requestKey) setPageActivity({ key:requestKey,loading:false,error:null });
    });
    if (!visible) return undefined;
    let active = true;
    const requestedRevision = acceptedAuthorityRevision.current;
    void settlePublicRead(
      async () => {
        const read = await publicContent.listComments(contentId, { limit: PAGE_SIZE });
        const { auth, scope, clientRequestId, requestId, traceId } = read;
        return { ...read.value, capped: false, presentationEvidence: { auth, scope, clientRequestId, requestId, traceId } };
      },
      (page) => page.items.length === 0,
    ).then((next) => {
      if (active && requestedRevision === acceptedAuthorityRevision.current) setResult({ key:requestKey,state:next });
    });
    return () => { active = false; };
  }, [contentId, requestKey, visible]);

  const retryRead = useCallback(() => setAttempt((current) => current + 1), []);
  const state = result.key === requestKey ? result.state : publicReadLoading;
  const loadingMore = pageActivity.key === requestKey && pageActivity.loading;
  const loadMoreError = pageActivity.key === requestKey ? pageActivity.error : null;

  const loadMore = useCallback(() => {
    if (
      result.key !== requestKey
      || paginationInFlight.current === requestKey
      || mutation.busy
      || state.status !== "content"
      || state.data.capped
      || !state.data.nextCursor
    ) return;
    const cursor = state.data.nextCursor;
    const requestedRevision = acceptedAuthorityRevision.current;
    const requestedScope = requestKey;
    paginationInFlight.current = requestedScope;
    setPageActivity({ key:requestedScope,loading:true,error:null });
    void publicContent.listComments(contentId, { cursor, limit: PAGE_SIZE }).then((read) => {
      if (scopeRef.current !== requestedScope) return;
      assertPublicContentCommentRevision(requestedRevision, acceptedAuthorityRevision.current);
      const merged = mergePublicContentCommentPage(state.data.items, cursor, read.value, MAX_LOADED);
      const { auth, scope, clientRequestId, requestId, traceId } = read;
      setResult((current) => {
        if (current.key !== requestedScope || current.state.status !== "content" || current.state.data.nextCursor !== cursor) return current;
        return { key:requestedScope,state:{ status: "content", data: { ...merged, presentationEvidence: { auth, scope, clientRequestId, requestId, traceId } } } };
      });
    }).catch((error: unknown) => {
      if (scopeRef.current !== requestedScope) return;
      setPageActivity({
        key: requestedScope,
        loading: false,
        error: classifyPublicReadFailure(error, "更多真实评论读取失败，请稍后重试。"),
      });
    }).finally(() => {
      if (paginationInFlight.current === requestedScope) paginationInFlight.current = null;
      if (scopeRef.current === requestedScope) {
        setPageActivity((current) => current.key === requestedScope ? { ...current,loading:false } : current);
      }
    });
  }, [contentId, mutation.busy, requestKey, result.key, state]);

  const createComment = useCallback(async (body: string) => {
    let createdId: string | null = null;
    return mutation.execute({
      fingerprint: contentMutationFingerprint({ contentId, body: body.normalize("NFKC").trim() }),
      operation: "content-comment-create",
      targetId: contentId,
      successMessage: "评论已提交，并完成评论列表与作品统计的服务端权威重读。",
      mutate: async (key, repository) => {
        const receipt = await repository.createComment(contentId, body, null, key);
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
          const latestRead = authority.comments.reads[authority.comments.reads.length - 1];
          throw new MobileApiError({
            kind: "protocol",
            code: "CONTENT_COMMENT_AUTHORITY_MISMATCH",
            message: "评论回执与服务端权威重读不一致，当前结果尚未确认。",
            traceId: latestRead?.traceId ?? null,
            details: { requestIds: authority.comments.reads.map((read) => read.requestId), expectedCommentId: expectedId },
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
    mutate: (key, repository) => repository.deleteComment(commentId, key),
    readAuthority,
    authorityEvidence,
    acceptAuthority,
    verifyAuthority: (authority) => {
      if (!authority.comments.value.items.some((comment) => comment.id === commentId && comment.presentationState === "deleted")) {
        const latestRead = authority.comments.reads[authority.comments.reads.length - 1];
        throw new MobileApiError({
          kind: "protocol",
          code: "CONTENT_COMMENT_DELETE_AUTHORITY_MISMATCH",
          message: "删除回执与服务端权威重读不一致，当前结果尚未确认。",
          traceId: latestRead?.traceId ?? null,
          details: { requestIds: authority.comments.reads.map((read) => read.requestId), expectedCommentId: commentId },
        });
      }
    },
  }), [acceptAuthority, mutation, readAuthority]);

  return {
    authenticate: redirectToLogin ?? (session.status === "unverified" ? session.verify : session.signIn),
    createComment,
    deleteComment,
    loadMore,
    loadMoreError,
    loadingMore,
    maxLoaded: MAX_LOADED,
    mutation,
    retryRead,
    sessionBusy: session.busy,
    sessionBinding: session.sessionBinding,
    sessionStatus: session.status,
    state,
  };
}
