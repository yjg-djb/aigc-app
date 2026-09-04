import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, View } from "react-native";

import type { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicProduct, PublicProductVariant } from "../../shared/catalog/publicCatalogTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { SectionHeading } from "../../shared/ui/Primitives.tsx";
import { PublicProductCartPanel, PublicProductVariantChoice } from "./PublicProductCartPanel.tsx";
import type { PublicProductDetailPageView, PublicProductReview } from "./publicProductReviewPagination.ts";
import { usePublicProductDetail } from "./usePublicProductDetail.ts";
import { usePublicProductCart } from "./usePublicProductCart.ts";

type Props = {
  readonly productId: string;
  readonly onBack: () => void;
  readonly onOpenAccount: () => void;
  readonly onOpenCart: () => void;
};

type ProductDetailRow =
  | { readonly type:"variant-heading" }
  | { readonly type:"variant";readonly variant:PublicProductVariant }
  | { readonly type:"variant-pagination" }
  | { readonly type:"cart" }
  | { readonly type:"review-heading" }
  | { readonly type:"review";readonly review:PublicProductReview }
  | { readonly type:"review-pagination" }
  | { readonly type:"boundary" };

export function PublicProductDetailScreen({ productId, onBack, onOpenAccount, onOpenCart }: Props) {
  const detail = usePublicProductDetail(productId);
  const title = detail.state.status === "content" ? detail.state.data.detail.product.name : "商品详情";

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="返回市场" title={title} subtitle="真实目录 · 安全加购" onBack={onBack} />
      {detail.state.status === "loading"
        ? <ProductDetailState busy title="正在读取商品详情" body="正在核对价格、规格与交付信息。" />
        : detail.state.status === "error"
          ? <ProductDetailState title="商品详情暂时无法读取" body={detail.state.error.message} action="重新加载" onAction={detail.retry} />
          : detail.state.status === "empty"
            ? <ProductDetailState title="商品暂未发布" body="这个商品目前没有可公开展示的详情。" action="重新检查" onAction={detail.retry} />
            : <ProductDetailContent
                detail={detail.state.data.detail}
                loadingMoreVariants={detail.loadingMoreVariants}
                loadingMoreReviews={detail.loadingMoreReviews}
                maxLoadedVariants={detail.maxLoadedVariants}
                maxLoadedReviews={detail.maxLoadedReviews}
                requestId={detail.state.data.presentationEvidence.requestId}
                reviewPageFailure={detail.reviewPageFailure}
                variantPageFailure={detail.variantPageFailure}
                traceId={detail.state.data.presentationEvidence.traceId}
                onLoadMoreReviews={detail.loadMoreReviews}
                onLoadMoreVariants={detail.loadMoreVariants}
                onOpenAccount={onOpenAccount}
                onOpenCart={onOpenCart}
                onRefresh={detail.retry}
              />}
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

function ProductDetailContent({
  detail,requestId,traceId,loadingMoreVariants,loadingMoreReviews,variantPageFailure,reviewPageFailure,
  maxLoadedVariants,maxLoadedReviews,onLoadMoreVariants,onLoadMoreReviews,onOpenAccount,onOpenCart,onRefresh,
}: {
  readonly detail: PublicProductDetailPageView;
  readonly requestId: string;
  readonly traceId: string | null;
  readonly loadingMoreVariants: boolean;
  readonly loadingMoreReviews: boolean;
  readonly variantPageFailure: MobileApiError | null;
  readonly reviewPageFailure: MobileApiError | null;
  readonly maxLoadedVariants: number;
  readonly maxLoadedReviews: number;
  readonly onLoadMoreVariants: () => void;
  readonly onLoadMoreReviews: () => void;
  readonly onOpenAccount: () => void;
  readonly onOpenCart: () => void;
  readonly onRefresh: () => void;
}) {
  const product: PublicProduct = { ...detail.product,variants:detail.variants.items };
  const productCart = usePublicProductCart(product);
  const variantLocked = productCart.mutation.busy || productCart.mutation.canRetrySameKey;
  const rows: ProductDetailRow[] = [
    { type:"variant-heading" },
    ...detail.variants.items.map((variant): ProductDetailRow => ({ type:"variant",variant })),
    { type:"variant-pagination" },
    { type:"cart" },
    { type:"review-heading" },
    ...detail.reviews.items.map((review): ProductDetailRow => ({ type:"review",review })),
    { type:"review-pagination" },
    { type:"boundary" },
  ];
  return (
    <FlatList<ProductDetailRow>
      contentContainerStyle={styles.content}
      data={rows}
      initialNumToRender={10}
      keyExtractor={(row) => row.type === "variant" ? `variant:${row.variant.id}`
        : row.type === "review" ? `review:${row.review.id}` : row.type}
      ListHeaderComponent={<ProductDetailOverview detail={detail} requestId={requestId} traceId={traceId} />}
      renderItem={({ item }) => {
        if (item.type === "variant-heading") return <VariantSectionHeader detail={detail} />;
        if (item.type === "variant") return <View style={styles.variantRow}><PublicProductVariantChoice
          currency={product.currency}
          disabled={variantLocked || item.variant.stock < 1}
          selected={productCart.selectedVariantId === item.variant.id}
          variant={item.variant}
          onSelect={() => productCart.selectVariant(item.variant)}
        /></View>;
        if (item.type === "variant-pagination") return <VariantPagination
          capped={detail.variants.capped}
          count={detail.variants.items.length}
          failure={variantPageFailure}
          loading={loadingMoreVariants}
          maxLoaded={maxLoadedVariants}
          nextCursor={detail.variants.nextCursor}
          total={detail.variants.total}
          onLoadMore={onLoadMoreVariants}
          onRestart={onRefresh}
        />;
        if (item.type === "cart") return <PublicProductCartPanel controller={productCart} onOpenAccount={onOpenAccount} onOpenCart={onOpenCart} onRefreshProduct={onRefresh} product={product} />;
        if (item.type === "review-heading") return <ReviewSectionHeader detail={detail} />;
        if (item.type === "review") return <ProductReviewRow review={item.review} />;
        if (item.type === "review-pagination") return <ReviewPagination
          capped={detail.reviews.capped}
          count={detail.reviews.items.length}
          failure={reviewPageFailure}
          loading={loadingMoreReviews}
          maxLoaded={maxLoadedReviews}
          nextCursor={detail.reviews.nextCursor}
          onLoadMore={onLoadMoreReviews}
          onRestart={onRefresh}
        />;
        return <View accessibilityLiveRegion="polite" style={styles.readOnlyCard}>
          <Text style={styles.readOnlyTitle}>真实交易边界</Text>
          <Text style={styles.readOnlyBody}>商品详情与购物车新增已接入真实服务；结算预检、订单创建和支付仍保持关闭，不会伪造交易成功。</Text>
        </View>;
      }}
      showsVerticalScrollIndicator={false}
      windowSize={7}
    />
  );
}

function ProductDetailOverview({ detail, requestId, traceId }: { readonly detail: PublicProductDetailPageView;readonly requestId: string;readonly traceId: string | null }) {
  const { product } = detail;
  return <>
    <View style={styles.hero}>
      {product.coverUrl
        ? <Image accessibilityLabel={`${product.name}商品图`} source={{ uri: product.coverUrl }} resizeMode="cover" style={styles.heroImage} />
        : <View accessibilityLabel="商品图片待补充" style={styles.heroPlaceholder}><Text style={styles.heroPlaceholderText}>IDO</Text><Text style={styles.heroPlaceholderMeta}>商品图片待补充</Text></View>}
      <View style={styles.heroBadge}><Text style={styles.heroBadgeText}>真实目录</Text></View>
    </View>
    <View style={styles.summaryCard}>
      <Text selectable style={styles.presentationMeta}>最近匿名商品/评价 GET Request ID：{requestId}{traceId ? ` · Trace ID：${traceId}` : ""}</Text>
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
      <SectionHeading title="制作与服务" action="服务端信息" />
      <Meta label="交付周期" value={`${detail.commerce.deliveryDays.minimum}–${detail.commerce.deliveryDays.maximum} 天`} />
      <Meta label="配送方式" value={shippingLabel(detail)} />
      <Meta label="售后说明" value={detail.commerce.afterSalesSummary || "以订单售后政策为准"} />
      <Meta label="价格更新时间" value={new Date(detail.commerce.priceUpdatedAt).toLocaleDateString("zh-CN")} />
    </View>
  </>;
}

function VariantSectionHeader({ detail }: { readonly detail: PublicProductDetailPageView }) {
  return <View accessibilityLabel="商品规格选择" style={styles.variantSectionHeader}>
    <SectionHeading title="选择商品规格" action={detail.variants.total ? `${detail.variants.total} 个` : "基础规格"} />
    <Text style={styles.sectionHint}>{detail.variants.total
      ? "规格按服务端稳定顺序分批读取；选择后仍会在加购回执后权威重读。"
      : "该商品没有独立规格，将按商品基础价格加入。"}</Text>
  </View>;
}

function ReviewSectionHeader({ detail }: { readonly detail: PublicProductDetailPageView }) {
  return <View style={styles.reviewSectionHeader}>
    <SectionHeading title="用户评价" action={detail.reviews.total ? `${detail.reviews.total} 条` : "暂无评价"} />
    {detail.reviews.items.length === 0 ? <Text style={styles.emptyCopy}>该商品暂时没有公开评价。</Text> : null}
  </View>;
}

function ProductReviewRow({ review }: { readonly review: PublicProductReview }) {
  return <View style={styles.review}>
    <View style={styles.reviewTop}><Text style={styles.reviewName}>{review.reviewerName}</Text><Text accessibilityLabel={`${review.rating} 星`} style={styles.reviewRating}>{"★".repeat(Math.max(0, Math.min(5, Math.round(review.rating))))}</Text></View>
    <Text style={styles.reviewBody}>{review.body || "用户未填写文字评价。"}</Text>
    <Text style={styles.reviewDate}>{new Date(review.publishedAt).toLocaleDateString("zh-CN")}</Text>
  </View>;
}

function VariantPagination({ count, total, nextCursor, capped, maxLoaded, loading, failure, onLoadMore, onRestart }: {
  readonly count: number;
  readonly total: number;
  readonly nextCursor: string | null;
  readonly capped: boolean;
  readonly maxLoaded: number;
  readonly loading: boolean;
  readonly failure: MobileApiError | null;
  readonly onLoadMore: () => void;
  readonly onRestart: () => void;
}) {
  const summary = capped
    ? `当前最多保留前 ${maxLoaded} 个真实规格；重新读取可获取最新排序。`
    : nextCursor ? `已读取 ${count} / ${total} 个真实规格，服务端仍有后续页面。` : `已读取当前全部 ${count} 个真实规格。`;
  return <View style={styles.variantPagination}>
    <Text accessibilityLiveRegion="polite" style={styles.paginationStatus}>{summary}</Text>
    {failure ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.paginationFailure}>
      <Text style={styles.paginationFailureTitle}>规格续页读取失败</Text>
      <Text style={styles.paginationFailureBody}>{failure.message}</Text>
      <Text selectable style={styles.paginationFailureMeta}>错误码：{failure.code}{failure.traceId ? ` · Trace ID：${failure.traceId}` : ""}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="重试当前规格页" accessibilityHint="只重新读取当前服务端规格游标，不会提交写入" onPress={onLoadMore} style={({ pressed }) => [styles.paginationButton,pressed && styles.pressed]}><Text style={styles.paginationButtonText}>重试当前规格页</Text></Pressable>
    </View> : nextCursor ? <Pressable
      accessibilityRole="button"
      accessibilityLabel="继续读取更多真实规格"
      accessibilityHint="从当前服务端游标继续匿名只读获取规格"
      accessibilityState={{ busy:loading,disabled:loading }}
      disabled={loading}
      onPress={onLoadMore}
      style={({ pressed }) => [styles.paginationButton,(pressed || loading) && styles.pressed]}
    >{loading ? <ActivityIndicator color={colors.inverse} /> : <Text style={styles.paginationButtonText}>读取更多规格</Text>}</Pressable> : null}
    {failure ? <Pressable accessibilityRole="button" accessibilityLabel="重新读取商品详情" accessibilityHint="丢弃已加载规格并从详情首屏重新读取" onPress={onRestart} style={({ pressed }) => [styles.restartButton,pressed && styles.pressed]}><Text style={styles.restartButtonText}>重新读取完整详情</Text></Pressable> : null}
  </View>;
}

