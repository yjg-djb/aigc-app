import { AppModal as Modal } from "../../shared/ui/AppModal";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import type { FeedPlaybackMemory } from "../../shared/content/recommendationFeedback.ts";
import { useRecommendationFeedback } from "./useRecommendationFeedback.ts";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { cleanPublicContentBody } from "../../shared/content/storyBody.ts";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion.ts";
import { brandGradients, colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { OutlineIcon, type OutlineIconName } from "../../shared/ui/OutlineIcon.tsx";
import { ShareSheet } from "../../shared/ui/ShareSheet.tsx";
import { PublicContentCommentsSheet } from "../content/PublicContentCommentsSheet.tsx";
import { commentsMediaLayout } from "../content/commentsMediaLayout.ts";
import { ContentMutationFeedbackView } from "../content/ContentMutationFeedbackView.tsx";
import { contentAuthorSummary, PublicEntityDetailScreen } from "../content/PublicEntityDetailScreen.tsx";
import { usePublicContentActions } from "../content/usePublicContentActions.ts";
import { discoverMessages as copy } from "./discoverMessages.ts";

import { StoryMedia } from "./StoryMedia.tsx";
import { RelatedProductsSheet } from "./RelatedProductsSheet";
import { prefetchProductDetail } from "../market/usePublicProductDetail.ts";

type Props = {
  readonly playbackMemory?: FeedPlaybackMemory; readonly onDismissed?: (id:string)=>void;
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

export const PublicStoryPage = memo(function PublicStoryPage({ playbackMemory, onDismissed, onPanelChange, content, height, active = false, inWindow = false, current, onCommentsChange, onContentChange, onOpenContent, onOpenAccount, relatedProductsMode, onChangeRelatedMode, onCloseRelatedProducts, onOpenProduct }: Props) {
  const relatedProductsOpen = relatedProductsMode !== null;
  const [barHeight, setBarHeight] = useState<number>(touchTargets.minimum);
  const [commentsVisible, setCommentsVisible] = useState(false);
  const [commentsPresented, setCommentsPresented] = useState(false);
  const [authorVisible, setAuthorVisible] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const [feedbackVisible, setFeedbackVisible] = useState(false);
  const reducedMotion = useReducedMotion();
  const foreground=useScreenActivity();
  const [optionsVisible,setOptionsVisible]=useState(false),[dismissing,setDismissing]=useState(false),[dismissError,setDismissError]=useState(false);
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
  const shrink = mediaFrame ? Math.max(0.2, (coverTop - 2 * spacing.sm) / mediaFrame.height) : 1;
  // Always the same animated nodes (identity while closed), never swapped for plain values: dropping an animated
  // opacity let Fabric flatten the overlay layer, which rebuilt the rail, caption and thumbnails at the very end of
  // closing (the flash in iOS 32, 2026-11-09). Both layers are also collapsable={false}.
  const shiftX = mediaFrame ? window.width / 2 - (mediaFrame.x + mediaFrame.width / 2) : 0;
  const shiftY = mediaFrame ? coverTop / 2 - (mediaFrame.y + mediaFrame.height / 2) : 0;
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
  const dismiss=async()=>{if(dismissing)return;if(actions.sessionStatus!=="authenticated"){setOptionsVisible(false);onOpenAccount();return;}
    setDismissing(true);setDismissError(false);
    try{await recommendation.dismiss();setOptionsVisible(false);onDismissed?.(content.id);}catch{setDismissError(true);}finally{setDismissing(false);}
  };
  const actions = usePublicContentActions(content, onContentChange);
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
  const displayBody = cleanPublicContentBody(content.body);
  return <View ref={page} collapsable={false} style={[styles.page, { height }]} testID="public-story-page">
    <Animated.View testID="story-media-frame" collapsable={false} style={[StyleSheet.absoluteFill, mediaStyle]}>
      <StoryMedia key={`${content.id}:${content.publicationVersion}:${content.videoUrl}`} content={content} active={active} current={current} inWindow={inWindow} obscured={mediaObscured} memory={playbackMemory} onProgress={recommendation.onProgress} onFeedback={content.recommendation&&onDismissed?()=>setOptionsVisible(true):undefined} />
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
      <ScrollView style={styles.captionScroll} contentContainerStyle={styles.caption}>
        <Pressable accessibilityRole="button" accessibilityLabel={`打开${content.author.name}的主页`} onPress={() => setAuthorVisible(true)} style={styles.authorLink}><Text style={styles.author}>@{content.author.name}</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityHint={copy.detailsHint} onPress={() => onOpenContent(content.id)} style={styles.captionAction}>
          <Text style={styles.title}>{content.title}</Text>
          {displayBody ? <Text numberOfLines={3} style={styles.body}>{displayBody}</Text> : null}
        </Pressable>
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
    <Modal transparent visible={optionsVisible} animationType={reducedMotion?"none":"fade"} onRequestClose={()=>{if(!dismissing)setOptionsVisible(false);}}>
      <View style={styles.modalRoot}><Pressable accessibilityRole="button" accessibilityLabel={copy.close} disabled={dismissing} onPress={()=>setOptionsVisible(false)} style={styles.scrim}/>
        <View accessibilityViewIsModal style={styles.sheet}>
          <Pressable accessibilityRole="button" accessibilityState={{busy:dismissing,disabled:dismissing}} disabled={dismissing} onPress={()=>void dismiss()} style={styles.close}><Text>{copy.notInterested}</Text></Pressable>
          {dismissError?<Text accessibilityLiveRegion="polite">{copy.feedbackFailure}</Text>:null}
          <Pressable accessibilityRole="button" disabled={dismissing} onPress={()=>setOptionsVisible(false)} style={styles.close}><Text>{copy.cancel}</Text></Pressable>
        </View>
      </View>
    </Modal>
    <ShareSheet target={{ kind: "content", id: content.id, title: content.title }} title={content.title} onClose={() => setShareVisible(false)} visible={shareVisible} />
  </View>;
});

/** A zero (or unknown) count shows the action word instead of "0"; the spoken label keeps the real count. */
function RailAction({ icon, activeColor = colors.railLike, label, count, word, selected = false, disabled = false, onPress }: {
  readonly icon: OutlineIconName; readonly activeColor?: string; readonly label: string; readonly count: number | null; readonly word: string; readonly selected?: boolean; readonly disabled?: boolean; readonly onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={count === null ? label : `${label}，${count}`} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.railAction, pressed && styles.pressed]}>
      <View style={styles.railIconShadow}>
        <OutlineIcon name={icon} color={selected ? activeColor : colors.inverse} size={30} />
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
  railScroll: { position: "absolute", zIndex: 1, right: spacing.xs, top: "34%", width: 58 },
  rail: { flexGrow: 1, justifyContent: "flex-end", alignItems: "center", gap: spacing.xs, paddingVertical: spacing.xs },
  railAction: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", gap: 3, paddingVertical: 0 },
  railIconShadow: { shadowColor: "#000000", shadowOpacity: 0.42, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  railText: { ...typography.label, color: colors.inverse, textAlign: "center", textShadowColor: "rgba(0,0,0,0.58)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
  avatarAction: { width: 52, height: touchTargets.minimum + 24, alignItems: "center" }, avatarLink: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center", shadowColor: "#000000", shadowOpacity: 0.3, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 }, avatar: { width: 46, height: 46, borderRadius: 23, borderWidth: 2, borderColor: colors.inverse },
  avatarPlaceholder: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.darkGlass, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: colors.inverse },
  followAction: { position: "absolute", top: touchTargets.minimum - 12, width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "flex-start" },
  followBadge: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.railLike, borderWidth: 1.5, borderColor: colors.inverse, alignItems: "center", justifyContent: "center" },
  authorLink: { minHeight: touchTargets.minimum, justifyContent: "center", alignSelf: "flex-start" }, authorScreen: { flex: 1, backgroundColor: colors.canvas },
  inverse: { ...typography.heading, color: colors.inverse }, muted: { ...typography.small, color: colors.inverseMuted },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "46%" },
  captionScroll: { flexShrink: 1, marginRight: 72 }, caption: { padding: spacing.md }, author: { ...typography.body, fontWeight: "700", color: colors.inverse },
  captionAction: { minHeight: touchTargets.minimum }, title: { ...typography.heading, color: colors.inverse, marginTop: spacing.xs }, body: { ...typography.small, color: colors.inverse, marginTop: spacing.xs },
  feedbackButton: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, justifyContent: "center" },
  modalRoot: { flex: 1, justifyContent: "flex-end" }, scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: { maxHeight: "80%", backgroundColor: colors.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, padding: spacing.lg, paddingBottom: spacing.xl },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, sheetTitle: { ...typography.heading, color: colors.ink, flex: 1 },
  sheetBody: { ...typography.body, color: colors.muted, marginBottom: spacing.md }, close: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, justifyContent: "center", alignItems: "center" },
  productRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm }, productPlaceholder: { width: 64, height: 64, borderRadius: radii.sm, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  productLabel: { ...typography.body, color: colors.ink, flex: 1 }, pressed: { opacity: 0.65 },
});
