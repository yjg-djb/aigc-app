import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Share } from "react-native";
import { useOptionalMobileSession } from "../auth/mobileSessionContext.ts";
import { useConsumerMedia } from "../media/consumerMediaRuntime.tsx";
import { useLoginRedirect } from "../navigation/LoginRedirect.tsx";
import { ScreenFocusContext } from "../navigation/ScreenFocus.tsx";
import { isMobileApiError } from "../network/apiError.ts";
import { createSessionBoundIdempotencyKey } from "../network/idempotencyKey.ts";
import { useOptionalMessageCenter } from "../../features/messages/messageCenterContext.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { ownedContent } from "../../shared/content/ownedContent.ts";
import { publicContent } from "../../shared/content/publicContent.ts";
import type { ContentShareChannel } from "../../shared/content/publicContentRepository.ts";
import { createRecommendationFeedback } from "../../shared/content/recommendationFeedback.ts";
import { createMessageCenterRepository } from "../../shared/messages/messageCenterRepository.ts";
import { mediaCopy } from "../../shared/messages/media.zh-CN.ts";
import { publicSharePayload, SharePreparationError, type ShareTarget } from "./sharingContract.ts";

export type ShareContact = {
  readonly key: string;
  readonly name: string;
  readonly initial: string;
  readonly roleLabel: string;
  readonly color: string;
  readonly conversationId?: string;
  readonly recipientId?: string;
  readonly messageTarget?: { readonly kind: "content" | "product"; readonly id: string };
};

export type ShareFlowOutcome =
  | { readonly ok: true; readonly message: string }
  | { readonly ok: false; readonly message: string; readonly authRequired?: boolean };

const AVATAR_PALETTE = ["#3B82F6", "#8B5CF6", "#EC4899", "#F59E0B", "#10B981", "#06B6D4"] as const;

function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length]!;
}

function resolvePublicShareUrl(target?: ShareTarget): { readonly url: string | null; readonly reason: string | null } {
  if (!target) return { url: null, reason: mediaCopy.share.configuration };
  if (target.kind === "private") return { url: null, reason: mediaCopy.share.private };
  if (mobileApiConfiguration.status !== "configured") return { url: null, reason: mediaCopy.share.configuration };
  try {
    const apiUrl = new URL(mobileApiConfiguration.baseUrl);
    if (apiUrl.protocol !== "https:") return { url: null, reason: mediaCopy.share.configuration };
    return { url: publicSharePayload(target, apiUrl.origin).url, reason: null };
  } catch {
    return { url: null, reason: mediaCopy.share.configuration };
  }
}