function ReviewPagination({ count, nextCursor, capped, maxLoaded, loading, failure, onLoadMore, onRestart }: {
  readonly count: number;
  readonly nextCursor: string | null;
  readonly capped: boolean;
  readonly maxLoaded: number;
  readonly loading: boolean;
  readonly failure: MobileApiError | null;
  readonly onLoadMore: () => void;
  readonly onRestart: () => void;
}) {
  const summary = capped
    ? `当前最多保留前 ${maxLoaded} 条真实评价；重新读取可获取最新排序。`
    : nextCursor ? `已读取 ${count} 条真实评价，服务端仍有后续页面。` : `已读取当前全部 ${count} 条真实评价。`;
  return <View style={styles.reviewPagination}>
    <Text accessibilityLiveRegion="polite" style={styles.paginationStatus}>{summary}</Text>
    {failure ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.paginationFailure}>
      <Text style={styles.paginationFailureTitle}>评价续页读取失败</Text>
      <Text style={styles.paginationFailureBody}>{failure.message}</Text>
      <Text selectable style={styles.paginationFailureMeta}>错误码：{failure.code}{failure.traceId ? ` · Trace ID：${failure.traceId}` : ""}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="重试当前评价页" accessibilityHint="只重新读取当前服务端评价游标，不会提交写入" onPress={onLoadMore} style={({ pressed }) => [styles.paginationButton,pressed && styles.pressed]}><Text style={styles.paginationButtonText}>重试当前评价页</Text></Pressable>
    </View> : nextCursor ? <Pressable
      accessibilityRole="button"
      accessibilityLabel="继续读取更多真实评价"
      accessibilityHint="从当前服务端游标继续匿名只读获取评价"
      accessibilityState={{ busy:loading,disabled:loading }}
      disabled={loading}
      onPress={onLoadMore}
      style={({ pressed }) => [styles.paginationButton,(pressed || loading) && styles.pressed]}
    >{loading ? <ActivityIndicator color={colors.inverse} /> : <Text style={styles.paginationButtonText}>读取更多评价</Text>}</Pressable> : null}
    {failure ? <Pressable accessibilityRole="button" accessibilityLabel="重新读取商品详情" accessibilityHint="丢弃已加载评价并从详情首屏重新读取" onPress={onRestart} style={({ pressed }) => [styles.restartButton,pressed && styles.pressed]}><Text style={styles.restartButtonText}>重新读取完整详情</Text></Pressable> : null}
  </View>;
}

