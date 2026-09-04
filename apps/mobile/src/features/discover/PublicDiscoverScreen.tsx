import { memo, useState } from "react";
import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { SearchGlyph } from "../../shared/ui/Primitives.tsx";
import { PublicContentInteractionBar } from "../content/PublicContentInteractionBar.tsx";
import { usePublicContentFeed, type PublicContentFeedMode } from "../content/usePublicContentFeed.ts";

type Props = {
  readonly contentFeedRevision: number;
  readonly onOpenContent: (contentId: string) => void;
  readonly onOpenProduct: (productId: string) => void;
  readonly onSearch: () => void;
};

export function PublicDiscoverScreen({ contentFeedRevision, onOpenContent, onOpenProduct, onSearch }: Props) {
  const session = useMobileSession();
  const [mode, setMode] = useState<PublicContentFeedMode>("recommend");
  const feed = usePublicContentFeed(mode, contentFeedRevision);
  const authenticationRequired = feed.state.status === "error" && (feed.state.error.kind === "authentication" || feed.state.error.status === 401);
  const authenticate = session.status === "unverified" ? session.verify : session.signIn;

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <View>
          <Text style={styles.eyebrow}>IDO / DISCOVER</Text>
          <Text accessibilityRole="header" style={styles.headerTitle}>真实内容流</Text>
        </View>
        <Pressable accessibilityLabel="搜索真实作品和商品" accessibilityRole="button" onPress={onSearch} style={({ pressed }) => [styles.search, pressed && styles.pressed]}><SearchGlyph color={colors.ink} /></Pressable>
      </View>
      <View accessibilityRole="tablist" style={styles.tabs}>
        {([[
          "recommend",
          "推荐",
        ], [
          "following",
          "关注",
        ]] as const).map(([value, label]) => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: mode === value }} onPress={() => setMode(value)} style={[styles.tab, mode === value && styles.tabActive]}><Text style={[styles.tabText, mode === value && styles.tabTextActive]}>{label}</Text></Pressable>)}
        <Text style={styles.modeBadge}>STAGING · 真实数据</Text>
      </View>

      {feed.state.status === "loading" ? <FeedState busy title="正在读取真实内容流" body="正在核对运行状态并读取已发布作品。" /> : null}
      {feed.state.status === "error" ? <FeedState title={authenticationRequired ? "关注页需要安全登录" : "真实内容流暂时无法读取"} body={feed.state.error.message} meta={errorMeta(feed.state.error)} action={authenticationRequired ? (session.status === "unverified" ? "重新验号" : "安全登录") : "重新读取"} onAction={() => void (authenticationRequired ? authenticate() : feed.retry())} /> : null}
      {feed.state.status === "empty" ? <FeedState title={mode === "following" ? "还没有关注内容" : "暂时没有公开作品"} body={mode === "following" ? "关注真实创作者后，作品会出现在这里。" : "服务正常，但 staging 当前没有可公开展示的作品。"} action={mode === "following" ? "返回推荐" : "重新检查"} onAction={() => mode === "following" ? setMode("recommend") : feed.retry()} /> : null}
      {feed.state.status === "content" ? (
        <FlatList
          contentContainerStyle={styles.list}
          data={feed.state.data.items}
          keyExtractor={(item) => item.id}
          onEndReached={feed.loadMore}
          onEndReachedThreshold={0.4}
          onRefresh={feed.retry}
          refreshing={false}
          renderItem={({ item }) => <PublicStoryCard content={item} onContentChange={feed.acceptAuthoritative} onOpenContent={onOpenContent} onOpenProduct={onOpenProduct} />}
          showsVerticalScrollIndicator={false}
          ListFooterComponent={feed.loadingMore
            ? <View accessibilityLiveRegion="polite" style={styles.pageState}><ActivityIndicator color={colors.ink} /><Text style={styles.pageText}>正在读取更多真实作品…</Text></View>
            : feed.loadMoreError
              ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.pageError}><Text style={styles.pageErrorTitle}>更多作品读取失败</Text><Text style={styles.pageText}>{feed.loadMoreError.message}</Text><Text selectable style={styles.pageMeta}>{errorMeta(feed.loadMoreError)}</Text><Pressable accessibilityHint="继续使用当前游标重新读取这一页，不会发起任何写入" accessibilityRole="button" onPress={feed.loadMore} style={({ pressed }) => [styles.pageRetry, pressed && styles.pressed]}><Text style={styles.pageRetryText}>重试本页</Text></Pressable></View>
              : <View><Text accessibilityLiveRegion="polite" style={styles.endText}>{feed.state.data.capped ? `当前最多保留前 ${feed.maxLoaded} 条真实作品；重新读取可获取最新排序。` : feed.state.data.nextCursor ? "继续向下读取更多真实作品" : "已展示当前全部真实作品"}</Text><Text selectable style={styles.presentationMeta}>最近公开列表 GET Request ID：{feed.state.data.presentationEvidence.requestId}{feed.state.data.presentationEvidence.traceId ? ` · Trace ID：${feed.state.data.presentationEvidence.traceId}` : ""}</Text></View>}
        />
      ) : null}
    </View>
  );
}

