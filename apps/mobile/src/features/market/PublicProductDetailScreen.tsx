import { useState, type ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";

import type { DirectPurchaseSelection } from "../../shared/commerce/directPurchase.ts";
import { selectDirectPurchase } from "../../shared/commerce/directPurchase.ts";
import type { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicProduct } from "../../shared/catalog/publicCatalogTypes.ts";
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
import { PublicProductCartPanel } from "./PublicProductCartPanel.tsx";
import type { PublicProductDetailPageView, PublicProductReview } from "./publicProductReviewPagination.ts";
import { usePublicProductDetail } from "./usePublicProductDetail.ts";
import { usePublicProductCart } from "./usePublicProductCart.ts";
import { useProductFavorite } from "./useProductFavorite.ts";
import { productDetailPresentation } from "./productDetailPresentation";
import { ProductVariantRail } from "./ProductVariantRail";
import { ProductVariantPicker } from "./ProductVariantPicker";
import { useProductVariantPresentation } from "./useProductVariantPresentation";
import { productVariantCopy } from "../../shared/messages/productVariants.zh-CN";

type Props = {
  readonly productId: string;
  readonly onOpenProduct?: (productId: string) => void;
  readonly onBack: () => void;
  readonly onOpenAccount: () => void;
  readonly onBuyNow: (purchase: DirectPurchaseSelection) => void;
  readonly onCustomize: (product: PublicProduct) => void;
};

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
                reviewPageFailure={detail.reviewPageFailure}
                variantPageFailure={detail.variantPageFailure}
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
  detail,loadingMoreVariants,loadingMoreReviews,variantPageFailure,reviewPageFailure,
  maxLoadedVariants,maxLoadedReviews,onLoadMoreVariants,onLoadMoreReviews,onOpenAccount,onBuyNow,onRefresh,onBack,onCustomize,onOpenProduct,
}: {
  readonly detail: PublicProductDetailPageView;
  readonly onBack: () => void;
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
  const selected = productCart.selectedVariant;
  const variants = useProductVariantPresentation(product.variants, selected, productCart.selectVariant, variantLocked);
  const remainingAttributes = variants.model.axes.filter(axis => variants.choices[axis.key] === undefined).map(axis => axis.label).join("、");
  const specificationSummary = selected ? Object.values(selected.attributes).join(" · ") || selected.name
    : product.variants.length ? [variants.label, productVariantCopy.chooseRemaining(remainingAttributes || productVariantCopy.style)].filter(Boolean).join(" · ") : copy.standardVariant;
  const closeThenAuthenticate = async () => { setSpecificationsOpen(false); onOpenAccount(); };
  const openSpecifications = (purchase: boolean) => { setPurchaseMode(purchase); setSpecificationsOpen(true); };
  return <>
    <FlatList<PublicProductReview>
      contentContainerStyle={styles.content}
      data={detail.reviews.items}
      keyExtractor={review => review.id}
      ListHeaderComponent={<>
        <ProductDetailOverview detail={detail} preview={variants.hasPreview ? { imageUrl: variants.imageUrl, label: variants.label } : undefined} selectedPrice={selected?.price}>
          <ProductVariantRail items={variants.previews} selectedKey={variants.previewKey} disabled={variantLocked} hasMore={Boolean(detail.variants.nextCursor) || detail.variants.capped}
            onPreview={variants.preview} onAll={() => openSpecifications(false)} />
        </ProductDetailOverview>
        <Pressable accessibilityRole="button" accessibilityLabel="选择商品规格" onPress={() => openSpecifications(false)} style={styles.specificationEntry}>
          <Text style={styles.metaLabel}>{copy.specifications}</Text><Text style={styles.specificationValue}>{specificationSummary}</Text>
          <AppIcon name="chevron-right" color={colors.muted} size={18} />
        </Pressable>
        <ReviewSectionHeader detail={detail} />
      </>}
      renderItem={({item}) => <ProductReviewRow review={item} />}
      ListFooterComponent={<ReviewPagination capped={detail.reviews.capped} count={detail.reviews.items.length} failure={reviewPageFailure} loading={loadingMoreReviews} maxLoaded={maxLoadedReviews} nextCursor={detail.reviews.nextCursor} onLoadMore={onLoadMoreReviews} onRestart={onRefresh} />}
    />
    <ProductDetailHeaderActions onBack={onBack} onShare={() => setShareVisible(true)} onFavorite={favorite.toggle} saved={favorite.saved} favoriteBusy={favorite.busy} />
    {favorite.error ? <Pressable accessibilityRole="button" accessibilityLabel="重试收藏" onPress={favorite.toggle} disabled={favorite.busy} style={styles.favoriteFeedback}><Text accessibilityLiveRegion="polite" style={styles.noticeBody}>{favorite.error}</Text></Pressable> : null}
    <ProductDetailActions onStore={() => product.store ? setStoreVisible(true) : setNotice(copy.storeUnavailable)}
      onSupport={() => setNotice(copy.supportUnavailable)} onCart={() => openSpecifications(false)}
      onCustomize={() => product.customizable ? onCustomize(product) : setNotice(copy.customizeUnavailable)} onBuy={() => openSpecifications(true)} />
    <ConsumerSheet title="选择规格" expanded visible={specificationsOpen} onClose={() => setSpecificationsOpen(false)}>
      <ProductVariantPicker product={product} presentation={variants} selected={selected} disabled={variantLocked}
        footer={<VariantPagination capped={detail.variants.capped} count={detail.variants.items.length} failure={variantPageFailure} loading={loadingMoreVariants} maxLoaded={maxLoadedVariants} nextCursor={detail.variants.nextCursor} total={detail.variants.total} onLoadMore={onLoadMoreVariants} onRestart={onRefresh} />} />
      <PublicProductCartPanel purchaseMode={purchaseMode} controller={{...productCart, selectionReady: productCart.selectionReady && (!purchaseMode || Boolean(selectDirectPurchase(product, productCart.selectedVariant))), authenticate:closeThenAuthenticate}} onOpenAccount={() => {setSpecificationsOpen(false);onOpenAccount();}} onBuyNow={() => { const purchase = selectDirectPurchase(product, productCart.selectedVariant); if (purchase) { setSpecificationsOpen(false); onBuyNow(purchase); } }} onRefreshProduct={onRefresh} product={product} />
    </ConsumerSheet>
    <ShareSheet target={{ kind: "product", id: product.id, title: product.name }} title={product.name} visible={shareVisible} onClose={() => setShareVisible(false)} />
    <ConsumerSheet title={copy.unavailableTitle} visible={Boolean(notice)} onClose={() => setNotice("")}><Text style={styles.noticeBody}>{notice}</Text></ConsumerSheet>
    <AppModal visible={storeVisible} animationType="slide" onRequestClose={() => setStoreVisible(false)}>
      {storeVisible && product.store ? <PublicEntityDetailScreen entity={{type:"store",id:product.store.id,title:product.store.name,subtitle:"",imageUrl:null,badge:""}} backLabel="返回商品" onBack={() => setStoreVisible(false)} onOpenProduct={onOpenProduct ? id => { setStoreVisible(false); onOpenProduct(id); } : undefined} /> : null}
    </AppModal>
  </>;
}

