import { AppModal as Modal } from "../../shared/ui/AppModal";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import type { FeedPlaybackMemory } from "../../shared/content/recommendationFeedback.ts";
import { useRecommendationFeedback } from "./useRecommendationFeedback.ts";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Animated, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { publicContent } from "../../shared/content/publicContent.ts";
import type { ContentReportCategory } from "../../shared/content/publicContentRepository.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { cleanPublicContentBody, cleanPublicContentTitle } from "../../shared/content/storyBody.ts";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion.ts";
import { ACTIVE_NAVIGATION_APPEARANCE } from "../../shared/theme/sheetAppearance.ts";
import { brandGradients, colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { OutlineIcon, type OutlineIconName } from "../../shared/ui/OutlineIcon.tsx";
import { ShareSheet } from "../../shared/ui/ShareSheet.tsx";
import { useToast } from "../../shared/ui/toastContext.ts";
import { PublicContentCommentsSheet } from "../content/PublicContentCommentsSheet.tsx";
import { commentsMediaLayout, computeCommentMediaPreview } from "../content/commentsMediaLayout.ts";
import { ContentMutationFeedbackView } from "../content/ContentMutationFeedbackView.tsx";
import { contentAuthorSummary, PublicEntityDetailScreen } from "../content/PublicEntityDetailScreen.tsx";
import { usePublicContentActions } from "../content/usePublicContentActions.ts";
import { discoverMessages as copy } from "./discoverMessages.ts";

import { StoryMedia } from "./StoryMedia.tsx";
import { RelatedProductsSheet } from "./RelatedProductsSheet";
import { prefetchProductDetail } from "../market/usePublicProductDetail.ts";

type Props = {
  readonly playbackMemory?: FeedPlaybackMemory; readonly onDismissed?: (id:string)=>void;
  readonly onBlockAuthor?: (authorId: string) => void;
  readonly onHideContent?: (contentId: string) => void;
  /** Tells the feed a panel is open on this page, so it keeps the page height (and this page) while it is. */
  readonly onPanelChange?: (id: string, open: boolean) => void;
  readonly content: PublicContent; readonly height: number;
  readonly active?: boolean; readonly inWindow?: boolean;
  /** This is the feed's current page (false while another page is current); a pause ends when the page stops being current. */
  readonly current?: boolean;
  /** The comment panel opened or closed on this page (the feed fades its own header with it). */
  readonly onCommentsChange?: (open: boolean) => void;
  readonly onContentChange: (content: PublicContent) => void;
  readonly onOpenContent: (id: string) => void;
  readonly onOpenAccount: () => void;
  readonly relatedProductsMode: "half" | "full" | null;
  readonly onChangeRelatedMode: (mode: "half" | "full") => void;
  readonly onCloseRelatedProducts: () => void;
  readonly onOpenProduct: (id: string) => void;
};

export const PublicStoryPage = memo(function PublicStoryPage({ playbackMemory, onDismissed, onBlockAuthor, onHideContent, onPanelChange, content, height, active = false, inWindow = false, current, onCommentsChange, onContentChange, onOpenContent, onOpenAccount, relatedProductsMode, onChangeRelatedMode, onCloseRelatedProducts, onOpenProduct }: Props) {
  const toast = useToast();
  const relatedProductsOpen = relatedProductsMode !== null;
  const [barHeight, setBarHeight] = useState<number>(touchTargets.minimum);
  const [commentsVisible, setCommentsVisible] = useState(false);
  const [commentsPresented, setCommentsPresented] = useState(false);
  const [authorVisible, setAuthorVisible] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const [feedbackVisible, setFeedbackVisible] = useState(false);
  const reducedMotion = useReducedMotion();
  const foreground=useScreenActivity();
  const [optionsVisible,setOptionsVisible]=useState(false);
  const [optionsMode,setOptionsMode]=useState<"main"|"report">("main");
  const [optionsBusy,setOptionsBusy]=useState(false);
  const [optionsError,setOptionsError]=useState<string|null>(null);
  const obscured=relatedProductsOpen||commentsPresented||authorVisible||shareVisible||feedbackVisible||optionsVisible;
  // Comments (user, 2026-11-09): the page's own video shrinks into the space above the panel and keeps its exact frame
  // (playing on, or paused where it was) instead of a copied cover image; closing returns it to exactly this frame.
  const window = useWindowDimensions();
  const { roomy, coverTop } = commentsMediaLayout(window);
  const page = useRef<View>(null);
  const [commentsProgress] = useState(() => new Animated.Value(0));
  const [mediaFrame, setMediaFrame] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const openComments = () => {
    const show = (frame: typeof mediaFrame) => { setMediaFrame(frame); setCommentsPresented(true); setCommentsVisible(true); };
    if (!roomy || !page.current?.measureInWindow) { show(null); return; }
    page.current.measureInWindow((x, y, width, frameHeight) => show(Number.isFinite(y) && width > 0 && frameHeight > 0 ? { x, y, width, height: frameHeight } : null));
  };
  const closeComments = () => setCommentsVisible(false);
  useEffect(() => {
    if (!commentsVisible) return;
    onCommentsChange?.(true);
    return () => onCommentsChange?.(false);  // Also when the page goes away with the panel open.
  }, [commentsVisible, onCommentsChange]);
  const previewTransform = mediaFrame
    ? computeCommentMediaPreview({ windowWidth: window.width, mediaFrame, coverTop, containMedia: content.kind === "product" })
    : { shrink: 1, shiftX: 0, shiftY: 0 };
  const { shrink, shiftX, shiftY } = previewTransform;
  // Always the same animated nodes (identity while closed), never swapped for plain values: dropping an animated
  // opacity let Fabric flatten the overlay layer, which rebuilt the rail, caption and thumbnails at the very end of
  // closing (the flash in iOS 32, 2026-11-09). Both layers are also collapsable={false}.
  // Preserve the native interpolation graph through closing and unrelated renders. Keep the measured endpoints
  // after exit: progress=0 already restores the full-size frame, with zero corner radius and full overlay opacity.
  const mediaStyle = useMemo(() => ({ overflow: "hidden" as const,
    borderRadius: commentsProgress.interpolate({ inputRange: [0, 1], outputRange: [0, radii.sm / shrink] }),
    transform: [
      { translateX: commentsProgress.interpolate({ inputRange: [0, 1], outputRange: [0, shiftX] }) },
      { translateY: commentsProgress.interpolate({ inputRange: [0, 1], outputRange: [0, shiftY] }) },
      { scale: commentsProgress.interpolate({ inputRange: [0, 1], outputRange: [1, shrink] }) }],
  }), [commentsProgress, shiftX, shiftY, shrink]);
  const hasMediaFrame = mediaFrame !== null;
  const overlayOpacity = useMemo(() => commentsProgress.interpolate({ inputRange: [0, 1], outputRange: [1, hasMediaFrame ? 0 : 1] }), [commentsProgress, hasMediaFrame]);
  // A shrunk, visible video keeps playing; behind the opaque panel (large text, short screens) it pauses as before.
  const mediaObscured=relatedProductsOpen||(commentsPresented&&!mediaFrame)||authorVisible||shareVisible||feedbackVisible||optionsVisible;
  useEffect(()=>{if(!onPanelChange)return;onPanelChange(content.id,obscured);return()=>onPanelChange(content.id,false);},[content.id,obscured,onPanelChange]);
  const recommendation=useRecommendationFeedback(content,active&&foreground&&!obscured,active&&foreground);
  // Loading plan B: a work watched for a second has its first related product read ahead, so opening it is instant.
  const firstProductId = content.relatedProductIds[0];
  useEffect(() => {
    if (!active || !foreground || !firstProductId) return;
    const timer = setTimeout(() => prefetchProductDetail(firstProductId), 1000);
    return () => clearTimeout(timer);
  }, [active, foreground, firstProductId]);
  const actions = usePublicContentActions(content, onContentChange);
  const closeOptions = () => {
    if (optionsBusy) return;
    setOptionsVisible(false);
    setOptionsMode("main");
    setOptionsError(null);
  };
  const openOptions = () => {
    setOptionsMode("main");
    setOptionsError(null);
    setOptionsVisible(true);
  };
  const pendingHideKeyRef = useRef<{ readonly scope: string; readonly key: string } | null>(null);
  const pendingBlockKeyRef = useRef<{ readonly scope: string; readonly key: string } | null>(null);
  const pendingReportKeyRef = useRef<{ readonly scope: string; readonly key: string } | null>(null);
  const dismiss = async () => {
    if (optionsBusy) return;
    if (actions.sessionStatus !== "authenticated") {
      if (content.recommendation && onDismissed) {
        setOptionsVisible(false);
        onOpenAccount();
        return;
      }
      setOptionsVisible(false);
      onHideContent?.(content.id);
      toast.show("本次浏览已隐藏，登录后可长期记住", "success");
      return;
    }
    setOptionsBusy(true);
    setOptionsError(null);
    try {
      if (content.recommendation && onDismissed) {
        await recommendation.dismiss();
      } else {
        const scope = `${actions.sessionBinding ?? "anon"}:hide:${content.id}`;
        const idempotencyKey = pendingHideKeyRef.current?.scope === scope
          ? pendingHideKeyRef.current.key
          : createSessionBoundIdempotencyKey(actions.sessionBinding, "content-hide-creation");
        pendingHideKeyRef.current = { scope, key: idempotencyKey };
        await publicContent.setCreationHidden(content.id, true, idempotencyKey);
        pendingHideKeyRef.current = null;
      }
      setOptionsVisible(false);
      setOptionsMode("main");
      onHideContent?.(content.id);
      onDismissed?.(content.id);
      toast.show("已减少此类内容推荐", "success");
    } catch (error) {
      setOptionsError(isMobileApiError(error) ? error.message : copy.feedbackFailure);
    } finally {
      setOptionsBusy(false);
    }
  };
  const blockAuthor = async () => {
    if (optionsBusy) return;
    if (actions.sessionStatus !== "authenticated") {
      setOptionsVisible(false);
      onOpenAccount();
      return;
    }
    const scope = `${actions.sessionBinding ?? "anon"}:block:${content.author.id}`;
    const idempotencyKey = pendingBlockKeyRef.current?.scope === scope
      ? pendingBlockKeyRef.current.key
      : createSessionBoundIdempotencyKey(actions.sessionBinding, "content-block-author");
    pendingBlockKeyRef.current = { scope, key: idempotencyKey };
    setOptionsBusy(true);
    setOptionsError(null);
    try {
      await publicContent.setAuthorBlocked(content.author.id, true, idempotencyKey);
      pendingBlockKeyRef.current = null;
      setOptionsVisible(false);
      setOptionsMode("main");
      onBlockAuthor?.(content.author.id);
      onHideContent?.(content.id);
      onDismissed?.(content.id);
      toast.show(`已屏蔽 @${content.author.name}`, "success");
    } catch (error) {
      setOptionsError(isMobileApiError(error) ? error.message : copy.feedbackFailure);
    } finally {
      setOptionsBusy(false);
    }
  };
  const openReport = () => {
    if (optionsBusy) return;
    if (actions.sessionStatus !== "authenticated") { setOptionsVisible(false); onOpenAccount(); return; }
    setOptionsError(null);
    setOptionsMode("report");
  };
  const submitReport = async (category: ContentReportCategory) => {
    if (optionsBusy) return;
    const scope = `${actions.sessionBinding ?? "anon"}:creation:${content.id}:${category}`;
    const idempotencyKey = pendingReportKeyRef.current?.scope === scope
      ? pendingReportKeyRef.current.key
      : createSessionBoundIdempotencyKey(actions.sessionBinding, "content-report");
    pendingReportKeyRef.current = { scope, key: idempotencyKey };
    setOptionsBusy(true);
    setOptionsError(null);
    try {
      await publicContent.submitReport({
        resourceType: "creation",
        resourceId: content.id,
        category,
        idempotencyKey,
      });
      pendingReportKeyRef.current = null;
      setOptionsVisible(false);
      setOptionsMode("main");
      onHideContent?.(content.id);
      onDismissed?.(content.id);
      toast.show("已收到举报，已为你隐藏该作品", "success");
    } catch (error) {
      setOptionsError(isMobileApiError(error) ? error.message : copy.feedbackFailure);
    } finally {
      setOptionsBusy(false);
    }
  };
  const disabled = actions.mutation.busy || actions.sessionBusy;
  const pendingOperation = actions.mutation.feedback.status === "failure" && actions.mutation.feedback.retryPolicy === "same-key"
    ? actions.mutation.feedback.operation : null;
  const followDisabled = disabled || (pendingOperation !== null && pendingOperation !== "content-follow");
  const likeDisabled = disabled || (pendingOperation !== null && pendingOperation !== "content-like");
  const saveDisabled = disabled || (pendingOperation !== null && pendingOperation !== "content-save");
  const pendingLabel = pendingOperation === "content-like" ? copy.pendingLike
    : pendingOperation === "content-save" ? copy.pendingSave : copy.pendingFollow;
  const run = (operation: () => Promise<unknown>) => {
    if (actions.sessionStatus !== "authenticated") { onOpenAccount(); return; }
    setFeedbackVisible(false);
    void operation();
  };
  const optionsDark = ACTIVE_NAVIGATION_APPEARANCE === "dark";
  const optionsIconColor = optionsDark ? colors.inverse : colors.ink;
  const optionsChevronColor = optionsDark ? "rgba(255,255,255,0.45)" : colors.muted;
  const displayBody = cleanPublicContentBody(content.body);
  const cleanTitle = cleanPublicContentTitle(content.title);
  const showCombinedTitle = Boolean(cleanTitle && displayBody && !displayBody.startsWith(cleanTitle));
  const hasCaption = Boolean(showCombinedTitle || displayBody || cleanTitle);
  const shareTitle = cleanTitle || displayBody || "作品分享";
  return <View ref={page} collapsable={false} style={[styles.page, { height }]} testID="public-story-page">
    <Animated.View testID="story-media-frame" collapsable={false} style={[StyleSheet.absoluteFill, mediaStyle]}>
      <StoryMedia key={`${content.id}:${content.publicationVersion}:${content.videoUrl}`} content={content} active={active} current={current} inWindow={inWindow} obscured={mediaObscured} memory={playbackMemory} bufferBottomOffset={content.relatedProductIds.length ? barHeight : 0} onProgress={recommendation.onProgress} onFeedback={openOptions} />
    </Animated.View>
    <Animated.View collapsable={false} pointerEvents="box-none" style={[StyleSheet.absoluteFill, { opacity: overlayOpacity }]}>
    <View pointerEvents="none" style={styles.shade} />
    <ScrollView testID="story-action-rail" accessibilityElementsHidden={relatedProductsOpen} importantForAccessibility={relatedProductsOpen ? "no-hide-descendants" : "auto"} contentContainerStyle={styles.rail} style={[styles.railScroll, { bottom: content.relatedProductIds.length ? barHeight + spacing.xs : spacing.xs }]} showsVerticalScrollIndicator={false}>
      <View style={styles.avatarAction}>
      <Pressable accessibilityRole="button" accessibilityLabel={`查看创作者${content.author.name}`} onPress={() => setAuthorVisible(true)} style={styles.avatarLink}>
        {content.author.avatarUrl ? <Image source={{ uri: content.author.avatarUrl }} style={styles.avatar} /> : <View style={styles.avatarPlaceholder}><Text style={styles.inverse}>{content.author.name.slice(0, 1)}</Text></View>}
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={content.viewer.followingAuthor ? copy.followed : copy.follow} accessibilityState={{ disabled: followDisabled, selected: content.viewer.followingAuthor }} disabled={followDisabled} onPress={() => run(actions.toggleFollow)} style={styles.followAction}><View style={styles.followBadge}><AppIcon name={content.viewer.followingAuthor ? "check" : "plus"} color={colors.inverse} size={14} /></View></Pressable>
      </View>
      <RailAction icon="railHeart" activeColor={colors.railLike} label={content.viewer.liked ? copy.unlike : copy.like} count={content.metrics.likes} word={copy.like} selected={content.viewer.liked} disabled={likeDisabled} onPress={() => run(actions.toggleLike)} />
      <RailAction icon="railComment" label={copy.comment} count={content.metrics.comments} word={copy.comment} onPress={openComments} />
      <RailAction icon="railStar" activeColor={colors.gold} label={content.viewer.saved ? copy.unsave : copy.save} count={content.metrics.saves} word={copy.save} selected={content.viewer.saved} disabled={saveDisabled} onPress={() => run(actions.toggleSave)} />
      <RailAction icon="railShare" label={copy.share} count={content.metrics.shares} word={copy.share} onPress={() => setShareVisible(true)} />
    </ScrollView>
    <View style={styles.bottom} accessibilityElementsHidden={relatedProductsOpen} importantForAccessibility={relatedProductsOpen ? "no-hide-descendants" : "auto"}>
      <ScrollView style={styles.captionScroll} contentContainerStyle={styles.caption} showsVerticalScrollIndicator={false}>
        <View style={styles.authorRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={`打开${content.author.name}的主页`} hitSlop={{ top: 10, bottom: 4, left: 4, right: 12 }} onPress={() => setAuthorVisible(true)} style={styles.authorLink}><Text style={styles.author}>@{content.author.name}</Text></Pressable>
          {content.aiGenerated === true ? <View style={styles.aiBadge}><Text style={styles.aiBadgeText}>AI 生成</Text></View> : null}
        </View>
        {hasCaption ? (
          <Pressable accessibilityRole="button" accessibilityHint={copy.detailsHint} hitSlop={{ top: 6, bottom: 10, left: 4, right: 12 }} onPress={() => onOpenContent(content.id)} style={styles.captionAction}>
            {showCombinedTitle ? (
              <Text numberOfLines={3} style={styles.body}>
                <Text style={styles.inlineTitle}>{cleanTitle}</Text>
                <Text style={styles.inlineSeparator}> ｜ </Text>
                {displayBody}
              </Text>
            ) : displayBody ? (
              <Text numberOfLines={3} style={styles.body}>{displayBody}</Text>
            ) : (
              <Text numberOfLines={3} style={styles.body}><Text style={styles.inlineTitle}>{cleanTitle}</Text></Text>
            )}
          </Pressable>
        ) : null}
      </ScrollView>
      {actions.mutation.feedback.status === "failure" ? <Pressable accessibilityRole="button" disabled={actions.sessionBusy} onPress={() => pendingOperation ? run(actions.mutation.retry) : setFeedbackVisible(true)} style={styles.feedbackButton}><Text accessibilityLiveRegion="polite" style={styles.muted}>{pendingOperation ? pendingLabel : copy.feedback}</Text></Pressable> : null}
      {content.relatedProductIds.length ? <View style={{ height: barHeight }} /> : null}
    </View>
    {content.relatedProductIds.length ? <RelatedProductsSheet active={active && foreground} mode={relatedProductsMode}
      productIds={content.relatedProductIds} onBarHeight={setBarHeight}
      onChangeMode={onChangeRelatedMode} onClose={onCloseRelatedProducts}
      onOpenProduct={id=>{recommendation.onProductOpened();onOpenProduct(id);}} /> : null}
    </Animated.View>
    <Modal visible={authorVisible} animationType={reducedMotion ? "none" : "slide"} onRequestClose={() => setAuthorVisible(false)}>
      {authorVisible ? <View style={styles.authorScreen}><PublicEntityDetailScreen entity={contentAuthorSummary(content.author)} backLabel="返回首页" onBack={() => setAuthorVisible(false)} onOpenContent={(id) => { setAuthorVisible(false); onOpenContent(id); }} onOpenProduct={(id) => { setAuthorVisible(false); onOpenProduct(id); }} /></View> : null}
    </Modal>
    <Modal transparent visible={feedbackVisible && actions.mutation.feedback.status === "failure"} animationType="none" onRequestClose={() => setFeedbackVisible(false)}>
      <View style={styles.modalRoot}><Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={() => setFeedbackVisible(false)} style={styles.scrim} /><View accessibilityViewIsModal style={styles.sheet}><Pressable accessibilityRole="button" onPress={() => setFeedbackVisible(false)} style={styles.close}><Text>{copy.close}</Text></Pressable><ScrollView><ContentMutationFeedbackView feedback={actions.mutation.feedback} onAuthenticate={() => { setFeedbackVisible(false); onOpenAccount(); }} onRetry={() => void actions.mutation.retry()} /></ScrollView></View></View>
    </Modal>
    <PublicContentCommentsSheet content={content} onClose={closeComments} onContentChange={onContentChange} visible={commentsVisible}
      progress={commentsProgress} mediaBehind={mediaFrame !== null} onClosed={() => setCommentsPresented(false)} />
    <Modal transparent visible={optionsVisible} animationType={reducedMotion?"none":"fade"} onRequestClose={closeOptions}>
      <View style={styles.modalRoot}>
        <Pressable accessibilityRole="button" accessibilityLabel={copy.close} disabled={optionsBusy} onPress={closeOptions} style={[styles.optionsScrim, optionsDark && styles.optionsScrimDark]} />
        <View accessibilityViewIsModal style={[styles.optionsSheet, optionsDark && styles.optionsSheetDark]}>
          <View style={[styles.optionsHandle, optionsDark && styles.optionsHandleDark]} />
          {optionsMode === "main" ? (
            <View style={[styles.optionsGroup, optionsDark && styles.optionsGroupDark]}>
              <Pressable accessibilityRole="button" accessibilityState={{ busy: optionsBusy, disabled: optionsBusy }} disabled={optionsBusy} onPress={() => void dismiss()} style={({ pressed }) => [styles.optionsRow, pressed && (optionsDark ? styles.optionsRowPressedDark : styles.optionsRowPressed)]}>
                <OutlineIcon name="heartOff" size={20} color={optionsIconColor} />
                <Text style={[styles.optionsRowText, optionsDark && styles.optionsRowTextDark]}>{copy.notInterested}</Text>
              </Pressable>
              <View style={[styles.optionsDivider, optionsDark && styles.optionsDividerDark]} />
              <Pressable accessibilityRole="button" accessibilityState={{ busy: optionsBusy, disabled: optionsBusy }} disabled={optionsBusy} onPress={() => void blockAuthor()} style={({ pressed }) => [styles.optionsRow, pressed && (optionsDark ? styles.optionsRowPressedDark : styles.optionsRowPressed)]}>
                <OutlineIcon name="userX" size={20} color={optionsIconColor} />
                <Text style={[styles.optionsRowText, optionsDark && styles.optionsRowTextDark]}>屏蔽该作者</Text>
              </Pressable>
              <View style={[styles.optionsDivider, optionsDark && styles.optionsDividerDark]} />
              <Pressable accessibilityRole="button" accessibilityState={{ disabled: optionsBusy }} disabled={optionsBusy} onPress={openReport} style={({ pressed }) => [styles.optionsRow, pressed && (optionsDark ? styles.optionsRowPressedDark : styles.optionsRowPressed)]}>
                <OutlineIcon name="alertTriangle" size={20} color={optionsDark ? colors.inverse : colors.rose} />
                <Text style={[styles.optionsRowText, optionsDark ? styles.optionsRowTextDark : styles.optionsRowDangerText]}>举报</Text>
                <View style={styles.optionsChevron}><AppIcon name="chevron-right" size={16} color={optionsChevronColor} /></View>
              </Pressable>
            </View>
          ) : (
            <>
              <View style={styles.optionsSubHeader}>
                <Pressable accessibilityRole="button" accessibilityLabel="返回" disabled={optionsBusy} onPress={() => { setOptionsMode("main"); setOptionsError(null); }} style={({ pressed }) => [styles.optionsBackButton, pressed && styles.pressed]}>
                  <AppIcon name="back" size={20} color={optionsIconColor} />
                </Pressable>
                <Text accessibilityRole="header" style={[styles.optionsSubTitle, optionsDark && styles.optionsSubTitleDark]}>举报</Text>
                {optionsBusy ? <ActivityIndicator color={optionsIconColor} /> : null}
              </View>
              <View style={[styles.optionsGroup, optionsDark && styles.optionsGroupDark]}>
                {STORY_REPORT_REASONS.map((reason, index) => (
                  <View key={reason.category}>
                    {index > 0 ? <View style={[styles.optionsDivider, optionsDark && styles.optionsDividerDark]} /> : null}
                    <Pressable accessibilityRole="button" accessibilityState={{ busy: optionsBusy, disabled: optionsBusy }} disabled={optionsBusy}
                      onPress={() => void submitReport(reason.category)} style={({ pressed }) => [styles.optionsRow, pressed && (optionsDark ? styles.optionsRowPressedDark : styles.optionsRowPressed)]}>
                      <Text style={[styles.optionsRowText, optionsDark && styles.optionsRowTextDark]}>{reason.label}</Text>
                      <View style={styles.optionsChevron}><AppIcon name="chevron-right" size={16} color={optionsChevronColor} /></View>
                    </Pressable>
                  </View>
                ))}
              </View>
            </>
          )}
          {optionsError ? <Text accessibilityLiveRegion="polite" style={[styles.optionsError, optionsDark && styles.optionsErrorDark]}>{optionsError}</Text> : null}
        </View>
      </View>
    </Modal>
    <ShareSheet
      target={{ kind: "content", id: content.id, title: shareTitle }}
      title={shareTitle}
      coverUrl={content.coverUrl}
      authorName={content.author.name}
      recommendationSessionId={content.recommendation?.sessionId ?? null}
      onClose={() => setShareVisible(false)}
      visible={shareVisible}
    />
  </View>;
});

const STORY_REPORT_REASONS: readonly { readonly category: ContentReportCategory; readonly label: string }[] = [
  { category: "spam", label: "垃圾广告" },
  { category: "misleading", label: "虚假误导" },
  { category: "infringement", label: "抄袭侵权" },
  { category: "abuse", label: "辱骂不友善" },
  { category: "nudity", label: "色情低俗" },
  { category: "violence", label: "暴力血腥 / 危险行为" },
  { category: "illegal", label: "违法违规" },
];

/** A zero (or unknown) count shows the action word instead of "0"; the spoken label keeps the real count. */
function RailAction({ icon, activeColor = colors.railLike, label, count, word, selected = false, disabled = false, onPress }: {
  readonly icon: OutlineIconName; readonly activeColor?: string; readonly label: string; readonly count: number | null; readonly word: string; readonly selected?: boolean; readonly disabled?: boolean; readonly onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={count === null ? label : `${label}，${count}`} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.railAction, pressed && styles.pressed]}>
      <View style={styles.railIconShadow}>
        <OutlineIcon name={icon} color={selected ? activeColor : colors.inverse} size={35} />
      </View>
      <Text style={styles.railText}>{count ? formatCount(count) : word}</Text>
    </Pressable>
  );
}
function formatCount(value: number): string { return value >= 10000 ? `${(value / 10000).toFixed(1)}万` : String(value); }
const styles = StyleSheet.create({
  page: { width: "100%", backgroundColor: colors.ink, overflow: "hidden" }, coverMissing: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  shade: { ...StyleSheet.absoluteFill, experimental_backgroundImage: brandGradients.story },
  videoNotice: { ...typography.small, color: colors.inverse, padding: spacing.md, marginTop: 48 },
  railScroll: { position: "absolute", zIndex: 1, right: spacing.xs, top: "32%", width: 64 },
  rail: { flexGrow: 1, justifyContent: "flex-end", alignItems: "center", gap: 10, paddingVertical: spacing.xs },
  railAction: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", gap: 3, paddingVertical: 0 },
  railIconShadow: { shadowColor: "#000000", shadowOpacity: 0.42, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  railText: { ...typography.label, fontSize: 12, color: colors.inverse, textAlign: "center", textShadowColor: "rgba(0,0,0,0.58)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
  avatarAction: { width: 56, height: touchTargets.minimum + 26, alignItems: "center" }, avatarLink: { width: 50, height: 50, alignItems: "center", justifyContent: "center", shadowColor: "#000000", shadowOpacity: 0.3, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 }, avatar: { width: 48, height: 48, borderRadius: 24, borderWidth: 2, borderColor: colors.inverse },
  avatarPlaceholder: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.darkGlass, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: colors.inverse },
  followAction: { position: "absolute", top: touchTargets.minimum - 10, width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "flex-start" },
  followBadge: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.railLike, borderWidth: 1.5, borderColor: colors.inverse, alignItems: "center", justifyContent: "center" },
  authorRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexWrap: "wrap" },
  authorLink: { paddingVertical: 2, justifyContent: "center", alignSelf: "flex-start" }, authorScreen: { flex: 1, backgroundColor: colors.canvas },
  aiBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radii.pill, backgroundColor: "rgba(17, 24, 39, 0.56)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255, 255, 255, 0.28)" },
  aiBadgeText: { fontSize: 11, lineHeight: 15, fontWeight: "600", color: "rgba(255, 255, 255, 0.92)" },
  inverse: { ...typography.heading, color: colors.inverse }, muted: { ...typography.small, color: colors.inverseMuted },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "46%" },
  captionScroll: { flexShrink: 1, marginRight: 78 }, caption: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: 10, gap: 4 }, author: { fontSize: 17, lineHeight: 22, fontWeight: "700", color: colors.inverse, textShadowColor: "rgba(0,0,0,0.45)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 },
  captionAction: { paddingTop: 1 }, inlineTitle: { fontSize: 14.5, lineHeight: 20, fontWeight: "700", color: colors.inverse }, inlineSeparator: { fontSize: 14.5, lineHeight: 20, color: "rgba(255,255,255,0.68)" }, body: { fontSize: 14.5, lineHeight: 20, color: "rgba(255,255,255,0.92)", textShadowColor: "rgba(0,0,0,0.42)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 },
  feedbackButton: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, justifyContent: "center" },
  modalRoot: { flex: 1, justifyContent: "flex-end" }, scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  optionsScrim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0, 0, 0, 0.36)" },
  optionsScrimDark: { backgroundColor: "rgba(0, 0, 0, 0.44)" },
  optionsSheet: { backgroundColor: "#F3F4F6", borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 28, gap: 10 },
  optionsSheetDark: { backgroundColor: "rgba(28, 29, 34, 0.94)" },
  optionsHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: "#D1D5DB", alignSelf: "center", marginBottom: 4 },
  optionsHandleDark: { backgroundColor: "rgba(255, 255, 255, 0.24)" },
  optionsGroup: { backgroundColor: colors.surface, borderRadius: 14, overflow: "hidden" },
  optionsGroupDark: { backgroundColor: "rgba(255, 255, 255, 0.085)" },
  optionsRow: { minHeight: 50, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 13 },
  optionsRowPressed: { backgroundColor: "#F4F5F7" },
  optionsRowPressedDark: { backgroundColor: "rgba(255, 255, 255, 0.08)" },
  optionsRowText: { ...typography.body, color: colors.ink, fontWeight: "500" },
  optionsRowTextDark: { color: "#F3F4F6" },
  optionsRowDangerText: { color: colors.rose, fontWeight: "600" },
  optionsDivider: { height: StyleSheet.hairlineWidth, backgroundColor: "#ECEEF2", marginLeft: 48, marginRight: 14 },
  optionsDividerDark: { backgroundColor: "rgba(255, 255, 255, 0.08)" },
  optionsChevron: { marginLeft: "auto" },
  optionsSubHeader: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 4, minHeight: 36 },
  optionsBackButton: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  optionsSubTitle: { ...typography.heading, color: colors.ink, flex: 1 },
  optionsSubTitleDark: { color: colors.inverse },
  optionsError: { ...typography.small, color: colors.rose, textAlign: "center", paddingTop: 2 },
  optionsErrorDark: { color: "#FDA4AF" },
  sheet: { maxHeight: "80%", backgroundColor: colors.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, padding: spacing.lg, paddingBottom: spacing.xl },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, sheetTitle: { ...typography.heading, color: colors.ink, flex: 1 },
  sheetBody: { ...typography.body, color: colors.muted, marginBottom: spacing.md }, close: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, justifyContent: "center", alignItems: "center" },
  productRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm }, productPlaceholder: { width: 64, height: 64, borderRadius: radii.sm, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  productLabel: { ...typography.body, color: colors.ink, flex: 1 }, pressed: { opacity: 0.65 },
});
