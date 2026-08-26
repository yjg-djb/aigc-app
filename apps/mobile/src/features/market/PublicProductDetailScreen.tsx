import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import type { PublicProduct, PublicProductDetail } from "../../shared/catalog/publicCatalogTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { SectionHeading } from "../../shared/ui/Primitives.tsx";
import { usePublicProductDetail } from "./usePublicProductDetail.ts";

type Props = {
  readonly productId: string;
  readonly onBack: () => void;
};

export function PublicProductDetailScreen({ productId, onBack }: Props) {
  const detail = usePublicProductDetail(productId);
  const title = detail.state.status === "content" ? detail.state.data.product.name : "商品详情";

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="返回市场" title={title} subtitle="预发布真实数据 · 只读验收" onBack={onBack} />
      {detail.state.status === "loading"
        ? <ProductDetailState busy title="正在读取商品详情" body="正在核对价格、规格与交付信息。" />
        : detail.state.status === "error"
          ? <ProductDetailState title="商品详情暂时无法读取" body={detail.state.error.message} action="重新加载" onAction={detail.retry} />
          : detail.state.status === "empty"
            ? <ProductDetailState title="商品暂未发布" body="这个商品目前没有可公开展示的详情。" action="重新检查" onAction={detail.retry} />
            : <ProductDetailContent detail={detail.state.data} />}
    </View>
  );
}

function ProductDetailState({ title, body, action, busy = false, onAction }: {
  readonly title: string;
  readonly body: string;
  readonly action?: string;
  readonly busy?: boolean;
  readonly onAction?: () => void;
}) {
  return (
    <View accessibilityLiveRegion="polite" accessibilityState={{ busy }} style={styles.stateRoot}>
      <View style={styles.stateMark}>{busy ? <ActivityIndicator color={colors.inverse} /> : <Text style={styles.stateMarkText}>IDO</Text>}</View>
      <Text style={styles.stateTitle}>{title}</Text>
      <Text style={styles.stateBody}>{body}</Text>
      {action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}><Text style={styles.retryButtonText}>{action}</Text></Pressable> : null}
    </View>
  );
}

function ProductDetailContent({ detail }: { readonly detail: PublicProductDetail }) {
  const { product } = detail;
  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.hero}>
        {product.coverUrl
          ? <Image accessibilityLabel={`${product.name}商品图`} source={{ uri: product.coverUrl }} resizeMode="cover" style={styles.heroImage} />
          : <View accessibilityLabel="商品图片待补充" style={styles.heroPlaceholder}><Text style={styles.heroPlaceholderText}>IDO</Text><Text style={styles.heroPlaceholderMeta}>商品图片待补充</Text></View>}
        <View style={styles.heroBadge}><Text style={styles.heroBadgeText}>真实目录</Text></View>
      </View>

      <View style={styles.summaryCard}>
        <View style={styles.summaryTop}>
          <View style={styles.summaryCopy}>
            <Text style={styles.eyebrow}>{product.category}{product.customizable ? " · 支持定制" : ""}</Text>
            <Text accessibilityRole="header" style={styles.productName}>{product.name}</Text>
          </View>
          <Text style={styles.price}>{formatPrice(product)}</Text>
        </View>
        <Text style={styles.description}>{product.description || "品牌尚未补充商品说明。"}</Text>
        <View style={styles.factRow}>
          <Fact label="预计交付" value={`${detail.commerce.deliveryDays.minimum}–${detail.commerce.deliveryDays.maximum} 天`} />
          <Fact label="配送" value={shippingLabel(detail)} />
          <Fact label="评价" value={detail.reviews.total ? `${detail.reviews.average.toFixed(1)} / 5` : "暂无"} />
        </View>
      </View>

      <View style={styles.sectionCard}>
        <SectionHeading title="商品规格" action={`${product.variants.length} 项`} />
        {product.variants.length
          ? product.variants.map((variant) => (
              <View key={variant.id} style={styles.variantRow}>
                <View style={styles.variantCopy}><Text style={styles.variantName}>{variant.name}</Text><Text numberOfLines={1} style={styles.variantMeta}>{Object.values(variant.attributes).join(" · ") || "标准规格"}</Text></View>
                <View style={styles.variantRight}><Text style={styles.variantPrice}>{formatAmount(variant.price, product.currency)}</Text><Text style={styles.variantStock}>{variant.stock > 0 ? `库存 ${variant.stock}` : "暂时缺货"}</Text></View>
              </View>
            ))
          : <Text style={styles.emptyCopy}>品牌尚未发布可选规格。</Text>}
      </View>

      <View style={styles.sectionCard}>
        <SectionHeading title="制作与服务" action="服务端信息" />
        <Meta label="交付周期" value={`${detail.commerce.deliveryDays.minimum}–${detail.commerce.deliveryDays.maximum} 天`} />
        <Meta label="配送方式" value={shippingLabel(detail)} />
        <Meta label="售后说明" value={detail.commerce.afterSalesSummary || "以订单售后政策为准"} />
        <Meta label="价格更新时间" value={new Date(detail.commerce.priceUpdatedAt).toLocaleDateString("zh-CN")} />
      </View>

      <View style={styles.sectionCard}>
        <SectionHeading title="用户评价" action={detail.reviews.total ? `${detail.reviews.total} 条` : "暂无评价"} />
        {detail.reviews.items.length
          ? detail.reviews.items.map((review) => (
              <View key={review.id} style={styles.review}>
                <View style={styles.reviewTop}><Text style={styles.reviewName}>{review.reviewerName}</Text><Text style={styles.reviewRating}>{"★".repeat(Math.max(0, Math.min(5, Math.round(review.rating))))}</Text></View>
                <Text style={styles.reviewBody}>{review.body || "用户未填写文字评价。"}</Text>
                <Text style={styles.reviewDate}>{new Date(review.publishedAt).toLocaleDateString("zh-CN")}</Text>
              </View>
            ))
          : <Text style={styles.emptyCopy}>该商品暂时没有公开评价。</Text>}
      </View>

      <View accessibilityLiveRegion="polite" style={styles.readOnlyCard}>
        <Text style={styles.readOnlyTitle}>当前为只读验收</Text>
        <Text style={styles.readOnlyBody}>真实价格与商品详情、受保护购物车读取已经接通；加入购物车、结算写入和支付仍保持关闭。</Text>
      </View>
    </ScrollView>
  );
}

