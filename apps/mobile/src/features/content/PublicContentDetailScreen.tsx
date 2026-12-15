import { useState } from "react";
import { Bone, RowsSkeleton, Skeleton } from "../../shared/ui/Skeleton.tsx";
import { contentPreview } from "../../shared/content/contentPreviews.ts";
import { useRecordViewing } from "../history/useRecordViewing.ts";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { isMobileApiError } from "../../platform/network/apiError.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { cleanPublicContentBody, cleanPublicContentTitle } from "../../shared/content/storyBody.ts";
import { brandGradients, colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { ShareSheet } from "../../shared/ui/ShareSheet.tsx";
import { ContentMutationFeedbackView } from "./ContentMutationFeedbackView.tsx";
import { ContentRelatedProducts } from "./ContentRelatedProducts.tsx";
import { PublicContentCommentsSheet } from "./PublicContentCommentsSheet.tsx";
import { contentAuthorSummary, PublicEntityDetailScreen } from "./PublicEntityDetailScreen.tsx";
import { usePublicContentActions } from "./usePublicContentActions.ts";
import { usePublicContentDetail } from "./usePublicContentDetail.ts";

type Props = {
  readonly contentId: string;
  readonly onBack: () => void;
  readonly onContentChange: () => void;
  readonly onOpenProduct: (productId: string) => void;
  readonly onOpenContent?: (contentId: string) => void;
};

export function PublicContentDetailScreen({ contentId, onBack, onContentChange, onOpenProduct, onOpenContent }: Props) {
  const detail = usePublicContentDetail(contentId);
  useRecordViewing("content", detail.state.status === "content" ? detail.state.data.content.id : null);
  if (detail.state.status === "content") return <ContentDetailContent key={contentId} content={detail.state.data.content} onBack={onBack} onOpenProduct={onOpenProduct} onOpenContent={onOpenContent} onContentChange={(content) => { detail.acceptAuthoritative(content); onContentChange(); }} />;
  if (detail.state.status === "loading") return <ContentDetailLoading contentId={contentId} onBack={onBack} />;
  return <View style={styles.screen}>
    <DetailHeader backLabel="返回" title="作品详情" onBack={onBack} />
    {detail.state.status === "error" ? <ContentDetailState title="作品暂时无法加载" body={detail.state.error.message} error={detail.state.error} action="重新加载" onAction={detail.retry} />
        : <ContentDetailState title="作品暂未发布" body="这个作品目前无法公开查看。" action="重新加载" onAction={detail.retry} />}
  </View>;
}

/** Loading plan (user-approved 2026-11-09): the work's own hero at once, with the cover, title and author the list
 * already showed; the rest waits as skeletons. Without a known preview the caption is a skeleton too. */
function ContentDetailLoading({ contentId, onBack }: { readonly contentId: string; readonly onBack: () => void }) {
  const preview = contentPreview(contentId);
  return <View style={styles.screen}>
    <ScrollView contentContainerStyle={styles.content} scrollEnabled={false}>
      <View style={styles.hero}>
        {preview?.coverUrl ? <RemoteImage uri={preview.coverUrl} label={`${preview.title}作品封面`} usage="display" resizeMode={preview.kind === "product" ? "contain" : "cover"} dark loader="logo" style={styles.heroImage} /> : null}
        <View pointerEvents="none" style={styles.heroShade} />
        <View style={styles.heroCaption}>
          {preview ? <><Text accessibilityRole="header" style={styles.heroTitle}>{preview.title}</Text><Text style={styles.heroMeta}>{preview.authorName}</Text></>
            : <Skeleton label="正在加载作品…" style={styles.loadingCaption}><Bone width="70%" height={22} /><Bone width="40%" height={12} /></Skeleton>}
        </View>
        <Pressable accessibilityLabel="返回" accessibilityRole="button" onPress={onBack} style={[styles.heroAction, styles.back]}><AppIcon name="back" color={colors.inverse} size={24} /></Pressable>
      </View>
      <RowsSkeleton label="正在加载作品详情" count={2} avatar={40} style={styles.loadingRows} />
    </ScrollView>
  </View>;
}

function ContentDetailState({ title, body, action, error, busy = false, onAction }: {
  readonly title: string; readonly body?: string; readonly action?: string; readonly error?: unknown;
  readonly busy?: boolean; readonly onAction?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return <View accessibilityLiveRegion="polite" accessibilityState={{ busy }} style={styles.stateRoot}>
    {busy ? <ActivityIndicator color={colors.ink} /> : null}
    <Text style={styles.stateTitle}>{title}</Text>
    {body ? <Text style={styles.stateBody}>{body}</Text> : null}
    {action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={styles.retryButton}><Text style={styles.inverseLabel}>{action}</Text></Pressable> : null}
    {isMobileApiError(error) ? <><Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded((value) => !value)} style={styles.diagnostics}><Text style={styles.meta}>{expanded ? "收起详情" : "查看连接详情"}</Text></Pressable>{expanded ? <Text selectable style={styles.meta}>{error.code}{error.traceId ? ` · ${error.traceId}` : ""}</Text> : null}</> : null}
  </View>;
}

function ContentDetailContent({ content, onBack, onContentChange, onOpenProduct, onOpenContent }: {
  readonly content: PublicContent; readonly onBack: () => void;
  readonly onOpenContent?: (contentId: string) => void;
  readonly onContentChange: (content: PublicContent) => void; readonly onOpenProduct: (productId: string) => void;
}) {
  const [commentsVisible, setCommentsVisible] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const [authorVisible, setAuthorVisible] = useState(false);
  const dimensions = useWindowDimensions();
  const actions = usePublicContentActions(content, onContentChange);
  const firstProductId = content.relatedProductIds[0];
  const disabled = actions.sessionBusy || actions.mutation.busy;
  const pendingOperation = actions.mutation.feedback.status === "failure" && actions.mutation.feedback.retryPolicy === "same-key"
    ? actions.mutation.feedback.operation : null;
  const followDisabled = disabled || (pendingOperation !== null && pendingOperation !== "content-follow");
  const likeDisabled = disabled || (pendingOperation !== null && pendingOperation !== "content-like");
  const saveDisabled = disabled || (pendingOperation !== null && pendingOperation !== "content-save");
  const run = (operation: () => Promise<unknown>) => actions.sessionStatus === "authenticated" ? void operation() : void actions.authenticate();

  const displayBody = cleanPublicContentBody(content.body);
  const displayTitle = cleanPublicContentTitle(content.title);
  const shareTitle = displayTitle || displayBody || "作品分享";
  if (authorVisible) return <PublicEntityDetailScreen entity={contentAuthorSummary(content.author)} backLabel="返回作品" onBack={() => setAuthorVisible(false)} onOpenContent={onOpenContent ? id => { setAuthorVisible(false); onOpenContent(id); } : undefined} onOpenProduct={id => { setAuthorVisible(false); onOpenProduct(id); }} />;

  return <View style={styles.screen}>
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={[styles.hero, dimensions.fontScale >= 1.5 && styles.heroLargeText]}>
        {content.coverUrl ? <RemoteImage uri={content.coverUrl} label={`${shareTitle}作品封面`} usage="display" resizeMode={content.kind === "product" ? "contain" : "cover"} dark loader="logo" style={styles.heroImage} /> : <View style={styles.heroPlaceholder}><OutlineIcon name="image" size={36} color={colors.inverseMuted} /></View>}
        <View pointerEvents="none" style={styles.heroShade} />
        <View style={styles.heroCaption}>
          <View style={styles.heroBadge}><Text style={styles.inverseLabel}>{kindLabel(content.kind)}</Text></View>
          {displayTitle ? <Text accessibilityRole="header" style={styles.heroTitle}>{displayTitle}</Text> : null}
          <Text style={styles.heroMeta}>{content.author.name} · {new Date(content.publishedAt).toLocaleDateString("zh-CN")}</Text>
        </View>
        <Pressable accessibilityLabel="返回" accessibilityRole="button" onPress={onBack} style={[styles.heroAction, styles.back]}><AppIcon name="back" color={colors.inverse} size={24} /></Pressable>
        <Pressable accessibilityLabel="分享作品" accessibilityRole="button" onPress={() => setShareVisible(true)} style={[styles.heroAction, styles.share]}><AppIcon name="share" color={colors.inverse} size={22} /></Pressable>
      </View>
      <View style={styles.creatorCard}>
        <Pressable accessibilityLabel={`${content.author.storeId ? "查看店铺" : "查看创作者"}${content.author.name}`} accessibilityRole="button" onPress={() => setAuthorVisible(true)} style={styles.creatorIdentity}>
        {content.author.avatarUrl ? <Image accessibilityLabel={`${content.author.name}头像`} source={{ uri: content.author.avatarUrl }} style={styles.avatar} /> : <View style={styles.avatarPlaceholder}><Text style={styles.inverseLabel}>{content.author.name.slice(0, 1)}</Text></View>}
        <View style={styles.creatorCopy}><Text style={styles.authorName}>{content.author.name}</Text><Text style={styles.meta}>{content.author.storeId ? "店铺" : "创作者"}</Text></View>
        </Pressable>
        <Pressable accessibilityLabel={content.viewer.followingAuthor ? "取消关注创作者" : "关注创作者"} accessibilityRole="button" accessibilityState={{ disabled: followDisabled, selected: content.viewer.followingAuthor }} disabled={followDisabled} onPress={() => run(actions.toggleFollow)} style={[styles.follow, content.viewer.followingAuthor && styles.following]}><Text style={content.viewer.followingAuthor ? styles.label : styles.inverseLabel}>{content.viewer.followingAuthor ? "已关注" : "关注"}</Text></Pressable>
      </View>
      {displayBody ? <View style={styles.storyCard}>
        <Text accessibilityRole="header" style={styles.authorName}>作品说明</Text>
        <Text style={styles.body}>{displayBody}</Text>
      </View> : null}
      <View style={styles.metrics}>
        <Pressable accessibilityLabel={`${content.viewer.liked ? "取消点赞" : "点赞"}，${content.metrics.likes}`} accessibilityRole="button" accessibilityState={{ disabled: likeDisabled, selected: content.viewer.liked }} disabled={likeDisabled} onPress={() => run(actions.toggleLike)} style={styles.metric}><AppIcon name="favorite" size={19} color={content.viewer.liked ? colors.railLike : colors.muted} /><Text style={styles.meta}>{formatCount(content.metrics.likes)}</Text></Pressable>
        <Pressable accessibilityLabel={`查看评论，${content.metrics.comments}`} accessibilityRole="button" onPress={() => setCommentsVisible(true)} style={styles.metric}><AppIcon name="comment" size={19} color={colors.muted} /><Text style={styles.meta}>{formatCount(content.metrics.comments)}</Text></Pressable>
        <Pressable accessibilityLabel={content.viewer.saved ? "取消收藏" : "收藏作品"} accessibilityRole="button" accessibilityState={{ disabled: saveDisabled, selected: content.viewer.saved }} disabled={saveDisabled} onPress={() => run(actions.toggleSave)} style={styles.metric}><AppIcon name="bookmark" size={19} filled={content.viewer.saved} color={content.viewer.saved ? colors.gold : colors.muted} /><Text style={styles.meta}>{content.viewer.saved ? "已收藏" : "收藏"}</Text></Pressable>
      </View>
      {actions.mutation.feedback.status === "failure" ? <View style={styles.feedback}><ContentMutationFeedbackView feedback={actions.mutation.feedback} onAuthenticate={() => void actions.authenticate()} onRetry={() => void actions.mutation.retry()} /></View> : null}
      <ContentRelatedProducts productIds={content.relatedProductIds} onOpenProduct={onOpenProduct} />
    </ScrollView>
    <View style={styles.actionBar}>
      <Pressable accessibilityRole="button" onPress={() => setCommentsVisible(true)} style={styles.secondaryAction}><Text style={styles.label}>说点什么…</Text></Pressable>
      {firstProductId ? <Pressable accessibilityRole="button" onPress={() => onOpenProduct(firstProductId)} style={styles.primaryAction}><Text style={styles.inverseLabel}>查看商品</Text></Pressable> : null}
      <Pressable accessibilityRole="button" onPress={() => setShareVisible(true)} style={styles.secondaryAction}><Text style={styles.label}>分享</Text></Pressable>
    </View>
    <PublicContentCommentsSheet content={content} visible={commentsVisible} onClose={() => setCommentsVisible(false)} onContentChange={onContentChange} />
    <ShareSheet target={{ kind: "content", id: content.id, title: shareTitle }} title={shareTitle} coverUrl={content.coverUrl} authorName={content.author.name} visible={shareVisible} onClose={() => setShareVisible(false)} />
  </View>;
}

function kindLabel(kind: PublicContent["kind"]): string { return ({ product: "设计作品", scene: "场景作品", video: "视频作品" } as const)[kind]; }
function formatCount(value: number): string { return value >= 10_000 ? `${(value / 10_000).toFixed(1)}万` : value >= 1_000 ? `${(value / 1_000).toFixed(1)}千` : String(value); }

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { paddingBottom: spacing.lg },
  stateRoot: { flex: 1, padding: spacing.xl, alignItems: "center", justifyContent: "center" },
  stateTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.md, textAlign: "center" },
  stateBody: { ...typography.body, color: colors.muted, marginTop: spacing.xs, textAlign: "center" },
  retryButton: { minHeight: touchTargets.minimum, marginTop: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  diagnostics: { minHeight: touchTargets.minimum, justifyContent: "center" },
  hero: { minHeight: 298, backgroundColor: colors.ink, overflow: "hidden", justifyContent: "flex-end" },
  heroLargeText: { minHeight: 360 },
  loadingCaption: { gap: spacing.xs },
  loadingRows: { paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  heroImage: { ...StyleSheet.absoluteFill, width: undefined, height: undefined },
  heroPlaceholder: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  placeholderMark: { ...typography.display, color: colors.inverseQuiet },
  heroShade: { ...StyleSheet.absoluteFill, experimental_backgroundImage: brandGradients.story },
  heroCaption: { paddingHorizontal: spacing.md, paddingTop: 150, paddingBottom: spacing.lg, gap: spacing.xs },
  heroBadge: { alignSelf: "flex-start", paddingHorizontal: spacing.md, paddingVertical: spacing.xs, backgroundColor: colors.ink, borderRadius: radii.pill },
  heroTitle: { ...typography.title, color: colors.inverse },
  heroMeta: { ...typography.small, color: colors.inverseMuted },
  heroAction: { position: "absolute", top: spacing.xs, width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.imageShadeStrong, alignItems: "center", justifyContent: "center" },
  back: { left: spacing.xs }, share: { right: spacing.xs },
  creatorCard: { minHeight: 82, margin: spacing.md, marginBottom: 0, padding: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  creatorIdentity: { flex: 1, minWidth: 0, minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  avatar: { width: 50, height: 50, borderRadius: radii.pill, backgroundColor: colors.softFill },
  avatarPlaceholder: { width: 50, height: 50, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  creatorCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  authorName: { ...typography.heading, color: colors.ink },
  follow: { minWidth: 76, minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  following: { backgroundColor: colors.softFill },
  storyCard: { minHeight: 116, marginHorizontal: spacing.md, marginTop: spacing.md, padding: spacing.md, backgroundColor: colors.surface, borderRadius: radii.lg, gap: spacing.xs },
  body: { ...typography.body, color: colors.muted }, meta: { ...typography.small, color: colors.muted },
  label: { ...typography.label, color: colors.ink }, inverseLabel: { ...typography.label, color: colors.inverse },
  metrics: { marginHorizontal: spacing.md, flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: spacing.md },
  metric: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, alignItems: "center", flexDirection: "row", justifyContent: "center", gap: spacing.xs },
  feedback: { marginHorizontal: spacing.md }, mutationStatus: { ...typography.small, textAlign: "center", color: colors.muted },
  actionBar: { padding: spacing.md, gap: spacing.sm, flexDirection: "row", flexWrap: "wrap", backgroundColor: colors.surface },
  secondaryAction: { flex: 1, minHeight: touchTargets.minimum, minWidth: 84, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center", padding: spacing.xs },
  primaryAction: { flex: 1, minHeight: touchTargets.minimum, minWidth: 84, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", padding: spacing.xs },
});
