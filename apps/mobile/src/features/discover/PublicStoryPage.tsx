import { AppModal as Modal } from "../../shared/ui/AppModal";
import { memo, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion.ts";
import { brandGradients, colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon, type AppIconName } from "../../shared/ui/AppIcon.tsx";
import { ShareSheet } from "../../shared/ui/ShareSheet.tsx";
import { PublicContentCommentsSheet } from "../content/PublicContentCommentsSheet.tsx";
import { ContentMutationFeedbackView } from "../content/ContentMutationFeedbackView.tsx";
import { ContentRelatedProducts } from "../content/ContentRelatedProducts.tsx";
import { contentAuthorSummary, PublicEntityDetailScreen } from "../content/PublicEntityDetailScreen.tsx";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy.ts";
import { usePublicContentActions } from "../content/usePublicContentActions.ts";
import { discoverMessages as copy } from "./discoverMessages.ts";

type Props = {
  readonly content: PublicContent; readonly height: number;
  readonly onContentChange: (content: PublicContent) => void;
  readonly onOpenContent: (id: string) => void; readonly onOpenProduct: (id: string) => void;
  readonly onOpenAccount: () => void;
};

export const PublicStoryPage = memo(function PublicStoryPage({ content, height, onContentChange, onOpenContent, onOpenProduct, onOpenAccount }: Props) {
  const [commentsVisible, setCommentsVisible] = useState(false);
  const [productMode, setProductMode] = useState<"half" | "full" | null>(null);
  const [authorVisible, setAuthorVisible] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const [feedbackVisible, setFeedbackVisible] = useState(false);
  const reducedMotion = useReducedMotion();
  const layout = resolveMobileLayoutPolicy(useWindowDimensions());
  const actions = usePublicContentActions(content, onContentChange);
  const disabled = actions.mutation.busy || actions.sessionBusy;
  const run = (operation: () => Promise<unknown>) => {
    if (actions.sessionStatus !== "authenticated") { onOpenAccount(); return; }
    setFeedbackVisible(true);
    void operation();
  };
  return <View style={[styles.page, { height }]} testID="public-story-page">
    {content.coverUrl ? <Image accessibilityLabel={content.title} source={{ uri: content.coverUrl }} resizeMode="cover" style={[StyleSheet.absoluteFill, styles.coverImage]} /> : <View style={styles.coverMissing}><Text style={styles.muted}>{copy.coverMissing}</Text></View>}
    <View pointerEvents="none" style={styles.shade} />
    {content.kind === "video" ? <Text style={styles.videoNotice}>{copy.videoCover}</Text> : null}
    <ScrollView contentContainerStyle={styles.rail} style={styles.railScroll} showsVerticalScrollIndicator={false}>
      <View style={styles.avatarAction}>
      <Pressable accessibilityRole="button" accessibilityLabel={`查看创作者${content.author.name}`} onPress={() => setAuthorVisible(true)} style={styles.avatarLink}>
        {content.author.avatarUrl ? <Image source={{ uri: content.author.avatarUrl }} style={styles.avatar} /> : <View style={styles.avatarPlaceholder}><Text style={styles.inverse}>{content.author.name.slice(0, 1)}</Text></View>}
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={content.viewer.followingAuthor ? copy.followed : copy.follow} accessibilityState={{ disabled, selected: content.viewer.followingAuthor }} disabled={disabled} onPress={() => run(actions.toggleFollow)} style={styles.followAction}><View style={styles.followBadge}><AppIcon name={content.viewer.followingAuthor ? "check" : "plus"} color={colors.inverse} size={14} /></View></Pressable>
      </View>
      <RailAction name="favorite" label={content.viewer.liked ? copy.unlike : copy.like} value={formatCount(content.metrics.likes)} selected={content.viewer.liked} disabled={disabled} onPress={() => run(actions.toggleLike)} />
      <RailAction name="comment" label={copy.comment} value={formatCount(content.metrics.comments)} onPress={() => setCommentsVisible(true)} />
      {/* The public contract exposes saved state, but no aggregate save count. */}
      <RailAction name="bookmark" label={content.viewer.saved ? copy.unsave : copy.save} value="—" selected={content.viewer.saved} disabled={disabled} onPress={() => run(actions.toggleSave)} />
      <RailAction name="share" label={copy.share} value={formatCount(content.metrics.shares)} onPress={() => setShareVisible(true)} />
    </ScrollView>
    <View style={styles.bottom}>
      <ScrollView style={styles.captionScroll} contentContainerStyle={styles.caption}>
        <Pressable accessibilityRole="button" accessibilityLabel={`打开${content.author.name}的主页`} onPress={() => setAuthorVisible(true)} style={styles.authorLink}><Text style={styles.author}>@{content.author.name}</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityHint={copy.detailsHint} onPress={() => onOpenContent(content.id)} style={styles.captionAction}>
          <Text style={styles.title}>{content.title}</Text>
          {content.body ? <Text numberOfLines={3} style={styles.body}>{content.body}</Text> : null}
        </Pressable>
      </ScrollView>
      {actions.mutation.busy ? <Text accessibilityLiveRegion="polite" style={styles.muted}>{copy.submitting}</Text> : null}
      {actions.mutation.feedback.status !== "idle" ? <Pressable accessibilityRole="button" onPress={() => setFeedbackVisible(true)} style={styles.feedbackButton}><Text style={styles.muted}>{copy.feedback}</Text></Pressable> : null}
      {content.relatedProductIds.length ? <Pressable accessibilityRole="button" accessibilityLabel="查看关联商品" accessibilityState={{ expanded: productMode !== null }} onPress={() => setProductMode("half")} style={styles.related}>
        <View style={styles.productMark}><AppIcon name="cart" color={colors.inverse} size={20} /></View><Text style={styles.relatedText}>{copy.related} · {content.relatedProductIds.length}</Text><AppIcon name="chevron-up" color={colors.inverse} size={18} />
      </Pressable> : null}
    </View>
    <Modal transparent visible={productMode !== null} animationType={reducedMotion ? "none" : "slide"} onRequestClose={() => setProductMode(current => current === "full" ? "half" : null)}>
      <View style={styles.modalRoot}><Pressable accessibilityRole="button" accessibilityLabel="关闭关联商品" onPress={() => setProductMode(null)} style={styles.scrim} />
        <View accessibilityViewIsModal testID={`related-products-${productMode ?? "closed"}`} style={[styles.productsSheet, { height: productMode === "full" ? layout.sheetMaxHeight : layout.isLargeText || layout.isShortScreen ? layout.compactSheetMaxHeight : "55%" }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={productMode === "full" ? "收起关联商品为半屏" : "展开关联商品为全屏"} accessibilityState={{ expanded: productMode === "full" }} onPress={() => setProductMode(current => current === "full" ? "half" : "full")} style={styles.sheetHandleTarget}><View style={styles.sheetHandle} /></Pressable>
          <View style={styles.productsHeader}><Text accessibilityRole="header" style={styles.sheetTitle}>{copy.related}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="关闭关联商品" onPress={() => setProductMode(null)} style={styles.close}><AppIcon name="close" color={colors.ink} size={18} /></Pressable>
          </View>
          <ScrollView style={styles.productsScroll} contentContainerStyle={styles.productsContent}>
            {productMode !== null ? <ContentRelatedProducts showHeading={false} productIds={content.relatedProductIds} onOpenProduct={id => { setProductMode(null); onOpenProduct(id); }} /> : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
    <Modal visible={authorVisible} animationType={reducedMotion ? "none" : "slide"} onRequestClose={() => setAuthorVisible(false)}>
      {authorVisible ? <View style={styles.authorScreen}><PublicEntityDetailScreen entity={contentAuthorSummary(content.author)} backLabel="返回首页" relatedSearch={false} onBack={() => setAuthorVisible(false)} /></View> : null}
    </Modal>
    <Modal transparent visible={feedbackVisible && actions.mutation.feedback.status !== "idle"} animationType="none" onRequestClose={() => setFeedbackVisible(false)}>
      <View style={styles.modalRoot}><Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={() => setFeedbackVisible(false)} style={styles.scrim} /><View accessibilityViewIsModal style={styles.sheet}><Pressable accessibilityRole="button" onPress={() => setFeedbackVisible(false)} style={styles.close}><Text>{copy.close}</Text></Pressable><ScrollView><ContentMutationFeedbackView feedback={actions.mutation.feedback} onAuthenticate={() => { setFeedbackVisible(false); onOpenAccount(); }} onRetry={() => void actions.mutation.retry()} /></ScrollView></View></View>
    </Modal>
    <PublicContentCommentsSheet content={content} onClose={() => setCommentsVisible(false)} onContentChange={onContentChange} visible={commentsVisible} />
    <ShareSheet title={content.title} onClose={() => setShareVisible(false)} visible={shareVisible} />
  </View>;
});

function RailAction({ name, label, value, selected = false, disabled = false, onPress }: {
  readonly name: AppIconName; readonly label: string; readonly value: string; readonly selected?: boolean; readonly disabled?: boolean; readonly onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}，${value}`} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.railAction, pressed && styles.pressed]}><AppIcon name={name} color={selected ? colors.rose : colors.inverse} filled={selected} size={26} /><Text style={styles.railText}>{value}</Text></Pressable>;
}
function formatCount(value: number): string { return value >= 10000 ? `${(value / 10000).toFixed(1)}万` : String(value); }
const styles = StyleSheet.create({
  page: { backgroundColor: colors.ink, overflow: "hidden" }, coverMissing: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  shade: { ...StyleSheet.absoluteFill, experimental_backgroundImage: brandGradients.story },
  coverImage: { width: "100%", height: "100%" },
  videoNotice: { ...typography.small, color: colors.inverse, padding: spacing.md, marginTop: 48 },
  railScroll: { position: "absolute", zIndex: 1, right: spacing.xs, top: "34%", bottom: 58, width: 58 },
  rail: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.sm },
  railAction: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", gap: spacing.xxs, paddingVertical: spacing.xxs },
  railText: { ...typography.label, color: colors.inverse, textAlign: "center" },
  avatarAction: { width: 52, height: touchTargets.minimum + 36, alignItems: "center" }, avatarLink: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" }, avatar: { width: 46, height: 46, borderRadius: 23, borderWidth: 2, borderColor: colors.inverse },
  avatarPlaceholder: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.darkGlass, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: colors.inverse },
  followAction: { position: "absolute", top: touchTargets.minimum - 12, width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "flex-start" },
  followBadge: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.rose, borderWidth: 1.5, borderColor: colors.inverse, alignItems: "center", justifyContent: "center" },
  authorLink: { minHeight: touchTargets.minimum, justifyContent: "center", alignSelf: "flex-start" }, authorScreen: { flex: 1, backgroundColor: colors.canvas },
  inverse: { ...typography.heading, color: colors.inverse }, muted: { ...typography.small, color: colors.inverseMuted },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "46%" },
  captionScroll: { flexShrink: 1, marginRight: 72 }, caption: { padding: spacing.md }, author: { ...typography.body, fontWeight: "700", color: colors.inverse },
  captionAction: { minHeight: touchTargets.minimum }, title: { ...typography.heading, color: colors.inverse, marginTop: spacing.xs }, body: { ...typography.small, color: colors.inverse, marginTop: spacing.xs },
  feedbackButton: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, justifyContent: "center" },
  related: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.md, backgroundColor: colors.darkGlass },
  productMark: { padding: spacing.xs }, relatedText: { ...typography.label, color: colors.inverse, flex: 1 },
  modalRoot: { flex: 1, justifyContent: "flex-end" }, scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  productsSheet: { backgroundColor: colors.canvas, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, width: "100%", maxWidth: 600, alignSelf: "center", overflow: "hidden" },
  sheetHandleTarget: { position: "absolute", top: 0, zIndex: 1, width: 72, height: touchTargets.minimum, alignSelf: "center", alignItems: "center", paddingTop: spacing.sm },
  sheetHandle: { width: 36, height: 4, backgroundColor: colors.subduedFill, borderRadius: 2 },
  productsHeader: { paddingTop: spacing.lg, paddingLeft: spacing.md, paddingRight: spacing.xs, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  productsScroll: { flex: 1, minHeight: 0 }, productsContent: { paddingBottom: spacing.lg },
  sheet: { maxHeight: "80%", backgroundColor: colors.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, padding: spacing.lg, paddingBottom: spacing.xl },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, sheetTitle: { ...typography.heading, color: colors.ink, flex: 1 },
  sheetBody: { ...typography.body, color: colors.muted, marginBottom: spacing.md }, close: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, justifyContent: "center", alignItems: "center" },
  productRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm }, productPlaceholder: { width: 64, height: 64, borderRadius: radii.sm, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  productLabel: { ...typography.body, color: colors.ink, flex: 1 }, pressed: { opacity: 0.65 },
});
