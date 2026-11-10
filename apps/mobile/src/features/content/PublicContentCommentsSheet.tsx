import { AppModal as Modal } from "../../shared/ui/AppModal";
import { RowsSkeleton } from "../../shared/ui/Skeleton.tsx";
import { SheetKeyboardSurface } from "../../shared/ui/AppModal";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { searchPages } from "../../shared/messages/searchPages.ts";
import { ActivityIndicator, Animated, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";

import { isMobileApiError } from "../../platform/network/apiError.ts";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { commentsMediaLayout } from "./commentsMediaLayout.ts";
import { useKeyboardLift } from "../../shared/layout/useKeyboardHeight.ts";
import { colors, motion, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { FigmaIcon } from "../../shared/ui/FigmaIcon.tsx";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { ContentMutationFeedbackView } from "./ContentMutationFeedbackView.tsx";
import { usePublicContentComments } from "./usePublicContentComments.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";

export function PublicContentCommentsSheet({ content, visible, onClose, onContentChange, progress: sharedProgress, mediaBehind = false, onClosed }: {
  readonly content: PublicContent;
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly onContentChange: (content: PublicContent) => void;
  /** Shared with the caller so its own media can move in step with the panel (feed: the real video shrinks). */
  readonly progress?: Animated.Value;
  /** The caller's media is visible behind the panel and moves itself (feed): no copied cover, a see-through top. */
  readonly mediaBehind?: boolean;
  /** After the closing motion has ended and the panel is gone. */
  readonly onClosed?: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const window = useWindowDimensions();
  const { layout, roomy, sheetHeight, coverTop } = commentsMediaLayout(window);
  // Opening slides the panel up while the full-screen video frame moves up and shrinks into the space above it;
  // closing plays it back. The Modal stays mounted until the closing motion ends.
  const [ownProgress] = useState(() => new Animated.Value(0));
  const progress = sharedProgress ?? ownProgress;
  const closed = useRef(onClosed);
  useLayoutEffect(() => { closed.current = onClosed; }, [onClosed]);
  const [shown, setShown] = useState(visible);
  if (visible && !shown) setShown(true);
  useEffect(() => {
    if (!shown) return;
    let current = true;
    const animation = Animated.timing(progress, { toValue: visible ? 1 : 0, duration: reducedMotion ? 0 : motion.shareSheet, easing: easeOutCubic, useNativeDriver: true });
    animation.start(({ finished }) => { if (current && finished && !visible) { setShown(false); closed.current?.(); } });
    return () => { current = false; animation.stop(); };
  }, [progress, reducedMotion, shown, visible]);
  // Feed (user, 2026-11-09): the panel showed the cover image, not the paused video frame, and on closing the copy
  // grew larger than the feed's own picture and jumped. There the real media shrinks behind a see-through top.
  const behind = mediaBehind && roomy;
  const coverScale = useMemo(() => progress.interpolate({ inputRange: [0, 1], outputRange: [1, Math.max(0.2, (coverTop - 2 * spacing.sm) / window.height)] }), [progress, coverTop, window.height]);
  const coverShift = useMemo(() => progress.interpolate({ inputRange: [0, 1], outputRange: [0, (coverTop - window.height) / 2] }), [progress, coverTop, window.height]);
  const sheetShift = useMemo(() => progress.interpolate({ inputRange: [0, 1], outputRange: [sheetHeight, 0] }), [progress, sheetHeight]);
  // Match the creation composer's keyboard gap: screen bottom padding + composer padding.
  // Keep the comment field's own size and the keyboard-hidden sheet layout unchanged.
  const composerKeyboardGap = spacing.xxs + spacing.xs;
  const { lift: keyboardLift, inset: keyboardInset, rootRef: keyboardRootRef, onRootLayout: onKeyboardRootLayout } = useKeyboardLift(spacing.md - composerKeyboardGap);
  const comments = usePublicContentComments(content.id, visible, onContentChange);
  const draftScope=`${content.id}:${comments.sessionStatus}:${comments.sessionBinding??"anonymous"}`;
  // Closing invalidates reads/writes immediately, but the native exit animation still displays this sheet.
  // Retain only its presentation until exit finishes; a new work/account or reopening uses fresh state.
  const [presentation, setPresentation] = useState<{ scope: string; state: typeof comments.state } | null>(null);
  if (visible && (presentation?.scope !== draftScope || presentation.state !== comments.state)) {
    setPresentation({ scope: draftScope, state: comments.state });
  } else if (presentation && (!shown || presentation.scope !== draftScope)) {
    setPresentation(null);
  }
  const commentState = !visible && presentation?.scope === draftScope ? presentation.state : comments.state;
  const [draftState,setDraftState]=useState({scope:draftScope,value:""});
  const draft=draftState.scope===draftScope?draftState.value:"";
  if(draftState.scope!==draftScope)setDraftState({scope:draftScope,value:""});
  const setDraft=(value:string)=>setDraftState({scope:draftScope,value});
  const pendingDraft=useRef<{scope:string;value:string}|null>(null);
  useLayoutEffect(()=>{
    pendingDraft.current=null;
    return()=>{pendingDraft.current=null;};
  },[draftScope]);
  const authenticated = comments.sessionStatus === "authenticated";
  const busy = comments.mutation.busy || comments.sessionBusy || comments.loadingMore;
  const retryPendingComment=comments.mutation.feedback.status==="failure"
    &&comments.mutation.feedback.operation==="content-comment-create"&&comments.mutation.feedback.retryPolicy==="same-key";
  const finishDraft=(intent:{scope:string;value:string}|null,outcome:string)=>{
    if(outcome!=="success"||!intent||pendingDraft.current!==intent)return;
    setDraftState(current=>current.scope===intent.scope&&current.value===intent.value?{scope:intent.scope,value:""}:current);
    pendingDraft.current=null;
  };
  const retryMutation=async()=>{
    const intent=retryPendingComment?pendingDraft.current:null;
    finishDraft(intent,await comments.mutation.retry());
  };

  const submit = async () => {
    const body = draft.normalize("NFKC").replace(/\s+/gu, " ").trim();
    if (!body || busy) return;
    if(retryPendingComment){await retryMutation();return;}
    const intent={scope:draftScope,value:draft};pendingDraft.current=intent;
    const outcome = await comments.createComment(body);
    finishDraft(intent,outcome);
  };

  return (
    <Modal animationType="none" onRequestClose={onClose} transparent visible={shown}>
      <View ref={keyboardRootRef} collapsable={false} pointerEvents={visible ? "auto" : "none"} accessibilityElementsHidden={!visible} importantForAccessibility={visible ? "auto" : "no-hide-descendants"} onLayout={onKeyboardRootLayout} style={[styles.modalRoot, behind && styles.modalRootBehind]}>
        <Pressable accessibilityLabel="关闭评论面板" accessibilityRole="button" onPress={onClose} style={[styles.scrim, behind && styles.scrimBehind]} />
        {roomy && !behind ? <Animated.View pointerEvents="none" style={[styles.coverLayer, { transform: [{ translateY: coverShift }, { scale: coverScale }] }]}>
          {/* Same fit as the feed and detail pictures: a product is shown whole, so the copy is never larger than them. */}
          {content.coverUrl ? <RemoteImage uri={content.coverUrl} label={`${content.title} · ${searchPages.staticCover}`} usage="thumbnail" resizeMode={content.kind === "product" ? "contain" : "cover"} style={styles.coverFrame} /> : <View style={styles.coverPlaceholder}><Text style={styles.coverTitle}>{content.title}</Text></View>}
        </Animated.View> : null}
        {/* The sheet stays where it is and only the composer rides on the keyboard's top edge, as in common comment UIs
            (user, 2026-11-04). KeyboardAvoidingView is off on both platforms: on iOS it mis-measured inside this animated
            layer; on Android it shrank the sheet a second time after the window resize and the sheet vanished (build 23). */}
        <Animated.View pointerEvents="box-none" style={[styles.sheetLayer, { transform: [{ translateY: sheetShift }] }]}>
        <SheetKeyboardSurface enabled={false} accessibilityViewIsModal
          style={[styles.sheet, { height: roomy ? "62%" : "90%", maxHeight: layout.sheetMaxHeight }]}>
          <View style={styles.safeContent}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>评论 {content.metrics.comments}</Text>
            <Pressable accessibilityLabel="关闭" accessibilityRole="button" hitSlop={touchTargets.compactIconHitSlop} onPress={onClose} style={({ pressed }) => [styles.close, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={17} /></Pressable>
          </View>

          {comments.mutation.feedback.status === "failure" ? <ContentMutationFeedbackView feedback={comments.mutation.feedback} onAuthenticate={() => { onClose(); void comments.authenticate(); }} onRetry={() => void retryMutation()} /> : null}

          <ScrollView contentContainerStyle={[styles.list, keyboardInset > 0 && { paddingBottom: spacing.md + keyboardInset }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={styles.scroll}>
            {commentState.status === "loading" ? <RowsSkeleton label="正在加载评论…" count={3} /> : null}
            {commentState.status === "error" ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.state}><Text style={styles.stateTitle}>评论暂时无法读取</Text><Text style={styles.stateText}>{commentState.error.message}</Text>{isMobileApiError(commentState.error) ? <ProblemReference code={commentState.error.code} traceId={commentState.error.traceId} style={styles.stateMeta} /> : null}<Pressable accessibilityRole="button" onPress={comments.retryRead} style={styles.stateAction}><Text style={styles.stateActionText}>重新读取</Text></Pressable></View> : null}
            {commentState.status === "empty" ? <View accessibilityLiveRegion="polite" style={styles.state}><Text style={styles.stateTitle}>还没有评论</Text></View> : null}
            {commentState.status === "content" ? commentState.data.items.map((comment) => (
              <View key={comment.id} style={styles.comment}>
                {comment.author.avatarUrl ? <Image accessibilityLabel={`${comment.author.name}头像`} source={{ uri: comment.author.avatarUrl }} style={styles.avatar} /> : <View style={styles.avatarPlaceholder}><Text style={styles.avatarText}>ID</Text></View>}
                <View style={styles.commentCopy}>
                  <View style={styles.commentHeader}><Text style={styles.commentName}>{comment.author.name}</Text></View>
                  <Text style={[styles.commentBody, comment.presentationState !== "active" && styles.commentBodyMuted]}>{comment.body}</Text>
                  <Text style={styles.commentMeta}>{formatDate(comment.createdAt)}</Text>
                  {comment.presentationState === "reviewing" ? <Text style={styles.reviewing}>仅你可见 · 正在审核</Text> : null}
                  {comment.viewerCanDelete ? <Pressable accessibilityLabel="删除我的这条评论" accessibilityRole="button" disabled={busy} onPress={() => void comments.deleteComment(comment.id)} style={({ pressed }) => [styles.deleteAction, pressed && styles.pressed]}><Text style={styles.deleteText}>{comments.mutation.busy && comments.mutation.feedback.status === "submitting" && comments.mutation.feedback.targetId === comment.id ? "正在删除…" : "删除"}</Text></Pressable> : null}
                </View>
              </View>
            )) : null}
            {commentState.status === "content" && comments.loadMoreError ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.pageState}><Text style={styles.stateTitle}>更多评论暂时无法读取</Text><Text style={styles.stateText}>{comments.loadMoreError.message}</Text>{isMobileApiError(comments.loadMoreError) ? <ProblemReference code={comments.loadMoreError.code} traceId={comments.loadMoreError.traceId} style={styles.stateMeta} /> : null}<Pressable accessibilityRole="button" disabled={busy} onPress={comments.loadMore} style={[styles.stateAction, busy && styles.actionDisabled]}><Text style={styles.stateActionText}>重试加载更多</Text></Pressable></View> : null}
            {commentState.status === "content" && commentState.data.nextCursor && !commentState.data.capped && !comments.loadMoreError ? <Pressable accessibilityHint="加载更多评论" accessibilityRole="button" accessibilityState={{ busy: comments.loadingMore, disabled: busy }} disabled={busy} onPress={comments.loadMore} style={[styles.loadMore, busy && styles.actionDisabled]}>{comments.loadingMore ? <><ActivityIndicator color={colors.ink} /><Text style={styles.loadMoreText}>正在读取更多评论…</Text></> : <Text style={styles.loadMoreText}>加载更多评论</Text>}</Pressable> : null}
            {commentState.status === "content" && commentState.data.capped ? <Text accessibilityLiveRegion="polite" style={styles.capNotice}>已显示 {comments.maxLoaded} 条评论，重新进入查看最新内容。</Text> : null}
          </ScrollView>

          {/* Rises with the keyboard on the native driver (no layout pass, so it keeps pace with the keyboard). The list
              keeps its frame; its content gains the same bottom padding so the last comments scroll clear of the composer,
              and the backdrop below the composer keeps the list from showing between it and the keyboard. */}
          <Animated.View style={[styles.composer, { transform: [{ translateY: keyboardLift }] }]}>
            <View pointerEvents="none" style={styles.composerBackdrop} />
            <TextInput accessibilityLabel="评论内容" editable={authenticated && !busy && !retryPendingComment} maxLength={1_000} multiline onChangeText={setDraft} placeholder={authenticated ? "说点什么…" : "登录后评论"} placeholderTextColor={colors.quiet} style={styles.input} value={draft} />
            {authenticated
              ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: !draft.trim() || busy }} disabled={!draft.trim() || busy} onPress={() => void submit()} accessibilityLabel={comments.mutation.busy ? "提交中" : retryPendingComment ? "重试发送评论" : "提交评论"} style={[styles.sendTarget, (!draft.trim() || busy) && styles.sendDisabled]}><View style={styles.sendSurface}>{comments.mutation.busy ? <ActivityIndicator color={colors.inverse} /> : <FigmaIcon name="send-glyph" size={20} color={colors.inverse} />}</View></Pressable>
              : <Pressable accessibilityRole="button" disabled={comments.sessionBusy} onPress={() => { onClose(); void comments.authenticate(); }} style={[styles.send, comments.sessionBusy && styles.sendDisabled]}><Text style={styles.sendText}>登录</Text></Pressable>}
          </Animated.View>
        </View>
        </SheetKeyboardSurface>
        </Animated.View>
      </View>
    </Modal>
  );
}

function easeOutCubic(value: number): number { return 1 - (1 - value) ** 3; }

function formatDate(value: string): string {
  return new Date(value).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}


const styles = StyleSheet.create({
  modalRoot: { flex: 1, justifyContent: "flex-end", backgroundColor: colors.ink },
  modalRootBehind: { backgroundColor: "transparent" },
  scrimBehind: { backgroundColor: "transparent" },
  coverLayer: { ...StyleSheet.absoluteFill, overflow: "hidden", borderRadius: radii.sm },
  coverFrame: { width: "100%", height: "100%" },
  coverPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.md },
  sheetLayer: { ...StyleSheet.absoluteFill, justifyContent: "flex-end" },
  coverTitle: { ...typography.label, color: colors.inverse },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: { borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, backgroundColor: colors.surface, paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  safeContent: { flex: 1 },
  handle: { width: 42, height: 4, borderRadius: 2, backgroundColor: colors.line, alignSelf: "center", marginTop: spacing.sm },
  header: { minHeight: 62, gap: spacing.sm, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { ...typography.title, flex: 1, color: colors.ink },
  close: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  scroll: { flex: 1, marginTop: spacing.sm },
  list: { paddingBottom: spacing.md },
  state: { minHeight: 180, alignItems: "center", justifyContent: "center", padding: spacing.lg },
  stateTitle: { ...typography.heading, color: colors.ink, textAlign: "center" },
  stateText: { ...typography.body, color: colors.muted, textAlign: "center", marginTop: spacing.xs },
  stateMeta: { ...typography.utility, color: colors.muted, textAlign: "center", marginTop: spacing.xs },
  stateAction: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: spacing.lg, alignItems: "center", justifyContent: "center", marginTop: spacing.md },
  stateActionText: { ...typography.label, color: colors.inverse },
  pageState: { minHeight: 132, alignItems: "center", justifyContent: "center", padding: spacing.md },
  loadMore: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", marginTop: spacing.md, paddingHorizontal: spacing.md, flexDirection: "row", gap: spacing.xs },
  loadMoreText: { ...typography.label, color: colors.ink, textAlign: "center" },
  capNotice: { ...typography.utility, color: colors.muted, textAlign: "center", marginTop: spacing.md, paddingHorizontal: spacing.sm },
  actionDisabled: { opacity: 0.42 },
  comment: { flexDirection: "row", gap: spacing.sm, paddingVertical: spacing.sm },
  avatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.softFill },
  avatarPlaceholder: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  avatarText: { ...typography.utility, color: colors.muted },
  commentCopy: { flex: 1, minWidth: 0 },
  commentHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  commentName: { ...typography.label, color: colors.ink },
  commentMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  commentBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xxs },
  commentBodyMuted: { color: colors.muted },
  reviewing: { ...typography.utility, color: colors.info, marginTop: spacing.xxs },
  deleteAction: { minHeight: touchTargets.minimum, alignSelf: "flex-start", justifyContent: "center", marginTop: spacing.xxs },
  deleteText: { ...typography.label, color: colors.rose },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: spacing.xs, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface },
  composerBackdrop: { position: "absolute", top: "100%", left: -spacing.md, right: -spacing.md, height: 1200, backgroundColor: colors.surface },
  input: { flex: 1, minHeight: touchTargets.minimum, maxHeight: 110, borderRadius: radii.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, ...typography.body, color: colors.ink },
  send: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.sm },
  sendTarget: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  sendSurface: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  sendDisabled: { opacity: 0.42 },
  sendText: { ...typography.label, color: colors.inverse },
  pressed: { opacity: 0.68 },
});