function formatAmount(amount: number, currency: string): string {
  const formatted = amount.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  return currency === "CNY" ? `¥${formatted}` : `${currency} ${formatted}`;
}

function formatPrice(product: PublicProduct): string {
  return formatAmount(product.basePrice, product.currency);
}

function shippingLabel(detail: PublicProductDetail): string {
  const fee = detail.commerce.shipping.fee;
  return `${detail.commerce.shipping.method || "配送"}${fee > 0 ? ` · ¥${fee}` : " · 包邮"}`;
}

function Fact({ label, value }: { readonly label: string; readonly value: string }) {
  return <View style={styles.fact}><Text style={styles.factLabel}>{label}</Text><Text numberOfLines={2} style={styles.factValue}>{value}</Text></View>;
}

function Meta({ label, value }: { readonly label: string; readonly value: string }) {
  return <View style={styles.metaRow}><Text style={styles.metaLabel}>{label}</Text><Text style={styles.metaValue}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  pressed: { opacity: 0.72 },
  stateRoot: { flex: 1, paddingHorizontal: spacing.xl, alignItems: "center", justifyContent: "center" },
  stateMark: { width: 58, height: 58, borderRadius: 29, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  stateMarkText: { ...typography.label, color: colors.inverse },
  stateTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.md, textAlign: "center" },
  stateBody: { ...typography.body, color: colors.muted, marginTop: spacing.xs, textAlign: "center" },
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
  summaryTop: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md },
  summaryCopy: { flex: 1, minWidth: 0 },
  eyebrow: { ...typography.label, color: colors.success },
  productName: { ...typography.title, color: colors.ink, marginTop: spacing.xxs },
  price: { ...typography.heading, color: colors.ink },
  description: { ...typography.body, color: colors.muted, marginTop: spacing.sm },
  factRow: { flexDirection: "row", gap: spacing.xs, marginTop: spacing.md },
  fact: { flex: 1, minHeight: 70, padding: spacing.sm, borderRadius: radii.md, backgroundColor: colors.raisedSurface },
  factLabel: { ...typography.small, color: colors.muted },
  factValue: { ...typography.label, color: colors.ink, marginTop: spacing.xxs },
  sectionCard: { marginTop: spacing.md, padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, ...shadows.card },
  emptyCopy: { ...typography.body, color: colors.muted, marginTop: spacing.sm },
  variantRow: { minHeight: 68, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", gap: spacing.md },
  variantCopy: { flex: 1, minWidth: 0 },
  variantName: { ...typography.heading, color: colors.ink },
  variantMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  variantRight: { alignItems: "flex-end" },
  variantPrice: { ...typography.label, color: colors.ink },
  variantStock: { ...typography.small, color: colors.muted },
  metaRow: { minHeight: touchTargets.minimum, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", gap: spacing.md },
  metaLabel: { ...typography.small, color: colors.muted, width: 76 },
  metaValue: { ...typography.body, color: colors.secondaryInk, flex: 1, textAlign: "right" },
  review: { paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  reviewTop: { flexDirection: "row", justifyContent: "space-between", gap: spacing.sm },
  reviewName: { ...typography.label, color: colors.ink },
  reviewRating: { ...typography.small, color: colors.warning },
  reviewBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  reviewDate: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  readOnlyCard: { marginTop: spacing.md, padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.infoSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.info },
  readOnlyTitle: { ...typography.heading, color: colors.info },
  readOnlyBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
});