export function ProductDetailOverview({ detail, preview, selectedPrice, children }: {
  readonly detail: PublicProductDetailPageView; readonly preview?: { imageUrl: string | null; label: string };
  readonly selectedPrice?: number; readonly children?: ReactNode;
}) {
  const { product } = detail;
  const presentation = productDetailPresentation(detail);
  const imageUrl = preview ? preview.imageUrl : product.coverUrl;
  return <>
    <View testID="product-detail-hero" style={styles.hero}>
      {imageUrl
        ? <RemoteImage uri={imageUrl} label={preview?.label || `${product.name}商品图`} style={styles.heroImage} />
        : <View accessibilityLabel="商品图片待补充" style={styles.heroPlaceholder}><Text style={styles.heroPlaceholderText}>IDO</Text><Text style={styles.heroPlaceholderMeta}>{preview ? productVariantCopy.noImage : "商品图片待补充"}</Text></View>}

    </View>
    {children}
    <View style={styles.summaryCard}>
      <Text style={styles.productPrice}>{formatAmount(selectedPrice ?? product.basePrice, product.currency)}</Text>
      <Text accessibilityRole="header" style={styles.productName}>{product.name}</Text>
      {presentation.description ? <Text style={styles.description}>{presentation.description}</Text> : null}
    </View>
    {presentation.services.length ? <View style={styles.sectionCard}>
      {presentation.services.map(service => <Meta key={service.label} {...service} />)}
    </View> : null}
  </>;
}

