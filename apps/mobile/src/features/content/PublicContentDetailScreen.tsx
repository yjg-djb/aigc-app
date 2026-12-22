import { useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { isMobileApiError } from "../../platform/network/apiError.ts";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion.ts";
import { contentPreview } from "../../shared/content/contentPreviews.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { cleanPublicContentBody, cleanPublicContentTitle } from "../../shared/content/storyBody.ts";
import { brandGradients, colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { AppModal as Modal } from "../../shared/ui/AppModal";
import { OutlineIcon, type OutlineIconName } from "../../shared/ui/OutlineIcon.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { ShareSheet } from "../../shared/ui/ShareSheet.tsx";
import { Bone, Skeleton } from "../../shared/ui/Skeleton.tsx";
import { RelatedProductsSheet } from "../discover/RelatedProductsSheet.tsx";
import { StoryMedia } from "../discover/StoryMedia.tsx";
import { useRecordViewing } from "../history/useRecordViewing.ts";
import { ContentMutationFeedbackView } from "./ContentMutationFeedbackView.tsx";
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
  if (detail.state.status === "content") {
    return (
      <ContentDetailPlayer
        key={contentId}
        content={detail.state.data.content}
        onBack={onBack}
        onOpenProduct={onOpenProduct}
        onOpenContent={onOpenContent}
        onContentChange={(content) => {
          detail.acceptAuthoritative(content);
          onContentChange();
        }}
      />
    );
  }
  if (detail.state.status === "loading") return <ContentDetailLoading contentId={contentId} onBack={onBack} />;
  return (
    <View style={styles.screen} testID="public-content-error">
      <View style={styles.backWrap}><BackOrb onBack={onBack} /></View>
      {detail.state.status === "error"
        ? <ContentDetailState title="作品暂时无法加载" body={detail.state.error.message} error={detail.state.error} action="重新加载" onAction={detail.retry} />
        : <ContentDetailState title="作品暂未发布" body="这个作品目前无法公开查看。" action="重新加载" onAction={detail.retry} />}
    </View>
  );
}

function BackOrb({ onBack }: { readonly onBack: () => void }) {
  return (
    <Pressable
      accessibilityLabel="返回"
      accessibilityRole="button"
      hitSlop={touchTargets.compactIconHitSlop}
      onPress={onBack}
      style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
    >
      <AppIcon name="back" color={colors.inverse} size={22} />
    </Pressable>
  );
}

/** Loading plan (user-approved 2026-11-09): show the work's own cover, title and author at once on the dark stage. */
function ContentDetailLoading({ contentId, onBack }: { readonly contentId: string; readonly onBack: () => void }) {
  const preview = contentPreview(contentId);
  const cleanPreviewTitle = preview ? cleanPublicContentTitle(preview.title) : "";
  return (
    <View style={styles.screen} testID="public-content-loading">
      {preview?.coverUrl ? (
        <RemoteImage
          uri={preview.coverUrl}
          label={`${cleanPreviewTitle || preview.title}作品封面`}
          usage="display"
          resizeMode={preview.kind === "product" ? "contain" : "cover"}
          dark
          loader="logo"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View pointerEvents="none" style={styles.shade} />
      <View style={styles.backWrap}><BackOrb onBack={onBack} /></View>
      <View style={styles.loadingBottom}>
        {preview ? (
          <>
            {preview.authorName ? (
              <Text style={styles.author}><Text>@</Text><Text>{preview.authorName}</Text></Text>
            ) : null}
            {cleanPreviewTitle ? (
              <Text accessibilityRole="header" numberOfLines={2} style={styles.body}>{cleanPreviewTitle}</Text>
            ) : null}
            <Skeleton label="正在加载作品详情" style={styles.loadingBars}>
              <Bone width="52%" height={12} style={styles.darkBone} />
            </Skeleton>
          </>
        ) : (
          <Skeleton label="正在加载作品…" style={styles.loadingCaption}>
            <Bone width="40%" height={16} style={styles.darkBone} />
            <Bone width="70%" height={14} style={styles.darkBone} />
          </Skeleton>
        )}
      </View>
    </View>
  );
}

function ContentDetailState({ title, body, action, error, busy = false, onAction }: {
  readonly title: string; readonly body?: string; readonly action?: string; readonly error?: unknown;
  readonly busy?: boolean; readonly onAction?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View accessibilityLiveRegion="polite" accessibilityState={{ busy }} style={styles.stateRoot}>
      {busy ? <ActivityIndicator color={colors.inverse} /> : null}
      <Text style={styles.stateTitle}>{title}</Text>
      {body ? <Text style={styles.stateBody}>{body}</Text> : null}
      {action && onAction ? (
        <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}>
          <Text style={styles.retryButtonText}>{action}</Text>
        </Pressable>
      ) : null}
      {isMobileApiError(error) ? (
        <>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded((value) => !value)} style={styles.diagnostics}>
            <Text style={styles.diagnosticsText}>{expanded ? "收起详情" : "查看连接详情"}</Text>
          </Pressable>
          {expanded ? <Text selectable style={styles.diagnosticsText}>{error.code}{error.traceId ? ` · ${error.traceId}` : ""}</Text> : null}
        </>
      ) : null}
    </View>
  );
}

function ContentDetailPlayer({ content, onBack, onContentChange, onOpenProduct, onOpenContent }: {
  readonly content: PublicContent;
  readonly onBack: () => void;
  readonly onOpenContent?: (contentId: string) => void;
  readonly onContentChange: (content: PublicContent) => void;
  readonly onOpenProduct: (productId: string) => void;
}) {
  const reducedMotion = useReducedMotion();
  const [commentsVisible, setCommentsVisible] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const [authorVisible, setAuthorVisible] = useState(false);
  const [relatedMode, setRelatedMode] = useState<"half" | "full" | null>(null);
  const [barHeight, setBarHeight] = useState<number>(touchTargets.minimum);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const actions = usePublicContentActions(content, onContentChange);

  const hasRelated = content.relatedProductIds.length > 0;
  if (relatedMode && !hasRelated) setRelatedMode(null);
  const relatedOpen = relatedMode !== null;

  const disabled = actions.sessionBusy || actions.mutation.busy;
  const pendingOperation = actions.mutation.feedback.status === "failure" && actions.mutation.feedback.retryPolicy === "same-key"
    ? actions.mutation.feedback.operation : null;
  const followDisabled = disabled || (pendingOperation !== null && pendingOperation !== "content-follow");
  const likeDisabled = disabled || (pendingOperation !== null && pendingOperation !== "content-like");
  const saveDisabled = disabled || (pendingOperation !== null && pendingOperation !== "content-save");
  const run = (operation: () => Promise<unknown>) => (actions.sessionStatus === "authenticated" ? void operation() : void actions.authenticate());

  const displayBody = cleanPublicContentBody(content.body);
  const displayTitle = cleanPublicContentTitle(content.title);
  const showCombinedTitle = Boolean(displayTitle && displayBody && !displayBody.startsWith(displayTitle));
  const hasCaption = Boolean(showCombinedTitle || displayBody || displayTitle);
  const shareTitle = displayTitle || displayBody || "作品分享";

  return (
    <View style={styles.screen} testID="public-content-player">
      <View style={StyleSheet.absoluteFill}>
        <StoryMedia
          key={`${content.id}:${content.publicationVersion}:${content.videoUrl}`}
          content={content}
          inWindow
          active={!authorVisible}
          obscured={commentsVisible || shareVisible || relatedOpen}
          bufferBottomOffset={hasRelated ? barHeight : 0}
        />
      </View>

      <View pointerEvents="none" style={styles.shade} />

      <View
        style={styles.backWrap}
        accessibilityElementsHidden={relatedOpen}
        importantForAccessibility={relatedOpen ? "no-hide-descendants" : "auto"}
      >
        <BackOrb onBack={onBack} />
      </View>

      <ScrollView
        testID="content-detail-action-rail"
        accessibilityElementsHidden={relatedOpen}
        importantForAccessibility={relatedOpen ? "no-hide-descendants" : "auto"}
        contentContainerStyle={styles.rail}
        style={[styles.railScroll, { bottom: hasRelated ? barHeight + spacing.xs : spacing.md }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.avatarAction}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${content.author.storeId ? "查看店铺" : "查看创作者"}${content.author.name}`}
            onPress={() => setAuthorVisible(true)}
            style={({ pressed }) => [styles.avatarLink, pressed && styles.pressed]}
          >
            {content.author.avatarUrl ? (
              <Image accessibilityLabel={`${content.author.name}头像`} source={{ uri: content.author.avatarUrl }} style={styles.avatar} />
            ) : (
              <View style={styles.avatarPlaceholder}>
                <Text style={styles.avatarInitial}>{content.author.name.slice(0, 1)}</Text>
              </View>
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={content.viewer.followingAuthor ? "取消关注创作者" : "关注创作者"}
            accessibilityState={{ disabled: followDisabled, selected: content.viewer.followingAuthor }}
            disabled={followDisabled}
            onPress={() => run(actions.toggleFollow)}
            style={({ pressed }) => [styles.followAction, followDisabled && styles.disabled, pressed && styles.pressed]}
          >
            <View style={[styles.followBadge, content.viewer.followingAuthor && styles.followingBadge]}>
              <AppIcon name={content.viewer.followingAuthor ? "check" : "plus"} color={colors.inverse} size={14} />
            </View>
          </Pressable>
        </View>
        <RailAction
          icon="railHeart"
          activeColor={colors.railLike}
          label={content.viewer.liked ? "取消点赞" : "点赞"}
          count={content.metrics.likes}
          word="点赞"
          selected={content.viewer.liked}
          disabled={likeDisabled}
          onPress={() => run(actions.toggleLike)}
        />
        <RailAction
          icon="railComment"
          label="查看评论"
          count={content.metrics.comments}
          word="评论"
          onPress={() => setCommentsVisible(true)}
        />
        <RailAction
          icon="railStar"
          activeColor={colors.gold}
          label={content.viewer.saved ? "取消收藏" : "收藏作品"}
          count={content.metrics.saves}
          word={content.viewer.saved ? "已收藏" : "收藏"}
          selected={content.viewer.saved}
          disabled={saveDisabled}
          onPress={() => run(actions.toggleSave)}
        />
        <RailAction
          icon="railShare"
          label="分享作品"
          count={content.metrics.shares}
          word="分享"
          onPress={() => setShareVisible(true)}
        />
      </ScrollView>

      <View
        style={styles.bottom}
        pointerEvents="box-none"
        accessibilityElementsHidden={relatedOpen}
        importantForAccessibility={relatedOpen ? "no-hide-descendants" : "auto"}
      >
        {actions.mutation.feedback.status === "failure" ? (
          <View style={styles.feedback}>
            <ContentMutationFeedbackView
              feedback={actions.mutation.feedback}
              onAuthenticate={() => void actions.authenticate()}
              onRetry={() => void actions.mutation.retry()}
            />
          </View>
        ) : null}
        <ScrollView style={styles.captionScroll} contentContainerStyle={[styles.caption, !hasRelated && styles.captionNoStrip]} showsVerticalScrollIndicator={false}>
          <View style={styles.authorRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`打开${content.author.name}的主页`}
              hitSlop={{ top: 10, bottom: 4, left: 4, right: 12 }}
              onPress={() => setAuthorVisible(true)}
              style={({ pressed }) => [styles.authorLink, pressed && styles.pressed]}
            >
              <Text style={styles.author}>@{content.author.name}</Text>
            </Pressable>
            {content.aiGenerated === true ? (
              <View style={styles.aiBadge}><Text style={styles.aiBadgeText}>AI 生成</Text></View>
            ) : null}
          </View>
          {hasCaption ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={captionExpanded ? "收起作品说明" : "展开作品说明"}
              accessibilityState={{ expanded: captionExpanded }}
              hitSlop={{ top: 6, bottom: 10, left: 4, right: 12 }}
              onPress={() => setCaptionExpanded((value) => !value)}
              style={styles.captionAction}
            >
              {showCombinedTitle ? (
                <Text numberOfLines={captionExpanded ? undefined : 3} style={styles.body}>
                  <Text style={styles.inlineTitle}>{displayTitle}</Text>
                  <Text style={styles.inlineSeparator}> ｜ </Text>
                  {displayBody}
                </Text>
              ) : displayBody ? (
                <Text numberOfLines={captionExpanded ? undefined : 3} style={styles.body}>{displayBody}</Text>
              ) : (
                <Text numberOfLines={captionExpanded ? undefined : 3} style={styles.body}>
                  <Text style={styles.inlineTitle}>{displayTitle}</Text>
                </Text>
              )}
            </Pressable>
          ) : null}
        </ScrollView>
        {hasRelated ? <View style={{ height: barHeight }} /> : null}
      </View>

      {hasRelated ? (
        <RelatedProductsSheet
          active={!authorVisible}
          mode={relatedMode}
          productIds={content.relatedProductIds}
          onBarHeight={setBarHeight}
          onChangeMode={setRelatedMode}
          onClose={() => setRelatedMode(null)}
          onOpenProduct={onOpenProduct}
        />
      ) : null}

      <Modal visible={authorVisible} animationType={reducedMotion ? "none" : "slide"} onRequestClose={() => setAuthorVisible(false)}>
        {authorVisible ? (
          <View style={styles.authorScreen}>
            <PublicEntityDetailScreen
              entity={contentAuthorSummary(content.author)}
              backLabel="返回作品"
              onBack={() => setAuthorVisible(false)}
              onOpenContent={onOpenContent ? (id) => { setAuthorVisible(false); onOpenContent(id); } : undefined}
              onOpenProduct={(id) => { setAuthorVisible(false); onOpenProduct(id); }}
            />
          </View>
        ) : null}
      </Modal>

      <PublicContentCommentsSheet content={content} visible={commentsVisible} onClose={() => setCommentsVisible(false)} onContentChange={onContentChange} />
      <ShareSheet target={{ kind: "content", id: content.id, title: shareTitle }} title={shareTitle} coverUrl={content.coverUrl} authorName={content.author.name} visible={shareVisible} onClose={() => setShareVisible(false)} />
    </View>
  );
}

function RailAction({ icon, activeColor = colors.railLike, label, count, word, selected = false, disabled = false, onPress }: {
  readonly icon: OutlineIconName;
  readonly activeColor?: string;
  readonly label: string;
  readonly count: number | null;
  readonly word: string;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count === null ? label : `${label}，${count}`}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.railAction, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <View style={styles.railIconShadow}>
        <OutlineIcon name={icon} color={selected ? activeColor : colors.inverse} size={35} />
      </View>
      <Text style={styles.railText}>{count ? formatCount(count) : word}</Text>
    </Pressable>
  );
}

function formatCount(value: number): string {
  return value >= 10_000 ? `${(value / 10_000).toFixed(1)}万` : String(value);
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink, overflow: "hidden" },
  shade: { ...StyleSheet.absoluteFill, experimental_backgroundImage: brandGradients.story },
  backWrap: { position: "absolute", top: spacing.xs, left: spacing.sm, zIndex: 2 },
  backButton: {
    width: touchTargets.minimum,
    height: touchTargets.minimum,
    borderRadius: radii.pill,
    backgroundColor: "rgba(17, 17, 17, 0.48)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255, 255, 255, 0.18)",
    alignItems: "center",
    justifyContent: "center",
  },
  railScroll: { position: "absolute", zIndex: 1, right: spacing.xs, top: "32%", width: 64 },
  rail: { flexGrow: 1, justifyContent: "flex-end", alignItems: "center", gap: 10, paddingVertical: spacing.xs },
  railAction: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", gap: 3 },
  railIconShadow: { shadowColor: "#000000", shadowOpacity: 0.42, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  railText: { ...typography.label, fontSize: 12, color: colors.inverse, textAlign: "center", textShadowColor: "rgba(0,0,0,0.58)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
  avatarAction: { width: 56, height: touchTargets.minimum + 26, alignItems: "center" },
  avatarLink: { width: 50, height: 50, alignItems: "center", justifyContent: "center", shadowColor: "#000000", shadowOpacity: 0.3, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  avatar: { width: 48, height: 48, borderRadius: 24, borderWidth: 2, borderColor: colors.inverse },
  avatarPlaceholder: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.darkGlass, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: colors.inverse },
  avatarInitial: { ...typography.heading, color: colors.inverse },
  followAction: { position: "absolute", top: touchTargets.minimum - 10, width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "flex-start" },
  followBadge: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.railLike, borderWidth: 1.5, borderColor: colors.inverse, alignItems: "center", justifyContent: "center" },
  followingBadge: { backgroundColor: "rgba(38, 38, 42, 0.88)" },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "48%" },
  captionScroll: { flexShrink: 1, marginRight: 78 },
  caption: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: 10, gap: 4 },
  captionNoStrip: { paddingBottom: spacing.md },
  authorRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexWrap: "wrap" },
  authorLink: { paddingVertical: 2, justifyContent: "center", alignSelf: "flex-start" },
  author: { fontSize: 17, lineHeight: 22, fontWeight: "700", color: colors.inverse, textShadowColor: "rgba(0,0,0,0.45)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 },
  aiBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radii.pill, backgroundColor: "rgba(17, 24, 39, 0.56)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255, 255, 255, 0.28)" },
  aiBadgeText: { fontSize: 11, lineHeight: 15, fontWeight: "600", color: "rgba(255, 255, 255, 0.92)" },
  captionAction: { paddingTop: 1 },
  inlineTitle: { fontSize: 14.5, lineHeight: 20, fontWeight: "700", color: colors.inverse },
  inlineSeparator: { fontSize: 14.5, lineHeight: 20, color: "rgba(255,255,255,0.68)" },
  body: { fontSize: 14.5, lineHeight: 20, color: "rgba(255,255,255,0.92)", textShadowColor: "rgba(0,0,0,0.42)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 },
  feedback: { marginHorizontal: spacing.md, marginBottom: spacing.xs },
  authorScreen: { flex: 1, backgroundColor: colors.canvas },
  loadingBottom: { position: "absolute", left: spacing.md, right: 78, bottom: spacing.lg, gap: spacing.xs },
  loadingCaption: { gap: spacing.xs },
  loadingBars: { marginTop: spacing.xxs },
  darkBone: { backgroundColor: "rgba(255, 255, 255, 0.18)" },
  stateRoot: { flex: 1, padding: spacing.xl, alignItems: "center", justifyContent: "center" },
  stateTitle: { ...typography.heading, color: colors.inverse, marginTop: spacing.md, textAlign: "center" },
  stateBody: { ...typography.body, color: colors.inverseMuted, marginTop: spacing.xs, textAlign: "center" },
  retryButton: { minHeight: touchTargets.minimum, marginTop: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.inverse, alignItems: "center", justifyContent: "center" },
  retryButtonText: { ...typography.label, color: colors.ink },
  diagnostics: { minHeight: touchTargets.minimum, justifyContent: "center" },
  diagnosticsText: { ...typography.small, color: colors.inverseMuted, textAlign: "center" },
  pressed: { opacity: 0.65 },
  disabled: { opacity: 0.45 },
});
