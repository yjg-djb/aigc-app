import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { isMobileApiError } from "../../platform/network/apiError.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { SectionHeading } from "../../shared/ui/Primitives.tsx";
import { usePublicContentDetail } from "./usePublicContentDetail.ts";
import { PublicContentInteractionBar } from "./PublicContentInteractionBar.tsx";

type Props = {
  readonly contentId: string;
  readonly onBack: () => void;
  readonly onContentChange: () => void;
  readonly onOpenProduct: (productId: string) => void;
};

export function PublicContentDetailScreen({ contentId, onBack, onContentChange, onOpenProduct }: Props) {
  const detail = usePublicContentDetail(contentId);
  const title = detail.state.status === "content" ? detail.state.data.content.title : "作品详情";

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="返回" title={title} subtitle="预发布真实数据 · 登录后可互动" onBack={onBack} />
      {detail.state.status === "loading"
        ? <ContentDetailState busy title="正在读取作品详情" body="正在读取作者、作品内容与关联商品。" />
        : detail.state.status === "error"
          ? <ContentDetailState title="作品详情暂时无法读取" body={detail.state.error.message} meta={errorMeta(detail.state.error)} action="重新加载" onAction={detail.retry} />
          : detail.state.status === "empty"
            ? <ContentDetailState title="作品暂未发布" body="这个作品目前没有可公开展示的详情。" action="重新检查" onAction={detail.retry} />
            : <ContentDetailContent content={detail.state.data.content} presentationRequestId={detail.state.data.presentationEvidence?.requestId ?? null} presentationTraceId={detail.state.data.presentationEvidence?.traceId ?? null} onContentChange={(content) => { detail.acceptAuthoritative(content); onContentChange(); }} onOpenProduct={onOpenProduct} />}
    </View>
  );
}

function ContentDetailState({ title, body, action, meta, busy = false, onAction }: {
  readonly title: string;
  readonly body: string;
  readonly action?: string;
  readonly meta?: string | null;
  readonly busy?: boolean;
  readonly onAction?: () => void;
}) {
  return (
    <View accessibilityLiveRegion="polite" accessibilityState={{ busy }} style={styles.stateRoot}>
      <View style={styles.stateMark}>{busy ? <ActivityIndicator color={colors.inverse} /> : <Text style={styles.stateMarkText}>IDO</Text>}</View>
      <Text style={styles.stateTitle}>{title}</Text>
      <Text style={styles.stateBody}>{body}</Text>
      {meta ? <Text selectable style={styles.stateMeta}>{meta}</Text> : null}
      {action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}><Text style={styles.retryButtonText}>{action}</Text></Pressable> : null}
    </View>
  );
}

function errorMeta(error: unknown): string | null {
  return isMobileApiError(error) ? `错误代码：${error.code}${error.traceId ? ` · Trace ID：${error.traceId}` : ""}` : null;
}

function ContentDetailContent({ content, presentationRequestId, presentationTraceId, onContentChange, onOpenProduct }: {
  readonly content: PublicContent;
  readonly presentationRequestId: string | null;
  readonly presentationTraceId: string | null;
  readonly onContentChange: (content: PublicContent) => void;
  readonly onOpenProduct: (productId: string) => void;
}) {
  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.hero}>
        {content.coverUrl
          ? <Image accessibilityLabel={`${content.title}作品封面`} source={{ uri: content.coverUrl }} resizeMode="cover" style={styles.heroImage} />
          : <View accessibilityLabel="作品封面待补充" style={styles.heroPlaceholder}><Text style={styles.heroPlaceholderText}>IDO</Text><Text style={styles.heroPlaceholderMeta}>{kindLabel(content.kind)}封面待补充</Text></View>}
        <View style={styles.heroBadge}><Text style={styles.heroBadgeText}>{kindLabel(content.kind)} · 真实发布</Text></View>
      </View>

      <View style={styles.summaryCard}>
        <Text style={styles.eyebrow}>{content.author.name} · {formatDate(content.publishedAt)}</Text>
        {presentationRequestId ? <Text selectable style={styles.presentationMeta}>公开展示 GET Request ID：{presentationRequestId}{presentationTraceId ? ` · Trace ID：${presentationTraceId}` : ""}</Text> : <Text accessibilityLiveRegion="polite" style={styles.presentationMeta}>当前详情已由登录后的写后权威 GET 更新；关联号见互动回执。</Text>}
        <Text accessibilityRole="header" style={styles.title}>{content.title}</Text>
        <Text style={styles.body}>{content.body || "创作者尚未补充作品说明。"}</Text>
        <View style={styles.metrics}>
          <Metric label="喜欢" value={formatCount(content.metrics.likes)} />
          <Metric label="评论" value={formatCount(content.metrics.comments)} />
          <Metric label="分享" value={formatCount(content.metrics.shares)} />
        </View>
        <View style={styles.interactions}><PublicContentInteractionBar compact content={content} onContentChange={onContentChange} /></View>
      </View>

      <View style={styles.sectionCard}>
        <SectionHeading title="创作者" action="公开信息" />
        <View style={styles.authorRow}>
          {content.author.avatarUrl
            ? <Image accessibilityLabel={`${content.author.name}头像`} source={{ uri: content.author.avatarUrl }} style={styles.avatar} />
            : <View accessibilityLabel="创作者头像待补充" style={styles.avatarPlaceholder}><Text style={styles.avatarPlaceholderText}>ID</Text></View>}
          <View style={styles.authorCopy}><Text style={styles.authorName}>{content.author.name}</Text><Text style={styles.authorMeta}>真实关注状态会在写入后重新读取服务端</Text></View>
        </View>
      </View>

      <View style={styles.sectionCard}>
        <SectionHeading title="关联商品" action={`${content.relatedProductIds.length} 项`} />
        {content.relatedProductIds.length
          ? content.relatedProductIds.map((productId, index) => (
              <Pressable key={productId} accessibilityRole="button" accessibilityLabel={`查看关联商品${index + 1}`} onPress={() => onOpenProduct(productId)} style={({ pressed }) => [styles.productRow, pressed && styles.pressed]}>
                <View style={styles.productIndex}><Text style={styles.productIndexText}>{String(index + 1).padStart(2, "0")}</Text></View>
                <View style={styles.productCopy}><Text style={styles.productTitle}>关联商品 {index + 1}</Text><Text numberOfLines={1} style={styles.productMeta}>{productId}</Text></View>
                <Text style={styles.productAction}>查看详情</Text>
              </Pressable>
            ))
          : <Text style={styles.emptyCopy}>该作品暂时没有关联公开商品。</Text>}
      </View>

      <View accessibilityLiveRegion="polite" style={styles.readOnlyCard}>
        <Text style={styles.readOnlyTitle}>真实互动边界</Text>
        <Text style={styles.readOnlyBody}>作品、作者与互动来自 staging；点赞、收藏、关注和评论需要安全登录，写入后会重读权威状态。分享仍不会伪造成功。</Text>
      </View>
    </ScrollView>
  );
}