function ReviewSectionHeader({ detail }: { readonly detail: PublicProductDetailPageView }) {
  if (!detail.reviews.total) return null;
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
  if (!count && !nextCursor && !failure && !loading) return null;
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


function Meta({ label, value }: { readonly label: string; readonly value: string }) {
  return <View style={styles.metaRow}><Text style={styles.metaLabel}>{label}</Text><Text style={styles.metaValue}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  favoriteFeedback: { minHeight: touchTargets.minimum, backgroundColor: colors.roseSoft },
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  noticeBody: { ...typography.body, color: colors.muted, padding: spacing.lg },
  specificationEntry: { minHeight: 56, padding: spacing.md, gap: spacing.sm, borderRadius: radii.md, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", marginTop: spacing.sm },
  specificationValue: { ...typography.body, color: colors.ink, flex: 1 },
  pressed: { opacity: 0.72 },
  stateRoot: { flex: 1, paddingHorizontal: spacing.xl, alignItems: "center", justifyContent: "center" },
  stateMark: { width: 58, height: 58, borderRadius: 29, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  stateMarkText: { ...typography.label, color: colors.inverse },
  stateTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.md, textAlign: "center" },
  stateBody: { ...typography.body, color: colors.muted, marginTop: spacing.xs, textAlign: "center" },
  retryButton: { minHeight: touchTargets.minimum, marginTop: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  retryButtonText: { ...typography.label, color: colors.inverse },
  hero: { aspectRatio: 1, marginHorizontal: -spacing.md, overflow: "hidden", backgroundColor: colors.softFill },
  heroImage: { width: "100%", height: "100%" },
  heroPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center" },
  heroPlaceholderText: { ...typography.display, color: colors.quiet },
  heroPlaceholderMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  heroBadge: { position: "absolute", left: spacing.md, top: spacing.md, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.pill, backgroundColor: colors.darkGlass },
  heroBadgeText: { ...typography.label, color: colors.inverse },
  summaryCard: { padding: spacing.md, marginHorizontal: -spacing.md, backgroundColor: colors.surface, gap: spacing.xs },
  presentationMeta: { ...typography.utility, color: colors.muted, marginBottom: spacing.xs },
  summaryTop: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md },
  summaryCopy: { flex: 1, minWidth: 0 },
  eyebrow: { ...typography.small, color: colors.muted },
  productName: { ...typography.title, color: colors.ink, marginTop: spacing.xxs },
  price: { ...typography.heading, color: colors.ink },
  productPrice: { ...typography.display, color: colors.ink },
  description: { ...typography.body, color: colors.muted },
  factRow: { flexDirection: "row", gap: spacing.xs, marginTop: spacing.md },
  fact: { flex: 1, paddingVertical: spacing.xs },
  factLabel: { ...typography.small, color: colors.muted },
  factValue: { ...typography.label, color: colors.ink, marginTop: spacing.xxs },
  sectionCard: { marginTop: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.xxs, borderRadius: radii.md, backgroundColor: colors.surface },
  variantSectionHeader: { marginTop: spacing.md, padding: spacing.md, paddingBottom: spacing.sm, borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg, backgroundColor: colors.surface, ...shadows.card },
  sectionHint: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  variantRow: { paddingHorizontal: spacing.md, paddingBottom: spacing.xs, backgroundColor: colors.surface },
  variantPagination: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.md, borderBottomLeftRadius: radii.lg, borderBottomRightRadius: radii.lg, backgroundColor: colors.surface },
  reviewSectionHeader: { marginTop: spacing.md, padding: spacing.md, paddingBottom: spacing.sm, borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg, backgroundColor: colors.surface, ...shadows.card },
  emptyCopy: { ...typography.body, color: colors.muted, marginTop: spacing.sm },
  metaRow: { minHeight: touchTargets.minimum, paddingVertical: spacing.xs, flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  metaLabel: { ...typography.body, color: colors.muted, minWidth: 44, flexShrink: 0 },
  metaValue: { ...typography.body, color: colors.secondaryInk, flex: 1 },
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
