import { useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";

import type { DirectPurchaseSelection } from "../../shared/commerce/directPurchase.ts";
import { selectDirectPurchase } from "../../shared/commerce/directPurchase.ts";
import type { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicProduct, PublicProductVariant } from "../../shared/catalog/publicCatalogTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet";
import { AppIcon } from "../../shared/ui/AppIcon";
import { AppModal } from "../../shared/ui/AppModal";
import { ShareSheet } from "../../shared/ui/ShareSheet";
import { ProductDetailActions, ProductDetailHeaderActions } from "../commerce/ProductDetailActions";
import { PublicEntityDetailScreen } from "../content/PublicEntityDetailScreen";
import { productDetailCopy as copy } from "../../shared/messages/productDetail.zh-CN";
import { SectionHeading } from "../../shared/ui/Primitives.tsx";
import { PublicProductCartPanel, PublicProductVariantChoice } from "./PublicProductCartPanel.tsx";
import type { PublicProductDetailPageView, PublicProductReview } from "./publicProductReviewPagination.ts";
import { usePublicProductDetail } from "./usePublicProductDetail.ts";
import { usePublicProductCart } from "./usePublicProductCart.ts";
import { useProductFavorite } from "./useProductFavorite.ts";

type Props = {
  readonly productId: string;
  readonly onOpenProduct?: (productId: string) => void;
  readonly onBack: () => void;
  readonly onOpenAccount: () => void;
  readonly onBuyNow: (purchase: DirectPurchaseSelection) => void;
  readonly onCustomize: (product: PublicProduct) => void;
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

export function PublicProductDetailScreen({ productId, onBack, onOpenAccount, onBuyNow, onCustomize, onOpenProduct }: Props) {
  const detail = usePublicProductDetail(productId);
  const title = detail.state.status === "content" ? detail.state.data.detail.product.name : "商品详情";

  return (
    <View style={styles.screen}>
      {detail.state.status !== "content" ? <DetailHeader backLabel="返回市场" title={title} onBack={onBack} /> : null}
      {detail.state.status === "loading"
        ? <ProductDetailState busy title="正在读取商品详情" body="正在核对价格、规格与交付信息。" />
        : detail.state.status === "error"
          ? <ProductDetailState title="商品详情暂时无法读取" body={detail.state.error.message} action="重新加载" onAction={detail.retry} />
          : detail.state.status === "empty"
            ? <ProductDetailState title="商品暂未发布" body="这个商品目前没有可公开展示的详情。" action="重新检查" onAction={detail.retry} />
            : <ProductDetailContent
                key={productId}
                onBack={onBack}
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
                onBuyNow={onBuyNow}
                onCustomize={onCustomize}
                onOpenProduct={onOpenProduct}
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
  maxLoadedVariants,maxLoadedReviews,onLoadMoreVariants,onLoadMoreReviews,onOpenAccount,onBuyNow,onRefresh,onBack,onCustomize,onOpenProduct,
}: {
  readonly detail: PublicProductDetailPageView;
  readonly onBack: () => void;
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
  readonly onBuyNow: (purchase: DirectPurchaseSelection) => void;
  readonly onCustomize: (product: PublicProduct) => void;
  readonly onRefresh: () => void;
  readonly onOpenProduct?: (productId: string) => void;
}) {
  const [specificationsOpen, setSpecificationsOpen] = useState(false);
  const [purchaseMode, setPurchaseMode] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const [storeVisible, setStoreVisible] = useState(false);
  const [notice, setNotice] = useState("");
  const product: PublicProduct = { ...detail.product,variants:detail.variants.items };
  const productCart = usePublicProductCart(product);
  const favorite = useProductFavorite(product.id, onOpenAccount);
  const variantLocked = productCart.mutation.busy || productCart.mutation.canRetrySameKey;
  const selected = product.variants.find(item => item.id === productCart.selectedVariantId);
  const closeThenAuthenticate = async () => { setSpecificationsOpen(false); onOpenAccount(); };
  const openSpecifications = (purchase: boolean) => { setPurchaseMode(purchase); setSpecificationsOpen(true); };
  return <>
    <FlatList<PublicProductReview>
      contentContainerStyle={styles.content}
      data={detail.reviews.items}
      keyExtractor={review => review.id}
      ListHeaderComponent={<>
        <ProductDetailOverview detail={detail} requestId={requestId} traceId={traceId} />
        <Pressable accessibilityRole="button" accessibilityLabel="选择商品规格" onPress={() => openSpecifications(false)} style={styles.specificationEntry}>
          <View style={styles.summaryCopy}><Text style={styles.factLabel}>已选规格</Text><Text style={styles.specificationValue}>{selected ? Object.values(selected.attributes).join(" · ") || selected.name : product.variants.length ? "请选择尺码与颜色" : "标准规格"}</Text></View>
          <AppIcon name="chevron-right" color={colors.muted} size={18} />
        </Pressable>
        <ReviewSectionHeader detail={detail} />
      </>}
      renderItem={({item}) => <ProductReviewRow review={item} />}
      ListFooterComponent={<ReviewPagination capped={detail.reviews.capped} count={detail.reviews.items.length} failure={reviewPageFailure} loading={loadingMoreReviews} maxLoaded={maxLoadedReviews} nextCursor={detail.reviews.nextCursor} onLoadMore={onLoadMoreReviews} onRestart={onRefresh} />}
    />
    <ProductDetailHeaderActions onBack={onBack} onShare={() => setShareVisible(true)} />
    {favorite.error ? <Pressable accessibilityRole="button" accessibilityLabel="重试收藏" onPress={favorite.toggle} disabled={favorite.busy} style={styles.favoriteFeedback}><Text accessibilityLiveRegion="polite" style={styles.noticeBody}>{favorite.error}</Text></Pressable> : null}
    <ProductDetailActions saved={favorite.saved} favoriteBusy={favorite.busy} onStore={() => product.store ? setStoreVisible(true) : setNotice(copy.storeUnavailable)}
      onSupport={() => setNotice(copy.supportUnavailable)} onFavorite={favorite.toggle} onCart={() => openSpecifications(false)}
      onCustomize={() => product.customizable ? onCustomize(product) : setNotice(copy.customizeUnavailable)} onBuy={() => openSpecifications(true)} />
    <ConsumerSheet title="选择规格" visible={specificationsOpen} onClose={() => setSpecificationsOpen(false)}>
      <FlatList<PublicProductVariant> data={detail.variants.items} keyExtractor={item => item.id} contentContainerStyle={styles.specifications}
        ListHeaderComponent={<View style={styles.specificationProduct}>{product.coverUrl ? <RemoteImage uri={product.coverUrl} label={product.name} usage="thumbnail" style={styles.specificationImage} /> : null}<View style={styles.summaryCopy}><Text style={styles.productName}>{product.name}</Text><Text style={styles.price}>{formatPrice(product)}</Text></View></View>}
        renderItem={({item}) => <View style={styles.specificationRow}><PublicProductVariantChoice currency={product.currency} variant={item} disabled={variantLocked || item.stock < 1} selected={productCart.selectedVariantId === item.id} onSelect={() => productCart.selectVariant(item)} /></View>}
        ListFooterComponent={<VariantPagination capped={detail.variants.capped} count={detail.variants.items.length} failure={variantPageFailure} loading={loadingMoreVariants} maxLoaded={maxLoadedVariants} nextCursor={detail.variants.nextCursor} total={detail.variants.total} onLoadMore={onLoadMoreVariants} onRestart={onRefresh} />}
      />
      <PublicProductCartPanel purchaseMode={purchaseMode} controller={{...productCart, selectionReady: productCart.selectionReady && (!purchaseMode || Boolean(selectDirectPurchase(product, productCart.selectedVariant))), authenticate:closeThenAuthenticate}} onOpenAccount={() => {setSpecificationsOpen(false);onOpenAccount();}} onBuyNow={() => { const purchase = selectDirectPurchase(product, productCart.selectedVariant); if (purchase) { setSpecificationsOpen(false); onBuyNow(purchase); } }} onRefreshProduct={onRefresh} product={product} />
    </ConsumerSheet>
    <ShareSheet title={product.name} visible={shareVisible} onClose={() => setShareVisible(false)} />
    <ConsumerSheet title={copy.unavailableTitle} visible={Boolean(notice)} onClose={() => setNotice("")}><Text style={styles.noticeBody}>{notice}</Text></ConsumerSheet>
    <AppModal visible={storeVisible} animationType="slide" onRequestClose={() => setStoreVisible(false)}>
      {storeVisible && product.store ? <PublicEntityDetailScreen entity={{type:"store",id:product.store.id,title:product.store.name,subtitle:"",imageUrl:null,badge:""}} backLabel="返回商品" onBack={() => setStoreVisible(false)} onOpenProduct={onOpenProduct ? id => { setStoreVisible(false); onOpenProduct(id); } : undefined} /> : null}
    </AppModal>
  </>;
}

function ProductDetailOverview({ detail, requestId, traceId }: { readonly detail: PublicProductDetailPageView;readonly requestId: string;readonly traceId: string | null }) {
  const { product } = detail;
  return <>
    <View style={styles.hero}>
      {product.coverUrl
        ? <RemoteImage uri={product.coverUrl} label={`${product.name}商品图`} style={styles.heroImage} />
        : <View accessibilityLabel="商品图片待补充" style={styles.heroPlaceholder}><Text style={styles.heroPlaceholderText}>IDO</Text><Text style={styles.heroPlaceholderMeta}>商品图片待补充</Text></View>}

    </View>
    <View style={styles.summaryCard}>
      <></>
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
      <SectionHeading title="制作与服务"  />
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
  </View>;
}

function ReviewSectionHeader({ detail }: { readonly detail: PublicProductDetailPageView }) {
  return <View style={styles.reviewSectionHeader}>
    <SectionHeading title="用户评价" action={detail.reviews.total ? `${detail.reviews.total} 条` : "暂无评价"} />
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
    ? `已显示 ${maxLoaded} 种规格，刷新可查看最新结果。`
    : nextCursor ? `已显示 ${count} / ${total} 种规格` : "";
  return <View style={styles.variantPagination}>
    <Text accessibilityLiveRegion="polite" style={styles.paginationStatus}>{summary}</Text>
    {failure ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.paginationFailure}>
      <Text style={styles.paginationFailureTitle}>更多规格加载失败</Text>
      <Text style={styles.paginationFailureBody}>{failure.message}</Text>
      <Text selectable style={styles.paginationFailureMeta}>错误码：{failure.code}{failure.traceId ? ` · Trace ID：${failure.traceId}` : ""}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="重试当前规格页" accessibilityHint="重新加载更多规格，不会下单" onPress={onLoadMore} style={({ pressed }) => [styles.paginationButton,pressed && styles.pressed]}><Text style={styles.paginationButtonText}>重试当前规格页</Text></Pressable>
    </View> : nextCursor ? <Pressable
      accessibilityRole="button"
      accessibilityLabel="继续读取更多真实规格"
      accessibilityHint="加载更多商品规格"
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
    ? `已显示 ${maxLoaded} 条评价，刷新可查看最新结果。`
    : nextCursor ? `已显示 ${count} 条评价` : "";
  return <View style={styles.reviewPagination}>
    <Text accessibilityLiveRegion="polite" style={styles.paginationStatus}>{summary}</Text>
    {failure ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.paginationFailure}>
      <Text style={styles.paginationFailureTitle}>更多评价加载失败</Text>
      <Text style={styles.paginationFailureBody}>{failure.message}</Text>
      <Text selectable style={styles.paginationFailureMeta}>错误码：{failure.code}{failure.traceId ? ` · Trace ID：${failure.traceId}` : ""}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="重试当前评价页" accessibilityHint="重新加载更多评价" onPress={onLoadMore} style={({ pressed }) => [styles.paginationButton,pressed && styles.pressed]}><Text style={styles.paginationButtonText}>重试当前评价页</Text></Pressable>
    </View> : nextCursor ? <Pressable
      accessibilityRole="button"
      accessibilityLabel="继续读取更多真实评价"
      accessibilityHint="加载更多用户评价"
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
  favoriteFeedback: { minHeight: touchTargets.minimum, backgroundColor: colors.roseSoft },
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  noticeBody: { ...typography.body, color: colors.muted, padding: spacing.lg },
  specificationEntry: { minHeight: 64, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", marginTop: spacing.sm },
  specificationValue: { ...typography.heading, color: colors.ink },
  specifications: { padding: spacing.md },
  specificationProduct: { flexDirection: "row", gap: spacing.md, marginBottom: spacing.md, alignItems: "center" },
  specificationImage: { width: 84, height: 100, borderRadius: radii.sm },
  specificationRow: { marginBottom: spacing.sm },
  pressed: { opacity: 0.72 },
  stateRoot: { flex: 1, paddingHorizontal: spacing.xl, alignItems: "center", justifyContent: "center" },
  stateMark: { width: 58, height: 58, borderRadius: 29, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  stateMarkText: { ...typography.label, color: colors.inverse },
  stateTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.md, textAlign: "center" },
  stateBody: { ...typography.body, color: colors.muted, marginTop: spacing.xs, textAlign: "center" },
  retryButton: { minHeight: touchTargets.minimum, marginTop: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  retryButtonText: { ...typography.label, color: colors.inverse },
  hero: { height: 340, marginHorizontal: -spacing.md, overflow: "hidden", backgroundColor: colors.softFill },
  heroImage: { width: "100%", height: "100%" },
  heroPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center" },
  heroPlaceholderText: { ...typography.display, color: colors.quiet },
  heroPlaceholderMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  heroBadge: { position: "absolute", left: spacing.md, top: spacing.md, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.pill, backgroundColor: colors.darkGlass },
  heroBadgeText: { ...typography.label, color: colors.inverse },
  summaryCard: { marginTop: spacing.md, paddingVertical: spacing.xs },
  presentationMeta: { ...typography.utility, color: colors.muted, marginBottom: spacing.xs },
  summaryTop: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md },
  summaryCopy: { flex: 1, minWidth: 0 },
  eyebrow: { ...typography.small, color: colors.muted },
  productName: { ...typography.title, color: colors.ink, marginTop: spacing.xxs },
  price: { ...typography.heading, color: colors.ink },
  description: { ...typography.body, color: colors.muted, marginTop: spacing.sm },
  factRow: { flexDirection: "row", gap: spacing.xs, marginTop: spacing.md },
  fact: { flex: 1, paddingVertical: spacing.xs },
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
