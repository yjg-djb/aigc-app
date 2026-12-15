import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { HomeMessageEntry } from "../messages/HomeMessageEntry.tsx";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Animated, FlatList, Image, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, View, type ViewToken } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { colors, motion, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion.ts";
import { SearchGlyph } from "../../shared/ui/Primitives.tsx";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { LogoRevealLoading } from "../../shared/ui/LogoRevealLoading.tsx";
import { usePublicContentFeed, type PublicContentFeedMode } from "../content/usePublicContentFeed.ts";
import { PublicStoryPage } from "./PublicStoryPage.tsx";
import { useRecordViewing } from "../history/useRecordViewing.ts";
import { discoverMessages as copy } from "./discoverMessages.ts";

import type { FeedPlaybackMemory } from "../../shared/content/recommendationFeedback.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { inVideoWindow, visibleVideoIndex } from "../../platform/media/videoWindow.ts";
const viewabilityConfig = { itemVisiblePercentThreshold: 80 };
const HISTORY_MINIMUM_VISIBLE_MS = 2_000;
const EMPTY_ID_SET: ReadonlySet<string> = new Set();
type Props = {
  readonly contentFeedRevision: number;
  readonly resetRevision?: number;
  readonly onOpenContent: (contentId: string) => void;
  readonly onOpenProduct: (productId: string) => void;
  readonly onOpenAccount: () => void;
  readonly onSearch: () => void;
  readonly onOpenMessages: () => void;
  readonly onOpenPublishing: () => void;
};

export function PublicDiscoverScreen({ contentFeedRevision, resetRevision = 0, onOpenContent, onOpenProduct, onOpenAccount, onSearch, onOpenPublishing, onOpenMessages }: Props) {
  const session = useMobileSession();
  const foreground = useScreenActivity();
  const foregroundRef = useRef(foreground);
  useLayoutEffect(() => { foregroundRef.current = foreground; }, [foreground]);
  const [mode, setMode] = useState<PublicContentFeedMode>("recommend");
  const [pageHeight, setPageHeight] = useState(0);
  const [panelOpen, setPanelOpen] = useState(false);
  // A covering route hides the bottom bar and changes the retained home's viewport. Keep the page geometry
  // while hidden (and throughout a panel/keyboard transition); height must never be a React list identity.
  const measuredHeight = useRef(0), keyboardOpen = useRef(Keyboard.isVisible()), openPanels = useRef(new Set<string>());
  const settleHeight = useCallback(() => {
    if (foregroundRef.current && !keyboardOpen.current && openPanels.current.size === 0 && measuredHeight.current > 0) setPageHeight(measuredHeight.current);
  }, []);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => { keyboardOpen.current = true; });
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => { keyboardOpen.current = false; });
    return () => { show.remove(); hide.remove(); };
  }, []);
  const onPanelChange = useCallback((id: string, open: boolean) => {
    if (open) openPanels.current.add(id); else { openPanels.current.delete(id); settleHeight(); }
    setPanelOpen(openPanels.current.size > 0);
  }, [settleHeight]);
  // The comment panel shrinks a page's video into the top of the screen; this header fades out of its way meanwhile.
  const reducedMotion = useReducedMotion();
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [headerOpacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    const animation = Animated.timing(headerOpacity, { toValue: commentsOpen ? 0 : 1, duration: reducedMotion ? 0 : motion.shareSheet, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [commentsOpen, headerOpacity, reducedMotion]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [visibleIndex, setVisibleIndex] = useState<number | null>(null);
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    if (!foregroundRef.current) return;
    const next = viewableItems.find(item => item.isViewable)?.index;
    setVisibleIndex(next ?? null);
    if (next != null) setActiveIndex(next);
  }, []);
  const [scrolling, setScrolling] = useState(false);
  const [productMode, setProductMode] = useState<"half" | "full" | null>(null);
  const [relatedContentId, setRelatedContentId] = useState("");
  const feedbackScope = `${session.status}:${session.sessionBinding ?? "anonymous"}`;
  const [blockedAuthorsState, setBlockedAuthorsState] = useState<{ readonly scope: string; readonly ids: ReadonlySet<string> }>(() => ({ scope: feedbackScope, ids: new Set() }));
  const [hiddenWorksState, setHiddenWorksState] = useState<{ readonly scope: string; readonly ids: ReadonlySet<string> }>(() => ({ scope: feedbackScope, ids: new Set() }));
  const blockedAuthorIds = blockedAuthorsState.scope === feedbackScope ? blockedAuthorsState.ids : EMPTY_ID_SET;
  const hiddenWorkIds = hiddenWorksState.scope === feedbackScope ? hiddenWorksState.ids : EMPTY_ID_SET;
  const blockAuthor = useCallback((authorId: string) => {
    const normalized = authorId.toLowerCase();
    setBlockedAuthorsState((current) => {
      const base = current.scope === feedbackScope ? current.ids : new Set<string>();
      return { scope: feedbackScope, ids: new Set([...base, normalized]) };
    });
  }, [feedbackScope]);
  const hideWork = useCallback((contentId: string) => {
    const normalized = contentId.toLowerCase();
    setHiddenWorksState((current) => {
      const base = current.scope === feedbackScope ? current.ids : new Set<string>();
      return { scope: feedbackScope, ids: new Set([...base, normalized]) };
    });
  }, [feedbackScope]);
  const resumeScope=`${mode}:${session.status}:${session.sessionBinding??"anonymous"}`;
  const playbackMemory=useMemo(()=>({scope:resumeScope,items:new Map() as FeedPlaybackMemory}),[resumeScope]);
  const [resume,setResume]=useState<{scope:string;id:string}|null>(null);
  if(resume&&resume.scope!==resumeScope)setResume(null);
  useEffect(() => { setProductMode(null); setActiveIndex(-1); setScrolling(false); }, [mode, session.sessionBinding, session.status]);
  const lastViewed = useRef<{ scope: string; id: string } | null>(null);
  const list = useRef<FlatList<PublicContent>>(null);
  const lastResetRevision = useRef(resetRevision);
  useEffect(() => {
    if (resetRevision === lastResetRevision.current) return;
    lastResetRevision.current = resetRevision;
    lastViewed.current = null;
    setResume(null);
    setProductMode(null);
    setActiveIndex(0);
    setScrolling(false);
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [resetRevision]);
  const resumeContentId=resume?.scope===resumeScope?resume.id:null;
  const feed = usePublicContentFeed(mode, contentFeedRevision,resumeContentId);
  const visibleFeedItems = useMemo(() => {
    if (feed.state.status !== "content") return [];
    if (hiddenWorkIds.size === 0 && blockedAuthorIds.size === 0) return feed.state.data.items;
    return feed.state.data.items.filter(item => !hiddenWorkIds.has(item.id.toLowerCase()) && !(item.author?.id && blockedAuthorIds.has(item.author.id.toLowerCase())));
  }, [blockedAuthorIds, feed.state, hiddenWorkIds]);
  // If an entire fetched page is hidden/blocked, automatically pull the next page instead of showing a dead empty screen.
  const pageExhaustedByFilters = feed.state.status === "content" && visibleFeedItems.length === 0 && Boolean(feed.state.data.nextCursor);
  useEffect(() => {
    if (!pageExhaustedByFilters || feed.loadingMore || feed.loadMoreError) return;
    feed.loadMore();
  }, [pageExhaustedByFilters, feed.loadingMore, feed.loadMoreError, feed.loadMore]);
  // Capture every departure, including the header's publish/messages/search actions and tab switches.
  // Updating the request anchor only on departure avoids a feed request on every swipe.
  useLayoutEffect(() => {
    if (foreground) {
      const item = visibleFeedItems[activeIndex];
      if (item && !feed.revalidating) lastViewed.current = { scope: resumeScope, id: item.id };
      return;
    }
    const anchor = lastViewed.current;
    if (anchor?.scope === resumeScope) setResume(prior => prior?.scope === anchor.scope && prior.id === anchor.id ? prior : anchor);
  }, [foreground, visibleFeedItems, feed.revalidating, activeIndex, resumeScope]);
  // On return the list stays mounted while the feed revalidates; when the fresh read lands, re-anchor once on the
  // item the person left from (it may have moved), without remounting the list or its videos.
  const previousHeight = useRef(pageHeight);
  useLayoutEffect(() => {
    const resized = previousHeight.current > 0 && previousHeight.current !== pageHeight;
    previousHeight.current = pageHeight;
    if (resized && activeIndex >= 0 && activeIndex < visibleFeedItems.length) list.current?.scrollToIndex({ index: activeIndex, animated: false });
  }, [pageHeight, activeIndex, visibleFeedItems.length]);
  const [anchorPending, setAnchorPending] = useState(false);
  if (feed.revalidating && !anchorPending) setAnchorPending(true);
  useEffect(() => {
    if (!anchorPending || feed.revalidating) return;
    setAnchorPending(false);
    if (feed.state.status !== "content" || !resumeContentId) return;
    const index = visibleFeedItems.findIndex(item => item.id === resumeContentId);
    if (index < 0 || index === activeIndex) return;
    list.current?.scrollToIndex({ index, animated: false });
    setActiveIndex(index);
  }, [anchorPending, feed.revalidating, feed.state, visibleFeedItems, resumeContentId, activeIndex]);
  const visibleContentId = !scrolling && !panelOpen && activeIndex >= 0 && visibleIndex === activeIndex ? visibleFeedItems[activeIndex]?.id ?? null : null;
  useRecordViewing("content", visibleContentId, HISTORY_MINIMUM_VISIBLE_MS);
  const prefetchedCovers = useRef(new Set<string>());
  useEffect(() => {
    if (!foreground || visibleFeedItems.length === 0 || typeof Image.prefetch !== "function") return;
    const base = activeIndex >= 0 ? activeIndex : 0;
    for (const offset of [0, 1, 2, -1]) {
      const coverUrl = visibleFeedItems[base + offset]?.coverUrl;
      if (!coverUrl || prefetchedCovers.current.has(coverUrl)) continue;
      if (prefetchedCovers.current.size >= 120) prefetchedCovers.current.clear();
      prefetchedCovers.current.add(coverUrl);
      void Promise.resolve(Image.prefetch(coverUrl)).catch(() => { prefetchedCovers.current.delete(coverUrl); });
    }
  }, [foreground, visibleFeedItems, activeIndex]);
  const refresh=()=>{setResume(null);setActiveIndex(-1);setScrolling(false);feed.retry();};
  const relatedContent=visibleFeedItems.find(item=>item.id===relatedContentId);
  if(productMode&&(!relatedContent||!relatedContent.relatedProductIds.length))setProductMode(null);
  const authenticationRequired = feed.state.status === "error" && (feed.state.error.kind === "authentication" || feed.state.error.status === 401);
  return <View style={styles.screen} testID="public-discover-immersive">
    <Animated.View pointerEvents={commentsOpen ? "none" : "auto"} style={[styles.header, { opacity: headerOpacity }]} accessibilityElementsHidden={productMode !== null || commentsOpen} importantForAccessibility={productMode ? "no-hide-descendants" : "auto"}>
      <View style={styles.headerLeft}>
        <Pressable accessibilityLabel={copy.publish} accessibilityRole="button" onPress={onOpenPublishing} style={({ pressed }) => [styles.publish, pressed && styles.pressed]}>
          <View style={styles.publishFrame}><AppIcon name="plus" size={14} color="rgba(255,255,255,0.93)" /><Text style={styles.publishText}>发布</Text></View>
        </Pressable>
      </View>
      <View style={styles.tabs} accessibilityRole="tablist">
        {(["recommend", "following"] as const).map(value => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: mode === value }} onPress={() => { if (value === "following" && session.status !== "authenticated") { onOpenAccount(); return; } if (value === mode) { list.current?.scrollToOffset?.({ offset: 0, animated: true }); refresh(); return; } setMode(value); }} style={styles.tab}>
          <Text style={[styles.tabText, mode === value && styles.tabTextActive]}>{copy[value]}</Text>
          {mode === value ? <View style={styles.underline} /> : null}
        </Pressable>)}
      </View>
      <View style={styles.headerRight}>
        <HomeMessageEntry onPress={onOpenMessages} />
        <Pressable accessibilityLabel={copy.search} accessibilityRole="button" onPress={onSearch} style={({ pressed }) => [styles.search, pressed && styles.pressed]}><SearchGlyph color={colors.inverse} size={24} /></Pressable>
      </View>
    </Animated.View>
    <View style={styles.feed} onLayout={event => { measuredHeight.current = event.nativeEvent.layout.height; settleHeight(); }}>
      {feed.state.status === "loading" ? <View style={styles.loadingState}><LogoRevealLoading label={copy.loading} width={112} /></View> : null}
      {feed.state.status === "error" ? <FeedState title={authenticationRequired ? copy.signInTitle : copy.errorTitle} body={authenticationRequired ? copy.signInBody : copy.errorBody} action={authenticationRequired ? (session.status === "unverified" ? copy.verify : copy.signIn) : copy.retry} busy={authenticationRequired && session.busy} onAction={authenticationRequired ? onOpenAccount : refresh} details={errorMeta(feed.state.error)} /> : null}
      {feed.state.status === "empty" ? <FeedState title={mode === "following" ? copy.followingEmpty : copy.empty} body={mode === "following" ? copy.followingEmptyBody : copy.emptyBody} action={mode === "following" ? copy.backToRecommend : copy.retry} onAction={() => mode === "following" ? setMode("recommend") : feed.retry()} /> : null}
      {feed.state.status === "content" && visibleFeedItems.length === 0 ? (
        feed.loadMoreError ? (
          <FeedState title={copy.moreError} body={copy.errorBody} action={copy.retry} onAction={feed.loadMoreError.code === "CONTENT_RECOMMENDATION_REFRESH_REQUIRED" ? refresh : feed.loadMore} details={errorMeta(feed.loadMoreError)} />
        ) : (feed.loadingMore || feed.state.data.nextCursor) ? (
          <View style={styles.loadingState}><LogoRevealLoading label={copy.loading} width={112} /></View>
        ) : (
          <FeedState title={mode === "following" ? copy.followingEmpty : copy.empty} body={mode === "following" ? copy.followingEmptyBody : copy.emptyBody} action={mode === "following" ? copy.backToRecommend : copy.retry} onAction={() => mode === "following" ? setMode("recommend") : feed.retry()} />
        )
      ) : null}
      {feed.state.status === "content" && visibleFeedItems.length > 0 && pageHeight > 0 ? <FlatList
        ref={list}
        key={resumeScope}
        data={visibleFeedItems}
        keyExtractor={item => item.id}
        pagingEnabled
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        onMomentumScrollBegin={() => setScrolling(true)}
        onScrollBeginDrag={() => setScrolling(true)}
        onMomentumScrollEnd={event => { setActiveIndex(visibleVideoIndex(event.nativeEvent.contentOffset.y, pageHeight, visibleFeedItems.length)); setScrolling(false); }}
        onScrollEndDrag={event => { setActiveIndex(visibleVideoIndex(event.nativeEvent.contentOffset.y, pageHeight, visibleFeedItems.length)); setScrolling(false); }}
        scrollEnabled={productMode === null}
        initialNumToRender={2}
        initialScrollIndex={Math.max(0,visibleFeedItems.findIndex(item=>item.id===resumeContentId))}
        maxToRenderPerBatch={3}
        windowSize={3}
        getItemLayout={(_, index) => ({ length: pageHeight, offset: pageHeight * index, index })}
        onEndReached={()=>{if(!feed.loadMoreError&&!feed.loadingMore)feed.loadMore();}}
        onEndReachedThreshold={0.4}
        onRefresh={refresh}
        refreshing={false}
        renderItem={({ item, index }) => <PublicStoryPage onPanelChange={onPanelChange} current={index === activeIndex} onCommentsChange={setCommentsOpen} playbackMemory={playbackMemory.items} onDismissed={feed.removeRecommendation} onBlockAuthor={blockAuthor} onHideContent={hideWork} active={index === activeIndex && !scrolling} inWindow={inVideoWindow(index, activeIndex)} content={item} height={pageHeight} onContentChange={feed.acceptAuthoritative} onOpenContent={id=>{setResume({scope:resumeScope,id:item.id});onOpenContent(id);}} onOpenAccount={onOpenAccount}
          relatedProductsMode={relatedContentId === item.id ? productMode : null}
          onChangeRelatedMode={next => { setRelatedContentId(item.id); setProductMode(next); }}
          onCloseRelatedProducts={() => setProductMode(null)}
          onOpenProduct={id => { setResume({scope:resumeScope,id:item.id}); onOpenProduct(id); }} /> }
        showsVerticalScrollIndicator={false}
        ListFooterComponent={<View style={styles.footer}>
          {feed.loadingMore ? (
            <LogoRevealLoading label={copy.loading} width={88} />
          ) : feed.loadMoreError ? (
            <FeedState title={copy.moreError} body={copy.errorBody} action={copy.retry} onAction={feed.loadMoreError.code === "CONTENT_RECOMMENDATION_REFRESH_REQUIRED" ? refresh : feed.loadMore} details={errorMeta(feed.loadMoreError)} />
          ) : feed.state.data.nextCursor ? (
            <Text style={styles.footerText}>{copy.more}</Text>
          ) : (
            <>
              <View style={styles.endDividerRow}>
                <View style={styles.endDividerLine} />
                <Text style={styles.footerText}>{feed.state.data.capped ? copy.refreshForMore : copy.end}</Text>
                <View style={styles.endDividerLine} />
              </View>
              <Pressable accessibilityRole="button" onPress={() => { list.current?.scrollToOffset?.({ offset: 0, animated: false }); refresh(); }} style={({ pressed }) => [styles.refreshPill, pressed && styles.pressed]}>
                <OutlineIcon name="repeat" size={14} color={colors.inverse} />
                <Text style={styles.refreshPillText}>{copy.refreshForMore}</Text>
              </Pressable>
            </>
          )}
        </View>}
      /> : null}
    </View>
  </View>;
}

