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
import { mobilePublicWebBaseUrl } from "../../shared/config/mobileRuntime.ts";
import { ownedContent } from "../../shared/content/ownedContent.ts";
import { publicContent } from "../../shared/content/publicContent.ts";
import type { ContentShareChannel } from "../../shared/content/publicContentRepository.ts";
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

type PendingDmAttempt = {
  readonly signature: string;
  readonly openKey: string;
  readonly sendKey: string;
  conversationId?: string;
};

type PendingRepostAttempt = {
  readonly signature: string;
  readonly draftKey: string;
  readonly publishKey: string;
  draftId?: string;
  draftVersion?: number;
};

const AVATAR_PALETTE = ["#3B82F6", "#8B5CF6", "#EC4899", "#F59E0B", "#10B981", "#06B6D4"] as const;

function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length]!;
}

/** Resolves a public share URL strictly from the explicitly configured public web base URL
 * (never guessed from an API origin). */
export function resolvePublicShareUrl(
  target?: ShareTarget,
  configuredPublicWebBase: string | null = mobilePublicWebBaseUrl ?? null,
): { readonly url: string | null; readonly reason: string | null } {
  if (!target) return { url: null, reason: mediaCopy.share.configuration };
  if (target.kind === "private") return { url: null, reason: mediaCopy.share.private };
  if (!configuredPublicWebBase) return { url: null, reason: mediaCopy.share.configuration };
  try {
    return { url: publicSharePayload(target, configuredPublicWebBase).url, reason: null };
  } catch (error) {
    if (error instanceof SharePreparationError && error.code === "private") {
      return { url: null, reason: mediaCopy.share.private };
    }
    return { url: null, reason: mediaCopy.share.configuration };
  }
}

