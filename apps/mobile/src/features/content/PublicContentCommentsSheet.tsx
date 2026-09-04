import { useState } from "react";
import { ActivityIndicator, Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";

import { isMobileApiError } from "../../platform/network/apiError.ts";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { ContentMutationFeedbackView } from "./ContentMutationFeedbackView.tsx";
import { usePublicContentComments } from "./usePublicContentComments.ts";

export function PublicContentCommentsSheet({ content, visible, onClose, onContentChange }: {
  readonly content: PublicContent;
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly onContentChange: (content: PublicContent) => void;
}) {
  const reducedMotion = useReducedMotion();
  const layout = resolveMobileLayoutPolicy(useWindowDimensions());
  const comments = usePublicContentComments(content.id, visible, onContentChange);
  const [draft, setDraft] = useState("");
  const authenticated = comments.sessionStatus === "authenticated";
  const busy = comments.mutation.busy || comments.sessionBusy || comments.loadingMore;

  const submit = async () => {
    const body = draft.normalize("NFKC").replace(/\s+/gu, " ").trim();
    if (!body || busy) return;
    const outcome = await comments.createComment(body);
    if (outcome === "success") setDraft("");
  };

  return (
    <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.modalRoot}>
        <Pressable accessibilityLabel="关闭真实评论面板" accessibilityRole="button" onPress={onClose} style={styles.scrim} />
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} accessibilityViewIsModal style={[styles.sheet, { maxHeight: layout.sheetMaxHeight }]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View><Text accessibilityRole="header" style={styles.title}>真实评论</Text><Text style={styles.subtitle}>{content.metrics.comments} 条 · staging 权威数据</Text></View>
            <Pressable accessibilityLabel="关闭" accessibilityRole="button" hitSlop={touchTargets.compactIconHitSlop} onPress={onClose} style={({ pressed }) => [styles.close, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={17} /></Pressable>
          </View>

          <ContentMutationFeedbackView feedback={comments.mutation.feedback} onAuthenticate={() => void comments.authenticate()} onRetry={() => void comments.mutation.retry()} />

          <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={styles.scroll}>
            {comments.state.status === "loading" ? <View accessibilityLiveRegion="polite" accessibilityState={{ busy: true }} style={styles.state}><ActivityIndicator color={colors.ink} /><Text style={styles.stateText}>正在读取真实评论…</Text></View> : null}
            {comments.state.status === "error" ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.state}><Text style={styles.stateTitle}>评论暂时无法读取</Text><Text style={styles.stateText}>{comments.state.error.message}</Text>{errorMeta(comments.state.error) ? <Text selectable style={styles.stateMeta}>{errorMeta(comments.state.error)}</Text> : null}<Pressable accessibilityRole="button" onPress={comments.retryRead} style={styles.stateAction}><Text style={styles.stateActionText}>重新读取</Text></Pressable></View> : null}
            {comments.state.status === "empty" ? <View accessibilityLiveRegion="polite" style={styles.state}><Text style={styles.stateTitle}>还没有评论</Text><Text style={styles.stateText}>登录后可以提交第一条真实评论；失败不会伪造成功。</Text></View> : null}
            {comments.state.status === "content" ? comments.state.data.items.map((comment) => (
              <View key={comment.id} style={styles.comment}>
                {comment.author.avatarUrl ? <Image accessibilityLabel={`${comment.author.name}头像`} source={{ uri: comment.author.avatarUrl }} style={styles.avatar} /> : <View style={styles.avatarPlaceholder}><Text style={styles.avatarText}>ID</Text></View>}
                <View style={styles.commentCopy}>
                  <View style={styles.commentHeader}><Text style={styles.commentName}>{comment.author.name}</Text><Text style={styles.commentMeta}>{formatDate(comment.createdAt)}</Text></View>
                  <Text style={[styles.commentBody, comment.presentationState !== "active" && styles.commentBodyMuted]}>{comment.body}</Text>
                  {comment.presentationState === "reviewing" ? <Text style={styles.reviewing}>仅你可见 · 正在审核</Text> : null}
                  {comment.viewerCanDelete ? <Pressable accessibilityLabel="删除我的这条评论" accessibilityRole="button" disabled={busy} onPress={() => void comments.deleteComment(comment.id)} style={({ pressed }) => [styles.deleteAction, pressed && styles.pressed]}><Text style={styles.deleteText}>{comments.mutation.busy && comments.mutation.feedback.status === "submitting" && comments.mutation.feedback.targetId === comment.id ? "正在删除…" : "删除"}</Text></Pressable> : null}
                </View>
              </View>
            )) : null}
            {comments.state.status === "content" && comments.loadMoreError ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.pageState}><Text style={styles.stateTitle}>更多评论暂时无法读取</Text><Text style={styles.stateText}>{comments.loadMoreError.message}</Text>{errorMeta(comments.loadMoreError) ? <Text selectable style={styles.stateMeta}>{errorMeta(comments.loadMoreError)}</Text> : null}<Pressable accessibilityRole="button" disabled={busy} onPress={comments.loadMore} style={[styles.stateAction, busy && styles.actionDisabled]}><Text style={styles.stateActionText}>重试当前续页</Text></Pressable></View> : null}
            {comments.state.status === "content" && comments.state.data.nextCursor && !comments.state.data.capped && !comments.loadMoreError ? <Pressable accessibilityHint="继续读取下一页真实评论，不会发起写入" accessibilityRole="button" accessibilityState={{ busy: comments.loadingMore, disabled: busy }} disabled={busy} onPress={comments.loadMore} style={[styles.loadMore, busy && styles.actionDisabled]}>{comments.loadingMore ? <><ActivityIndicator color={colors.ink} /><Text style={styles.loadMoreText}>正在读取更多评论…</Text></> : <Text style={styles.loadMoreText}>加载更多真实评论</Text>}</Pressable> : null}
            {comments.state.status === "content" && comments.state.data.capped ? <Text accessibilityLiveRegion="polite" style={styles.capNotice}>本设备已保留前 {comments.maxLoaded} 条真实评论；关闭后重新进入可从最新页读取。</Text> : null}
            {comments.state.status === "content" && comments.state.data.presentationEvidence ? <Text selectable style={styles.presentationMeta}>最近公开评论 GET Request ID：{comments.state.data.presentationEvidence.requestId}{comments.state.data.presentationEvidence.traceId ? ` · Trace ID：${comments.state.data.presentationEvidence.traceId}` : ""}</Text> : null}
          </ScrollView>

          <View style={styles.composer}>
            <TextInput accessibilityLabel="真实评论内容" editable={authenticated && !busy} maxLength={1_000} multiline onChangeText={setDraft} placeholder={authenticated ? "写下真实评论…" : "安全登录后评论"} placeholderTextColor={colors.quiet} style={styles.input} value={draft} />
            {authenticated
              ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: !draft.trim() || busy }} disabled={!draft.trim() || busy} onPress={() => void submit()} style={[styles.send, (!draft.trim() || busy) && styles.sendDisabled]}><Text style={styles.sendText}>{comments.mutation.busy ? "提交中" : "提交"}</Text></Pressable>
              : <Pressable accessibilityRole="button" disabled={comments.sessionBusy} onPress={() => void comments.authenticate()} style={[styles.send, comments.sessionBusy && styles.sendDisabled]}><Text style={styles.sendText}>{comments.sessionStatus === "unverified" ? "重新验号" : "安全登录"}</Text></Pressable>}
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function errorMeta(error: unknown): string | null {
  return isMobileApiError(error) ? `错误代码：${error.code}${error.traceId ? ` · Trace ID：${error.traceId}` : ""}` : null;
}