function kindLabel(kind: PublicContent["kind"]): string {
  return ({ product: "设计作品", scene: "场景作品", video: "视频作品" } as const)[kind];
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("zh-CN");
}

function formatCount(value: number): string {
  if (value >= 10_000) return `${(value / 10_000).toFixed(value >= 100_000 ? 0 : 1)}万`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}千`;
  return String(value);
}

function Metric({ label, value }: { readonly label: string; readonly value: string }) {
  return <View style={styles.metric}><Text style={styles.metricValue}>{value}</Text><Text style={styles.metricLabel}>{label}</Text></View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  pressed: { opacity: 0.7 },
  stateRoot: { flex: 1, paddingHorizontal: spacing.xl, alignItems: "center", justifyContent: "center" },
  stateMark: { width: 58, height: 58, borderRadius: 29, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  stateMarkText: { ...typography.label, color: colors.inverse },
  stateTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.md, textAlign: "center" },
  stateBody: { ...typography.body, color: colors.muted, marginTop: spacing.xs, textAlign: "center" },
  stateMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xs, textAlign: "center" },
  retryButton: { minHeight: touchTargets.minimum, marginTop: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  retryButtonText: { ...typography.label, color: colors.inverse },
  hero: { height: 300, borderRadius: radii.xl, overflow: "hidden", backgroundColor: colors.softFill, ...shadows.card },
  heroImage: { width: "100%", height: "100%" },
  heroPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center" },
  heroPlaceholderText: { ...typography.display, color: colors.quiet },
  heroPlaceholderMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  heroBadge: { position: "absolute", left: spacing.md, top: spacing.md, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.pill, backgroundColor: colors.darkGlass },
  heroBadgeText: { ...typography.label, color: colors.inverse },
  summaryCard: { marginTop: spacing.md, padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, ...shadows.card },
  eyebrow: { ...typography.label, color: colors.success },
  presentationMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xxs },
  title: { ...typography.title, color: colors.ink, marginTop: spacing.xxs },
  body: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.sm },
  metrics: { flexDirection: "row", gap: spacing.xs, marginTop: spacing.md },
  interactions: { marginTop: spacing.md },
  metric: { flex: 1, minHeight: 64, padding: spacing.sm, borderRadius: radii.md, backgroundColor: colors.raisedSurface, alignItems: "center", justifyContent: "center" },
  metricValue: { ...typography.heading, color: colors.ink },
  metricLabel: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  sectionCard: { marginTop: spacing.md, padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, ...shadows.card },
  authorRow: { minHeight: 64, marginTop: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  avatar: { width: 52, height: 52, borderRadius: radii.md, backgroundColor: colors.softFill },
  avatarPlaceholder: { width: 52, height: 52, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  avatarPlaceholderText: { ...typography.label, color: colors.muted },
  authorCopy: { flex: 1, minWidth: 0 },
  authorName: { ...typography.heading, color: colors.ink },
  authorMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  productRow: { minHeight: 68, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  productIndex: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  productIndexText: { ...typography.label, color: colors.muted },
  productCopy: { flex: 1, minWidth: 0 },
  productTitle: { ...typography.label, color: colors.ink },
  productMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xxs },
  productAction: { ...typography.label, color: colors.ink },
  emptyCopy: { ...typography.body, color: colors.muted, marginTop: spacing.sm },
  readOnlyCard: { marginTop: spacing.md, padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.infoSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.info },
  readOnlyTitle: { ...typography.heading, color: colors.info },
  readOnlyBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
});