export function useShareFlow({
  visible,
  title,
  target,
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
  const accountKey = session?.account?.accountId ?? binding ?? "anon";
  const targetId = target && "id" in target ? target.id : "";
  const targetKind = target?.kind ?? "none";
  const isPrivateTarget = targetKind === "private";
  const scope = `${visible}:${targetKind}:${targetId}:${title}:${accountKey}`;

  const [contactsState, setContactsState] = useState<{
    readonly scope: string;
    readonly loading: boolean;
    readonly items: readonly ShareContact[];
  }>({ scope, loading: false, items: [] });
  const [sentState, setSentState] = useState<{ readonly scope: string; readonly keys: ReadonlySet<string> }>({ scope, keys: new Set() });
  const [recommendedScope, setRecommendedScope] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const pendingDm = useRef<PendingDmAttempt | null>(null);
  const pendingRepost = useRef<PendingRepostAttempt | null>(null);
  const pendingRecommendKey = useRef<{ readonly scope: string; readonly key: string } | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    pendingDm.current = null;
    pendingRepost.current = null;
    pendingRecommendKey.current = null;
  }, [scope]);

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
    if (!visible || !active || !binding || isPrivateTarget) return undefined;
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
      const peerIndexById = new Map<string, number>();
      const seenConversationIds = new Set<string>();

      // Context contacts are strictly keyed by verified recipient account ID (never by display name).
      if (contextResult.status === "fulfilled" && contextResult.value && contextTarget) {
        for (const peer of contextResult.value.contacts) {
          if (peerIndexById.has(peer.id)) continue;
          const name = peer.name.trim() || "用户";
          peerIndexById.set(peer.id, merged.length);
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

      // Recent conversations merge with a context contact ONLY when both share the exact verified peerId;
      // otherwise they remain separate entries so same-named accounts can never be cross-delivered.
      if (inboxResult.status === "fulfilled") {
        for (const item of inboxResult.value.items) {
          if (item.kind !== "conversation" || item.role === "不可用") continue;
          if (seenConversationIds.has(item.id)) continue;
          seenConversationIds.add(item.id);
          const matchedPeerIndex = item.peerId ? peerIndexById.get(item.peerId) : undefined;
          if (matchedPeerIndex !== undefined) {
            const existing = merged[matchedPeerIndex]!;
            if (!existing.conversationId) {
              merged[matchedPeerIndex] = { ...existing, conversationId: item.id };
            }
            continue;
          }
          const name = item.title.trim() || "用户";
          merged.push({
            key: `conv:${item.id}`,
            name,
            initial: name.slice(0, 1),
            roleLabel: item.role && item.role !== "客户" ? `最近私信·${item.role}` : "最近私信",
            color: pickAvatarColor(item.peerId ?? item.id),
            conversationId: item.id,
            ...(item.peerId ? { recipientId: item.peerId } : {}),
          });
          if (merged.length >= 12) break;
        }
      }

      setContactsState({ scope, loading: false, items: merged });
    });

    return () => { cancelled = true; };
  }, [active, binding, isPrivateTarget, scope, target, visible]);

  const recordContentShare = useCallback(async (channel: ContentShareChannel, idempotencyKey?: string) => {
    if (!binding || !target || target.kind !== "content") return;
    try {
      await publicContent.recordShare(
        target.id,
        channel,
        idempotencyKey ?? createSessionBoundIdempotencyKey(binding, "content-share"),
      );
    } catch {
      // Share analytics failure never overrides an already completed user share action.
    }
  }, [binding, target]);

  const sendToContact = useCallback(async (contact: ShareContact, rawNote: string): Promise<ShareFlowOutcome> => {
    if (busy) return { ok: false, message: mediaCopy.share.busy };
    // Decision 2A: private/unpublished works are blocked consistently across ALL share channels including DM.
    if (isPrivateTarget) return { ok: false, message: mediaCopy.share.private };
    if (!binding) {
      authenticate();
      return { ok: false, message: "请先登录后再发送私信分享。", authRequired: true };
    }
    setBusy(true);
    try {
      const repo = createMessageCenterRepository(mobileApi, binding);
      const note = rawNote.trim();
      const linkSuffix = shareLink.url ? ` ${shareLink.url}` : "";
      const body = (note ? `${note}\n分享「${title}」${linkSuffix}` : `分享给你「${title}」${linkSuffix}`).slice(0, 1_000);
      const signature = `${scope}|${contact.key}|${body}`;
      let attempt = pendingDm.current?.signature === signature ? pendingDm.current : null;
      if (!attempt) {
        attempt = {
          signature,
          openKey: createSessionBoundIdempotencyKey(binding, "message-open"),
          sendKey: createSessionBoundIdempotencyKey(binding, "message-send"),
          conversationId: contact.conversationId,
        };
        pendingDm.current = attempt;
      }

      let conversationId = attempt.conversationId ?? contact.conversationId;
      if (!conversationId) {
        if (!contact.recipientId || !contact.messageTarget) {
          pendingDm.current = null;
          return { ok: false, message: "当前联系人暂不可直接发送私信。" };
        }
        const opened = await repo.open(contact.messageTarget, contact.recipientId, attempt.openKey);
        conversationId = opened.id;
        attempt = { ...attempt, conversationId };
        pendingDm.current = attempt;
      }

      await repo.send(conversationId, body, attempt.sendKey);
      pendingDm.current = null;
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
  }, [authenticate, binding, busy, isPrivateTarget, messageCenter, recordContentShare, scope, shareLink.url, title]);

  const repostToDaily = useCallback(async (rawNote: string): Promise<ShareFlowOutcome> => {
    if (busy) return { ok: false, message: mediaCopy.share.busy };
    if (isPrivateTarget) return { ok: false, message: mediaCopy.share.private };
    if (!binding) {
      authenticate();
      return { ok: false, message: "请先登录后再转发到日常。", authRequired: true };
    }
    setBusy(true);
    try {
      const cleanTitle = `转发：${title}`.trim().slice(0, 120);
      const note = rawNote.trim() || `分享一个喜欢的${target?.kind === "product" ? "商品" : "作品"}：${title}`;
      const body = (shareLink.url ? `${note}\n${shareLink.url}` : note).slice(0, 2_000);
      const signature = `${scope}|${cleanTitle}|${body}`;
      let attempt = pendingRepost.current?.signature === signature ? pendingRepost.current : null;
      if (!attempt) {
        attempt = {
          signature,
          draftKey: createSessionBoundIdempotencyKey(binding, "content-draft-create"),
          publishKey: createSessionBoundIdempotencyKey(binding, "content-publication-publish"),
        };
        pendingRepost.current = attempt;
      }

      let draftId = attempt.draftId;
      let draftVersion = attempt.draftVersion;
      if (!draftId || draftVersion === undefined) {
        const draft = await ownedContent.createDraft({ title: cleanTitle, body }, attempt.draftKey);
        draftId = draft.publication.id;
        draftVersion = draft.publication.publicationVersion;
        attempt = { ...attempt, draftId, draftVersion };
        pendingRepost.current = attempt;
      }

      let publicationStatus: string;
      try {
        const published = await ownedContent.publish(
          {
            creationId: draftId,
            expectedVersion: draftVersion,
            kind: target?.kind === "product" ? "product" : "scene",
            title: cleanTitle,
            body,
            ...(target?.kind === "product" ? { relatedProductIds: [target.id] } : {}),
          },
          attempt.publishKey,
        );
        publicationStatus = published.publication.publicationStatus;
      } catch (publishError) {
        // If a previous publish attempt actually committed on the server before response loss, verify authoritative state.
        if (isMobileApiError(publishError) && publishError.code === "CONTENT_PUBLICATION_VERSION_CONFLICT" && typeof ownedContent.getPublication === "function") {
          const current = await ownedContent.getPublication(draftId);
          if (current.value.publicationStatus === "published" || current.value.publicationStatus === "pending_review") {
            publicationStatus = current.value.publicationStatus;
          } else {
            throw publishError;
          }
        } else {
          throw publishError;
        }
      }

      pendingRepost.current = null;
      void recordContentShare("system_share");
      return {
        ok: true,
        message: publicationStatus === "pending_review"
          ? "已提交日常动态，审核通过后展示"
          : "已转发到日常动态",
      };
    } catch (error) {
      return { ok: false, message: isMobileApiError(error) ? error.message : "转发到日常失败，请稍后重试。" };
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [authenticate, binding, busy, isPrivateTarget, recordContentShare, scope, shareLink.url, target, title]);

  // Records a distinct "recommend" endorsement only — never fabricates watch duration, product clicks, or system_share.
  const recommendWork = useCallback(async (): Promise<ShareFlowOutcome> => {
    if (busy) return { ok: false, message: mediaCopy.share.busy };
    if (isPrivateTarget || !target || target.kind !== "content") return { ok: false, message: "仅支持推荐公开作品。" };
    if (!binding) {
      authenticate();
      return { ok: false, message: "请先登录后再推荐作品。", authRequired: true };
    }
    setBusy(true);
    try {
      const key = pendingRecommendKey.current?.scope === scope
        ? pendingRecommendKey.current.key
        : createSessionBoundIdempotencyKey(binding, "content-share");
      pendingRecommendKey.current = { scope, key };
      const receipt = await publicContent.recordShare(target.id, "recommend", key);
      if (!receipt.recorded) {
        return { ok: false, message: "推荐暂未受理，请稍后重试。" };
      }
      pendingRecommendKey.current = null;
      if (mounted.current) setRecommendedScope(scope);
      return { ok: true, message: "已记录推荐" };
    } catch (error) {
      return { ok: false, message: isMobileApiError(error) ? error.message : "推荐提交失败，请稍后重试。" };
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [authenticate, binding, busy, isPrivateTarget, scope, target]);

  const performSystemShare = useCallback(async (channel: "system_share" | "poster" | "copy_link" = "system_share"): Promise<ShareFlowOutcome> => {
    if (busy) return { ok: false, message: mediaCopy.share.busy };
    if (isPrivateTarget) return { ok: false, message: mediaCopy.share.private };
    if (!shareLink.url) return { ok: false, message: shareLink.reason ?? mediaCopy.share.configuration };
    setBusy(true);
    try {
      const message = `${title}\n${shareLink.url}`;
      const result = await Share.share({
        title,
        message,
        url: shareLink.url,
      });
      if (result.action === Share.dismissedAction) return { ok: true, message: "" };
      // Poster button in Decision 3A honestly shares the public link (poster image itself is saved via screenshot).
      void recordContentShare(channel === "poster" ? "link" : channel);
      return {
        ok: true,
        message: channel === "poster"
          ? "已调起系统分享公开链接"
          : channel === "copy_link"
            ? "已打开系统拷贝 / 分享"
            : "已调起系统分享",
      };
    } catch {
      return { ok: false, message: mediaCopy.share.failed };
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [busy, isPrivateTarget, recordContentShare, shareLink.reason, shareLink.url, title]);

  const tryDirectCopyLink = useCallback(async (): Promise<ShareFlowOutcome | null> => {
    if (isPrivateTarget) return { ok: false, message: mediaCopy.share.private };
    if (!sharing || !target) return null;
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
      if (result.status === "handed-off") {
        void recordContentShare("system_share");
        return { ok: true, message: "已调起系统分享" };
      }
      if (result.status === "saved") {
        void recordContentShare("poster");
        return { ok: true, message: "已保存" };
      }
      if (result.status === "failed") {
        return { ok: false, message: mediaCopy.share[result.code] };
      }
      return { ok: false, message: mediaCopy.share.failed };
    } catch (error) {
      return { ok: false, message: error instanceof SharePreparationError ? mediaCopy.share[error.code] : mediaCopy.share.failed };
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [isPrivateTarget, recordContentShare, sharing, target]);

  return {
    authenticated,
    accountKey,
    isPrivateTarget,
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