const styles = StyleSheet.create({
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: { minHeight: "58%", borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, backgroundColor: colors.surface, paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  handle: { width: 42, height: 4, borderRadius: 2, backgroundColor: colors.line, alignSelf: "center", marginTop: spacing.sm },
  header: { minHeight: 62, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { ...typography.heading, color: colors.ink },
  subtitle: { ...typography.utility, color: colors.muted, marginTop: spacing.xxs },
  close: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  scroll: { flexShrink: 1, marginTop: spacing.sm },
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
  presentationMeta: { ...typography.utility, color: colors.muted, textAlign: "center", marginTop: spacing.sm, paddingHorizontal: spacing.sm },
  actionDisabled: { opacity: 0.42 },
  comment: { flexDirection: "row", gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.softFill },
  avatarPlaceholder: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  avatarText: { ...typography.utility, color: colors.muted },
  commentCopy: { flex: 1, minWidth: 0 },
  commentHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  commentName: { ...typography.label, color: colors.ink },
  commentMeta: { ...typography.utility, color: colors.muted },
  commentBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xxs },
  commentBodyMuted: { color: colors.muted },
  reviewing: { ...typography.utility, color: colors.info, marginTop: spacing.xxs },
  deleteAction: { minHeight: touchTargets.minimum, alignSelf: "flex-start", justifyContent: "center", marginTop: spacing.xxs },
  deleteText: { ...typography.label, color: colors.rose },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: spacing.xs, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  input: { flex: 1, minHeight: touchTargets.minimum, maxHeight: 110, borderRadius: radii.md, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, ...typography.body, color: colors.ink },
  send: { minWidth: 78, minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.sm },
  sendDisabled: { opacity: 0.42 },
  sendText: { ...typography.label, color: colors.inverse },
  pressed: { opacity: 0.68 },
});