const PublicStoryCard = memo(function PublicStoryCard({ content, onContentChange, onOpenContent, onOpenProduct }: {
  readonly content: PublicContent;
  readonly onContentChange: (content: PublicContent) => void;
  readonly onOpenContent: (contentId: string) => void;
  readonly onOpenProduct: (productId: string) => void;
}) {
  return (
    <View style={styles.card}>
      <Pressable accessibilityHint="打开真实作品详情" accessibilityLabel={`查看作品${content.title}`} accessibilityRole="button" onPress={() => onOpenContent(content.id)} style={({ pressed }) => [styles.hero, pressed && styles.pressed]}>
        {content.coverUrl ? <Image accessibilityLabel={`${content.title}作品封面`} source={{ uri: content.coverUrl }} resizeMode="cover" style={styles.cover} /> : <View style={styles.coverPlaceholder}><Text style={styles.coverMark}>IDO</Text><Text style={styles.coverMeta}>作品封面待补充</Text></View>}
        <View style={styles.realBadge}><Text style={styles.realBadgeText}>真实发布 · {kindLabel(content.kind)}</Text></View>
      </Pressable>
      <View style={styles.cardContent}>
        <View style={styles.authorRow}>
          {content.author.avatarUrl ? <Image accessibilityLabel={`${content.author.name}头像`} source={{ uri: content.author.avatarUrl }} style={styles.avatar} /> : <View style={styles.avatarPlaceholder}><Text style={styles.avatarText}>ID</Text></View>}
          <View style={styles.authorCopy}><Text style={styles.author}>{content.author.name}</Text><Text style={styles.published}>{formatDate(content.publishedAt)} · 版本 {content.publicationVersion}</Text></View>
        </View>
        <Pressable accessibilityRole="button" onPress={() => onOpenContent(content.id)} style={({ pressed }) => [styles.copyAction, pressed && styles.pressed]}>
          <Text accessibilityRole="header" style={styles.title}>{content.title}</Text>
          <Text numberOfLines={3} style={styles.body}>{content.body || "创作者尚未补充作品说明。"}</Text>
        </Pressable>
        {content.relatedProductIds.length ? <View style={styles.products}><Text style={styles.productsLabel}>关联商品</Text>{content.relatedProductIds.slice(0, 3).map((productId, index) => <Pressable key={productId} accessibilityLabel={`查看关联商品${index + 1}`} accessibilityRole="button" onPress={() => onOpenProduct(productId)} style={({ pressed }) => [styles.productChip, pressed && styles.pressed]}><Text style={styles.productChipText}>商品 {index + 1}</Text></Pressable>)}</View> : null}
        <PublicContentInteractionBar compact content={content} onContentChange={onContentChange} />
      </View>
    </View>
  );
});

function FeedState({ title, body, action, meta, busy = false, onAction }: {
  readonly title: string;
  readonly body: string;
  readonly action?: string;
  readonly meta?: string | null;
  readonly busy?: boolean;
  readonly onAction?: () => void;
}) {
  return <View accessibilityLiveRegion={busy ? "polite" : "assertive"} accessibilityRole={busy ? undefined : "alert"} accessibilityState={{ busy }} style={styles.state}>{busy ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.stateMark}>IDO</Text>}<Text style={styles.stateTitle}>{title}</Text><Text style={styles.stateBody}>{body}</Text>{meta ? <Text selectable style={styles.stateMeta}>{meta}</Text> : null}{action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.stateAction, pressed && styles.pressed]}><Text style={styles.stateActionText}>{action}</Text></Pressable> : null}</View>;
}