function FeedState({ title, body, action, details, busy = false, onAction }: {
  readonly title: string; readonly body?: string; readonly action?: string; readonly details?: string | null;
  readonly busy?: boolean; readonly onAction?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return <ScrollView contentContainerStyle={styles.state}>
    <View accessibilityLiveRegion="polite" accessibilityState={{ busy }}>
      {busy ? <ActivityIndicator color={colors.inverse} /> : null}
      <Text accessibilityRole="header" style={styles.stateTitle}>{title}</Text>
      {body ? <Text style={styles.stateBody}>{body}</Text> : null}
    </View>
    {action && onAction ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={onAction} style={styles.stateAction}><Text style={styles.stateActionText}>{action}</Text></Pressable> : null}
    {details ? <><Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)} style={styles.detailsButton}><Text style={styles.footerText}>{expanded ? copy.hideDetails : copy.details}</Text></Pressable>{expanded ? <Text selectable style={styles.footerText}>{details}</Text> : null}</> : null}
  </ScrollView>;
}
function errorMeta(error: unknown): string | null {
  return isMobileApiError(error) ? `错误代码：${error.code}${error.traceId ? ` · Trace ID：${error.traceId}` : ""}` : null;
}
const styles = StyleSheet.create({
  loadingState: { flex: 1, alignItems: "center", justifyContent: "center" },
  screen: { flex: 1, position: "relative", overflow: "hidden", backgroundColor: colors.ink },
  header: { position: "absolute", left: 0, right: 0, top: 0, zIndex: 2, paddingHorizontal: spacing.sm, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headerLeft: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "flex-start" },
  headerRight: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "flex-end" },
  publish: { minHeight: touchTargets.minimum, justifyContent: "center", paddingRight: spacing.xs },
  publishFrame: { minHeight: 28, paddingLeft: 8, paddingRight: 10, paddingVertical: 4, borderRadius: radii.xs, backgroundColor: "rgba(255,255,255,0.13)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.22)", flexDirection: "row", alignItems: "center", gap: 4 },
  publishText: { ...typography.caption, fontWeight: "600", color: "rgba(255,255,255,0.93)", letterSpacing: 0.2 },
  tabs: { flexDirection: "row", alignItems: "center", gap: spacing.md, flexShrink: 0 },
  tab: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.xs },
  tabText: { ...typography.heading, color: colors.inverseMuted }, tabTextActive: { color: colors.inverse },
  underline: { position: "absolute", bottom: spacing.xxs, alignSelf: "center", width: 20, height: 2, borderRadius: 1, backgroundColor: colors.inverse },
  search: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  feed: { flex: 1 }, state: { flexGrow: 1, padding: spacing.xl, alignItems: "center", justifyContent: "center" },
  stateTitle: { ...typography.heading, color: colors.inverse, textAlign: "center", marginTop: spacing.sm },
  stateBody: { ...typography.body, color: colors.inverseMuted, textAlign: "center", marginTop: spacing.sm },
  stateAction: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.inverse, paddingHorizontal: spacing.lg, alignItems: "center", justifyContent: "center", marginTop: spacing.md },
  stateActionText: { ...typography.label, color: colors.ink },
  footer: { paddingVertical: spacing.lg, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center", gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(255,255,255,0.1)" },
  endDividerRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  endDividerLine: { width: 28, height: StyleSheet.hairlineWidth, backgroundColor: "rgba(255,255,255,0.22)" },
  footerText: { ...typography.small, color: colors.inverseMuted, textAlign: "center" },
  refreshPill: { minHeight: 38, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: "rgba(255,255,255,0.14)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.24)", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  refreshPillText: { ...typography.small, color: colors.inverse, fontWeight: "600" },
  detailsButton: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" }, pressed: { opacity: 0.68 },
});