function formatAmount(amount: number, currency: string): string {
  const formatted = amount.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  return currency === "CNY" ? `¥${formatted}` : `${currency} ${formatted}`;
}

function formatPrice(product: Pick<PublicProduct,"basePrice" | "currency">): string {
  return formatAmount(product.basePrice, product.currency);
}

function shippingLabel(detail: PublicProductDetailPageView): string {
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
  presentationMeta: { ...typography.utility, color: colors.muted, marginBottom: spacing.xs },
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
  variantSectionHeader: { marginTop: spacing.md, padding: spacing.md, paddingBottom: spacing.sm, borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg, backgroundColor: colors.surface, ...shadows.card },
  sectionHint: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  variantRow: { paddingHorizontal: spacing.md, paddingBottom: spacing.xs, backgroundColor: colors.surface },
  variantPagination: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.md, borderBottomLeftRadius: radii.lg, borderBottomRightRadius: radii.lg, backgroundColor: colors.surface },
  reviewSectionHeader: { marginTop: spacing.md, padding: spacing.md, paddingBottom: spacing.sm, borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg, backgroundColor: colors.surface, ...shadows.card },
  emptyCopy: { ...typography.body, color: colors.muted, marginTop: spacing.sm },
  metaRow: { minHeight: touchTargets.minimum, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", gap: spacing.md },
  metaLabel: { ...typography.small, color: colors.muted, width: 76 },
  metaValue: { ...typography.body, color: colors.secondaryInk, flex: 1, textAlign: "right" },
  review: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, backgroundColor: colors.surface },
  reviewTop: { flexDirection: "row", justifyContent: "space-between", gap: spacing.sm },
  reviewName: { ...typography.label, color: colors.ink },
  reviewRating: { ...typography.small, color: colors.warning },
  reviewBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  reviewDate: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  reviewPagination: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.md, borderBottomLeftRadius: radii.lg, borderBottomRightRadius: radii.lg, backgroundColor: colors.surface },
  paginationStatus: { ...typography.small, color: colors.muted },
  paginationFailure: { marginTop: spacing.sm, padding: spacing.sm, borderRadius: radii.md, backgroundColor: colors.roseSoft },
  paginationFailureTitle: { ...typography.label, color: colors.rose },
  paginationFailureBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xxs },
  paginationFailureMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xs },
  paginationButton: { minHeight: touchTargets.minimum, marginTop: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  paginationButtonText: { ...typography.label, color: colors.inverse },
  restartButton: { minHeight: touchTargets.minimum, marginTop: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  restartButtonText: { ...typography.label, color: colors.secondaryInk },
  readOnlyCard: { marginTop: spacing.md, padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.infoSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.info },
  readOnlyTitle: { ...typography.heading, color: colors.info },
  readOnlyBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
});