function errorMeta(error: unknown): string | null {
  return isMobileApiError(error) ? `错误代码：${error.code}${error.traceId ? ` · Trace ID：${error.traceId}` : ""}` : null;
}

function kindLabel(kind: PublicContent["kind"]): string {
  return ({ product: "设计作品", scene: "场景作品", video: "视频作品" } as const)[kind];
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("zh-CN");
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  header: { minHeight: 72, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: colors.surface },
  eyebrow: { ...typography.utility, color: colors.success, fontWeight: "700" },
  headerTitle: { ...typography.title, color: colors.ink, marginTop: spacing.xxs },
  search: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  tabs: { minHeight: 56, paddingHorizontal: spacing.lg, flexDirection: "row", alignItems: "center", gap: spacing.xs, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  tab: { minHeight: touchTargets.minimum, borderRadius: radii.pill, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  tabActive: { backgroundColor: colors.ink },
  tabText: { ...typography.label, color: colors.muted },
  tabTextActive: { color: colors.inverse },
  modeBadge: { ...typography.utility, color: colors.success, marginLeft: "auto" },
  list: { padding: spacing.md, paddingBottom: spacing.xxl, gap: spacing.md },
  card: { borderRadius: radii.xl, backgroundColor: colors.surface, overflow: "hidden", ...shadows.card },
  hero: { height: 330, backgroundColor: colors.softFill },
  cover: { width: "100%", height: "100%" },
  coverPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center" },
  coverMark: { ...typography.display, color: colors.quiet },
  coverMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  realBadge: { position: "absolute", left: spacing.md, top: spacing.md, borderRadius: radii.pill, backgroundColor: colors.darkGlass, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  realBadgeText: { ...typography.label, color: colors.inverse },
  cardContent: { padding: spacing.md, gap: spacing.sm },
  authorRow: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.softFill },
  avatarPlaceholder: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  avatarText: { ...typography.utility, color: colors.muted },
  authorCopy: { flex: 1, minWidth: 0 },
  author: { ...typography.label, color: colors.ink },
  published: { ...typography.utility, color: colors.muted, marginTop: spacing.xxs },
  copyAction: { borderRadius: radii.sm },
  title: { ...typography.title, color: colors.ink },
  body: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  products: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.xs },
  productsLabel: { ...typography.label, color: colors.muted },
  productChip: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  productChipText: { ...typography.label, color: colors.secondaryInk },
  state: { flex: 1, padding: spacing.xl, alignItems: "center", justifyContent: "center" },
  stateMark: { ...typography.display, color: colors.ink },
  stateTitle: { ...typography.heading, color: colors.ink, textAlign: "center", marginTop: spacing.md },
  stateBody: { ...typography.body, color: colors.muted, textAlign: "center", marginTop: spacing.xs },
  stateMeta: { ...typography.utility, color: colors.muted, textAlign: "center", marginTop: spacing.xs },
  stateAction: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: spacing.lg, alignItems: "center", justifyContent: "center", marginTop: spacing.md },
  stateActionText: { ...typography.label, color: colors.inverse },
  pageState: { minHeight: 64, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  pageError: { padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.roseSoft, alignItems: "center" },
  pageErrorTitle: { ...typography.label, color: colors.ink },
  pageText: { ...typography.small, color: colors.muted, textAlign: "center" },
  pageMeta: { ...typography.utility, color: colors.muted, textAlign: "center", marginTop: spacing.xxs },
  pageRetry: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  pageRetryText: { ...typography.label, color: colors.ink },
  endText: { ...typography.small, color: colors.muted, textAlign: "center", paddingVertical: spacing.md },
  presentationMeta: { ...typography.utility, color: colors.muted, textAlign: "center", paddingBottom: spacing.md },
  pressed: { opacity: 0.68 },
});