export function useShareFlow({
  visible,
  title,
  target,
  recommendationSessionId,
  onRequireAuth,
}: {
  readonly visible: boolean;
  readonly title: string;
  readonly target?: ShareTarget;
  readonly recommendationSessionId?: string | null;
  readonly onRequireAuth?: () => void;
}) {
  const session = useOptionalMobileSession();
  const messageCenter = useOptionalMessageCenter();
  const redirectToLogin = useLoginRedirect();
  const { sharing } = useConsumerMedia();
  const active = useContext(ScreenFocusContext);

  const authenticated = session?.status === "authenticated" && Boolean(session.sessionBinding);
  const binding = authenticated ? session?.sessionBinding ?? null : null;
  const targetId = target && "id" in target ? target.id : "";
  const targetKind = target?.kind ?? "none";
  const scope = `${visible}:${targetKind}:${targetId}:${title}:${binding ?? "anon"}`;

  const [contactsState, setContactsState] = useState<{
    readonly scope: string;
    readonly loading: boolean;
    readonly items: readonly ShareContact[];
  }>({ scope, loading: false, items: [] });
  const [sentState, setSentState] = useState<{ readonly scope: string; readonly keys: ReadonlySet<string> }>({ scope, keys: new Set() });
  const [recommendedScope, setRecommendedScope] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const shareLink = useMemo(() => resolvePublicShareUrl(target), [target]);

  const authenticate = useCallback(() => {
    onRequireAuth?.();
    if (redirectToLogin) {
      redirectToLogin();
      return;
    }
    if (session) void (session.status === "unverified" ? session.verify() : session.signIn());
  }, [onRequireAuth, redirectToLogin, session]);

  useEffect(() => {
    if (!visible || !active || !binding) return undefined;
    let cancelled = false;
    const repo = createMessageCenterRepository(mobileApi, binding);
    const contextTarget = target && (target.kind === "content" || target.kind === "product")
      ? { kind: target.kind, id: target.id }
      : null;

    void Promise.resolve().then(() => {
      if (!cancelled) setContactsState({ scope, loading: true, items: [] });
    });

    void Promise.allSettled([
      contextTarget ? repo.context(contextTarget) : Promise.resolve(null),
      repo.inbox("conversation"),
    ]).then(([contextResult, inboxResult]) => {
      if (cancelled || !mounted.current) return;
      const merged: ShareContact[] = [];
      const seenNames = new Set<string>();

      if (contextResult.status === "fulfilled" && contextResult.value && contextTarget) {
        for (const peer of contextResult.value.contacts) {
          const name = peer.name.trim() || "用户";
          seenNames.add(name);
          merged.push({
            key: `peer:${peer.id}`,
            name,
            initial: name.slice(0, 1),
            roleLabel: peer.role === "creator" ? "创作者" : peer.role === "merchant" ? "商家" : "联系人",
            color: pickAvatarColor(peer.id),
            recipientId: peer.id,
            messageTarget: contextTarget,
          });
        }
      }

      if (inboxResult.status === "fulfilled") {
        for (const item of inboxResult.value.items) {
          if (item.kind !== "conversation" || item.role === "不可用") continue;
          const name = item.title.trim() || "用户";
          if (seenNames.has(name)) {
            const existingIndex = merged.findIndex((entry) => entry.name === name && !entry.conversationId);
            if (existingIndex >= 0) {
              merged[existingIndex] = { ...merged[existingIndex]!, conversationId: item.id };
            }
            continue;
          }
          seenNames.add(name);
          merged.push({
            key: `conv:${item.id}`,
            name,
            initial: name.slice(0, 1),
            roleLabel: "最近私信",
            color: pickAvatarColor(item.id),
            conversationId: item.id,
          });
          if (merged.length >= 12) break;
        }
      }

      setContactsState({ scope, loading: false, items: merged });
    });

    return () => { cancelled = true; };
  }, [active, binding, scope, target, visible]);

  const recordContentShare = useCallback(async (channel: ContentShareChannel) => {
    if (!binding || !target || target.kind !== "content") return;
    try {
      await publicContent.recordShare(target.id, channel, createSessionBoundIdempotencyKey(binding, "content-share"));
    } catch {
      // Share analytics failure never overrides an already completed user share action.
    }
  }, [binding, target]);

  const sendToContact = useCallback(async (contact: ShareContact, rawNote: string): Promise<ShareFlowOutcome> => {
    if (busy) return { ok: false, message: mediaCopy.share.busy };
    if (!binding) {
      authenticate();
      return { ok: false, message: "请先登录后再发送私信分享。", authRequired: true };
    }
    setBusy(true);
    try {
      const repo = createMessageCenterRepository(mobileApi, binding);
      let conversationId = contact.conversationId;
      if (!conversationId) {
        if (!contact.recipientId || !contact.messageTarget) {
          return { ok: false, message: "当前联系人暂不可直接发送私信。" };
        }
        const opened = await repo.open(
          contact.messageTarget,
          contact.recipientId,
          createSessionBoundIdempotencyKey(binding, "message-open"),
        );
        conversationId = opened.id;
      }
      const note = rawNote.trim();
      const linkSuffix = shareLink.url ? ` ${shareLink.url}` : "";
      const body = (note ? `${note}\n分享「${title}」${linkSuffix}` : `分享给你「${title}」${linkSuffix}`).slice(0, 1_000);
      await repo.send(conversationId, body, createSessionBoundIdempotencyKey(binding, "message-send"));
      void recordContentShare("link");
      void messageCenter?.refresh();
      if (mounted.current) {
        setSentState((current) => {
          const base = current.scope === scope ? current.keys : new Set<string>();
          return { scope, keys: new Set([...base, contact.key]) };
        });
      }
      return { ok: true, message: `已私信分享给 ${contact.name}` };
    } catch (error) {
      return { ok: false, message: isMobileApiError(error) ? error.message : "私信发送失败，请稍后重试。" };
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [authenticate, binding, busy, messageCenter, recordContentShare, scope, shareLink.url, title]);

  const repostToDaily = useCallback(async (rawNote: string): Promise<ShareFlowOutcome> => {
    if (busy) return { ok: false, message: mediaCopy.share.busy };
    if (target?.kind === "private") return { ok: false, message: mediaCopy.share.private };
    if (!binding) {
      authenticate();
      return { ok: false, message: "请先登录后再转发到日常。", authRequired: true };
    }
    setBusy(true);
    try {
      const cleanTitle = `转发：${title}`.trim().slice(0, 120);
      const note = rawNote.trim() || `分享一个喜欢的${target?.kind === "product" ? "商品" : "作品"}：${title}`;
      const body = (shareLink.url ? `${note}\n${shareLink.url}` : note).slice(0, 2_000);
      const draft = await ownedContent.createDraft(
        { title: cleanTitle, body },
        createSessionBoundIdempotencyKey(binding, "content-draft-create"),
      );
      const published = await ownedContent.publish(
        {
          creationId: draft.publication.id,
          expectedVersion: draft.publication.publicationVersion,
          kind: target?.kind === "product" ? "product" : "scene",
          title: cleanTitle,
          body,
          ...(target?.kind === "product" ? { relatedProductIds: [target.id] } : {}),
        },
        createSessionBoundIdempotencyKey(binding, "content-publication-publish"),
      );
      void recordContentShare("system_share");
      return {
        ok: true,
        message: published.publication.publicationStatus === "pending_review"
          ? "已提交日常动态，审核通过后展示"
          : "已转发到日常动态",
      };
    } catch (error) {
      return { ok: false, message: isMobileApiError(error) ? error.message : "转发到日常失败，请稍后重试。" };
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [authenticate, binding, busy, recordContentShare, shareLink.url, target, title]);

  const recommendWork = useCallback(async (): Promise<ShareFlowOutcome> => {
    if (busy) return { ok: false, message: mediaCopy.share.busy };
    if (!target || target.kind !== "content") return { ok: false, message: "仅支持推荐公开作品。" };
    if (!binding) {
      authenticate();
      return { ok: false, message: "请先登录后再推荐作品。", authRequired: true };
    }
    setBusy(true);
    try {
      await publicContent.recordShare(target.id, "system_share", createSessionBoundIdempotencyKey(binding, "content-share"));
      if (recommendationSessionId) {
        try {
          await createRecommendationFeedback(mobileApi, binding).report(recommendationSessionId, target.id, 120_000, true);
        } catch {
          // Recommendation consent may be disabled; share endorsement already succeeded.
        }
      }
      if (mounted.current) setRecommendedScope(scope);
      return { ok: true, message: "已推荐，系统将把作品推给更多人" };
    } catch (error) {
      return { ok: false, message: isMobileApiError(error) ? error.message : "推荐失败，请稍后重试。" };
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [authenticate, binding, busy, recommendationSessionId, scope, target]);

  const performSystemShare = useCallback(async (channel: "system_share" | "poster" | "copy_link" = "system_share"): Promise<ShareFlowOutcome> => {
    if (busy) return { ok: false, message: mediaCopy.share.busy };
    if (target?.kind === "private") return { ok: false, message: mediaCopy.share.private };
    setBusy(true);
    try {
      const message = shareLink.url ? `${title}\n${shareLink.url}` : title;
      const result = await Share.share({
        title,
        message,
        ...(shareLink.url ? { url: shareLink.url } : {}),
      });
      if (result.action === Share.dismissedAction) return { ok: true, message: "" };
      void recordContentShare(channel);
      return {
        ok: true,
        message: channel === "poster" ? "已调起系统分享发送海报" : channel === "copy_link" ? "已打开系统拷贝 / 分享" : "已调起系统分享",
      };
    } catch {
      return { ok: false, message: mediaCopy.share.failed };
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [busy, recordContentShare, shareLink.url, target?.kind, title]);

  const tryDirectCopyLink = useCallback(async (): Promise<ShareFlowOutcome | null> => {
    if (!sharing || !target) return null;
    if (target.kind === "private") return { ok: false, message: mediaCopy.share.private };
    setBusy(true);
    try {
      const controller = new AbortController();
      const payload = await sharing.prepare(target);
      const result = await sharing.perform("copy-link", payload, controller.signal);
      if (result.status === "copied") {
        void recordContentShare("copy_link");
        return { ok: true, message: mediaCopy.share.copied };
      }
      if (result.status === "cancelled") return { ok: true, message: "" };
      return result.status === "failed" ? { ok: false, message: mediaCopy.share[result.code] } : { ok: true, message: mediaCopy.share.copied };
    } catch (error) {
      return { ok: false, message: error instanceof SharePreparationError ? mediaCopy.share[error.code] : mediaCopy.share.failed };
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [recordContentShare, sharing, target]);

  return {
    authenticated,
    busy,
    contacts: contactsState.scope === scope ? contactsState.items : EMPTY_CONTACTS,
    contactsLoading: contactsState.scope === scope ? contactsState.loading : false,
    sentKeys: sentState.scope === scope ? sentState.keys : EMPTY_SET,
    recommended: recommendedScope === scope,
    shareUrl: shareLink.url,
    shareUrlReason: shareLink.reason,
    authenticate,
    sendToContact,
    repostToDaily,
    recommendWork,
    performSystemShare,
    tryDirectCopyLink,
  };
}

const EMPTY_CONTACTS: readonly ShareContact[] = [];
const EMPTY_SET: ReadonlySet<string> = new Set();
