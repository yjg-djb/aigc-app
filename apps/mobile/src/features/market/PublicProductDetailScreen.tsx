import { useState, type ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";

import { useReducedMotion } from "../../shared/accessibility/useReducedMotion.ts";
import type { DirectPurchaseSelection } from "../../shared/commerce/directPurchase.ts";
import { selectDirectPurchase } from "../../shared/commerce/directPurchase.ts";
import type { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicProduct } from "../../shared/catalog/publicCatalogTypes.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet";
import { AppModal } from "../../shared/ui/AppModal";
import { ShareSheet } from "../../shared/ui/ShareSheet";
import { AddToCartFeedbackOverlay } from "../commerce/AddToCartFeedback.tsx";
import { useAddToCartFeedback } from "../commerce/useAddToCartFeedback.ts";
import { ProductDetailActions, ProductDetailHeaderActions } from "../commerce/ProductDetailActions";
import { PublicEntityDetailScreen } from "../content/PublicEntityDetailScreen";
import { productDetailCopy as copy } from "../../shared/messages/productDetail.zh-CN";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { ProductDetailInformation } from "./ProductDetailInformation";
import { ProductStoreStrip } from "./ProductStoreStrip.tsx";
import { useRecordViewing } from "../history/useRecordViewing.ts";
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
import { formatMoney } from "../../shared/commerce/money.ts";
import { productPreview } from "../../shared/catalog/productPreviews.ts";
import { Bone, Skeleton } from "../../shared/ui/Skeleton.tsx";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";

type Props = {
  readonly productId: string;
  readonly onContact?: (productId: string) => void;
  readonly onOpenProduct?: (productId: string) => void;
  readonly onOpenContent?: (contentId: string) => void;
  readonly onBack: () => void;
  readonly onOpenAccount: () => void;
  readonly onBuyNow: (purchase: DirectPurchaseSelection) => void;
  readonly onCustomize: (product: PublicProduct) => void;
};

export function PublicProductDetailScreen({ productId, onBack, onOpenAccount, onBuyNow, onCustomize, onOpenProduct, onOpenContent, onContact }: Props) {
  const detail = usePublicProductDetail(productId);
  useRecordViewing("product", detail.state.status === "content" ? detail.state.data.detail.product.id : null);
  const title = detail.state.status === "content" ? detail.state.data.detail.product.name : "商品详情";

  return (
    <View style={styles.screen}>
      {detail.state.status !== "content" && detail.state.status !== "loading" ? <DetailHeader backLabel="返回市场" title={title} onBack={onBack} /> : null}
      {detail.state.status === "loading"
        ? <ProductDetailLoading productId={productId} onBack={onBack} />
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
                verifying={detail.verifying}
                onCustomize={onCustomize}
                onContact={onContact}
                onOpenProduct={onOpenProduct}
                onOpenContent={onOpenContent}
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
      <View style={styles.stateMark}>{busy ? <ActivityIndicator color={colors.inverse} /> : <OutlineIcon name="package" size={24} color={colors.inverse} />}</View>
      <Text style={styles.stateTitle}>{title}</Text>
      <Text style={styles.stateBody}>{body}</Text>
      {action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}><Text style={styles.retryButtonText}>{action}</Text></Pressable> : null}
    </View>
  );
}

/** Plan B, "首屏直出" (user-approved 2026-11-09): the page's own frame at once, with the name and main picture the list
 * already showed; the price and the rest wait as skeletons until the server has confirmed them, and nothing can be
 * pressed before. Without a known preview the picture and name are skeletons too. */
function ProductDetailLoading({ productId, onBack }: { readonly productId: string; readonly onBack: () => void }) {
  const preview = productPreview(productId);
  return <>
    <ScrollView contentContainerStyle={styles.content} scrollEnabled={false}>
      <View testID="product-detail-media" style={styles.mediaGroup}>
        <View testID="product-detail-hero" style={styles.hero}>
          {preview?.coverUrl ? <RemoteImage uri={preview.coverUrl} label={`${preview.name}商品图`} usage="display" canvas canvasFade={false} style={styles.heroImage} /> : null}
        </View>
      </View>
      <View testID="product-detail-summary" style={styles.summaryCard}>
        <Skeleton label="正在读取商品详情"><Bone width="34%" height={typography.title.lineHeight} /></Skeleton>
        {preview ? <Text accessibilityRole="header" style={styles.productName}>{preview.name}</Text>
          : <Skeleton label="正在读取商品名称"><Bone width="62%" height={typography.heading.lineHeight} /></Skeleton>}
        <Skeleton label="正在读取商品介绍" style={styles.loadingLines}><Bone width="92%" /><Bone width="70%" /></Skeleton>
      </View>
      <Skeleton label="正在读取规格与交付信息" style={styles.loadingInfo}><Bone width="30%" height={14} /><Bone width="80%" /><Bone width="60%" /></Skeleton>
    </ScrollView>
    <ProductDetailHeaderActions solid={false} onBack={onBack} />
    <ProductDetailActions inactive cartDisabled customizeDisabled buyDisabled
      onStore={() => undefined} onSupport={() => undefined} onCart={() => undefined} onCustomize={() => undefined} onBuy={() => undefined} />
  </>;
}

function ProductDetailContent({
  detail,verifying = false,loadingMoreVariants,loadingMoreReviews,variantPageFailure,reviewPageFailure,
  maxLoadedVariants,maxLoadedReviews,onLoadMoreVariants,onLoadMoreReviews,onOpenAccount,onBuyNow,onRefresh,onBack,onCustomize,onOpenProduct,onOpenContent,onContact,
}: {
  readonly detail: PublicProductDetailPageView;
  /** A recent read is shown while the current one is confirmed: purchase waits for it. */
  readonly verifying?: boolean;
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
  readonly onContact?: (productId: string) => void;
  readonly onRefresh: () => void;
  readonly onOpenProduct?: (productId: string) => void;
  readonly onOpenContent?: (contentId: string) => void;
}) {
  const [specificationsOpen, setSpecificationsOpen] = useState(false);
  const [headerSolid, setHeaderSolid] = useState(false);
  const [purchaseMode, setPurchaseMode] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const [storeVisible, setStoreVisible] = useState(false);
  const [notice, setNotice] = useState("");
  const product: PublicProduct = { ...detail.product,variants:detail.variants.items };
  const hasMoreVariants = Boolean(detail.variants.nextCursor) || detail.variants.capped;
  // Only declare all-paused / all-sold-out once variant pagination is completely loaded (never while more pages remain).
  const allVariantsPaused = !hasMoreVariants && detail.variants.total > 0 && product.variants.length > 0 && product.variants.every(v => v.salePaused === true);
  const allVariantsSoldOut = !hasMoreVariants && detail.variants.total > 0 && product.variants.length > 0 && !allVariantsPaused && product.variants.every(v => v.salePaused === true || v.stock <= 0);
  const purchaseUnavailable = allVariantsPaused || allVariantsSoldOut;
  const productCart = usePublicProductCart(product);
  const favorite = useProductFavorite(product.id, onOpenAccount);
  const variantLocked = productCart.mutation.busy || productCart.mutation.canRetrySameKey;
  const selected = productCart.selectedVariant;
  const quantityScope = `${product.id}:${selected?.id ?? "base"}`;
  const [quantityState, setQuantityState] = useState<{ readonly scope: string; readonly value: number }>({ scope: quantityScope, value: 1 });
  const maxQuantity = Math.max(1, Math.min(99, selected ? selected.stock : 99));
  const quantity = quantityState.scope === quantityScope ? Math.max(1, Math.min(maxQuantity, quantityState.value)) : 1;
  const setQuantity = (value: number) => setQuantityState({ scope: quantityScope, value: Math.max(1, Math.min(maxQuantity, value)) });
  const variants = useProductVariantPresentation(product.variants, selected, productCart.selectVariant, variantLocked);
  const { setScreenNode, setCartNode, cartPulseKey, cartPulseQuantity, trigger: triggerCartFly, overlayState: cartOverlayState } = useAddToCartFeedback();
  const closeThenAuthenticate = async () => { setSpecificationsOpen(false); onOpenAccount(); };
  const openSpecifications = (purchase: boolean) => { if (allVariantsPaused) return; setPurchaseMode(purchase); setSpecificationsOpen(true); };
  const handleAddedToCart = (addedQuantity: number) => {
    setSpecificationsOpen(false);
    triggerCartFly(variants.hasPreview ? variants.imageUrl : product.coverUrl, addedQuantity);
  };
  return <View ref={setScreenNode} collapsable={false} style={styles.screen}>
    <FlatList<PublicProductReview>
      contentContainerStyle={styles.content}
      scrollEventThrottle={16}
      onScroll={event => setHeaderSolid(event.nativeEvent.contentOffset.y > spacing.md)}
      data={detail.reviews.items}
      keyExtractor={review => review.id}
      ListHeaderComponent={<>
        <ProductDetailOverview detail={detail} preview={!allVariantsPaused && variants.hasPreview ? { imageUrl: variants.imageUrl, label: variants.label } : undefined} selectedPrice={allVariantsPaused ? undefined : variants.previewPrice} selectedPriceFrom={!allVariantsPaused && variants.previewPriceIsRange}>
          {allVariantsPaused ? (
            <View testID="product-all-paused-banner" accessibilityLiveRegion="polite" style={styles.offShelfBanner}>
              <Text style={styles.offShelfTitle}>该商品已下架</Text>
              <Text style={styles.offShelfBody}>该商品当前已下架，暂不支持购买或加入购物车</Text>
            </View>
          ) : (
            <ProductVariantRail items={variants.previews} selectedKey={variants.previewKey} disabled={variantLocked} hasMore={hasMoreVariants}
              onPreview={variants.preview} onAll={() => openSpecifications(false)} />
          )}
        </ProductDetailOverview>
        <ProductDetailInformation detail={detail} />
        {product.store ? <ProductStoreStrip name={product.store.name} onOpen={() => setStoreVisible(true)} /> : null}
        <ReviewSectionHeader detail={detail} />
      </>}
      renderItem={({item}) => <ProductReviewRow review={item} />}
      ListFooterComponent={<ReviewPagination capped={detail.reviews.capped} count={detail.reviews.items.length} failure={reviewPageFailure} loading={loadingMoreReviews} maxLoaded={maxLoadedReviews} nextCursor={detail.reviews.nextCursor} onLoadMore={onLoadMoreReviews} onRestart={onRefresh} />}
    />
    <ProductDetailHeaderActions solid={headerSolid} onBack={onBack} onShare={() => setShareVisible(true)} onFavorite={favorite.toggle} saved={favorite.saved} favoriteBusy={favorite.busy} />
    {favorite.error ? <Pressable accessibilityRole="button" accessibilityLabel="重试收藏" onPress={favorite.toggle} disabled={favorite.busy} style={styles.favoriteFeedback}><Text accessibilityLiveRegion="polite" style={styles.noticeBody}>{favorite.error}</Text></Pressable> : null}
    <ProductDetailActions onStore={() => product.store ? setStoreVisible(true) : setNotice(copy.storeUnavailable)}
      onSupport={() => onContact ? onContact(product.id) : setNotice(copy.supportUnavailable)} onCart={() => openSpecifications(false)}
      customizeDisabled={verifying || allVariantsPaused || product.customizable !== true} onCustomize={() => !allVariantsPaused && product.customizable ? onCustomize(product) : setNotice(allVariantsPaused ? "该商品已下架，暂不支持定制" : copy.customizeUnavailable)} onBuy={() => openSpecifications(true)}
      buyDisabled={verifying || purchaseUnavailable} cartDisabled={verifying || purchaseUnavailable} buyLabel={allVariantsPaused ? "已下架" : allVariantsSoldOut ? "暂时缺货" : undefined} cartIconRef={setCartNode} cartPulseKey={cartPulseKey} cartPulseQuantity={cartPulseQuantity} />
    <AddToCartFeedbackOverlay state={cartOverlayState} />
    <ConsumerSheet title="选择规格" expanded fit visible={specificationsOpen} onClose={() => setSpecificationsOpen(false)}>
      <ProductVariantPicker product={product} presentation={variants} selected={selected} disabled={variantLocked}
        footer={<VariantPagination capped={detail.variants.capped} count={detail.variants.items.length} failure={variantPageFailure} loading={loadingMoreVariants} maxLoaded={maxLoadedVariants} nextCursor={detail.variants.nextCursor} total={detail.variants.total} onLoadMore={onLoadMoreVariants} onRestart={onRefresh} />} />
      <PublicProductCartPanel purchaseMode={purchaseMode} quantity={quantity} maxQuantity={maxQuantity} onChangeQuantity={setQuantity} pendingLabel={variants.remaining.length ? `请选择${variants.remaining.join("、")}` : undefined} controller={{...productCart, selectionReady: productCart.selectionReady && (!purchaseMode || Boolean(selectDirectPurchase(product, productCart.selectedVariant, quantity))), authenticate:closeThenAuthenticate}} onOpenAccount={() => {setSpecificationsOpen(false);onOpenAccount();}} onBuyNow={() => { const purchase = selectDirectPurchase(product, productCart.selectedVariant, quantity); if (purchase) { setSpecificationsOpen(false); onBuyNow(purchase); } }} onRefreshProduct={onRefresh} onAdded={handleAddedToCart} product={product} />
    </ConsumerSheet>
    <ShareSheet target={{ kind: "product", id: product.id, title: product.name }} title={product.name} coverUrl={product.coverUrl} authorName={product.store?.name ?? null} visible={shareVisible} onClose={() => setShareVisible(false)} />
    <ConsumerSheet title={copy.unavailableTitle} visible={Boolean(notice)} onClose={() => setNotice("")}><Text style={styles.noticeBody}>{notice}</Text></ConsumerSheet>
    <AppModal visible={storeVisible} animationType="slide" onRequestClose={() => setStoreVisible(false)}>
      {storeVisible && product.store ? <PublicEntityDetailScreen entity={{type:"store",id:product.store.id,title:product.store.name,subtitle:"",imageUrl:null,badge:""}} backLabel="返回商品" onBack={() => setStoreVisible(false)} onOpenProduct={onOpenProduct ? id => { setStoreVisible(false); onOpenProduct(id); } : undefined} onOpenContent={onOpenContent ? id => { setStoreVisible(false); onOpenContent(id); } : undefined} /> : null}
    </AppModal>
  </View>;
}

export function ProductDetailOverview({ detail, preview, selectedPrice, selectedPriceFrom = false, children }: {
  readonly detail: PublicProductDetailPageView; readonly preview?: { imageUrl: string | null; label: string };
  readonly selectedPrice?: number; readonly selectedPriceFrom?: boolean; readonly children?: ReactNode;
}) {
  const { product } = detail;
  const presentation = productDetailPresentation(detail);
  const reducedMotion = useReducedMotion();
  const { width } = useWindowDimensions();
  const galleryImages = buildProductGalleryImages(product.coverUrl, product.gallery, preview);
  const galleryKey = galleryImages.join("|");
  const [slideState, setSlideState] = useState<{ readonly key: string; readonly index: number }>({ key: galleryKey, index: 0 });
  const activeIndex = slideState.key === galleryKey ? Math.min(slideState.index, Math.max(0, galleryImages.length - 1)) : 0;
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const slideWidth = Math.max(width, 1);

  return <>
    <View testID="product-detail-media" style={styles.mediaGroup}>
      <View testID="product-detail-hero" style={styles.hero}>
        {galleryImages.length > 0 ? (
          galleryImages.length === 1 ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`放大查看${preview?.label || `${product.name}商品图`}`} onPress={() => setViewerIndex(0)} style={styles.heroImage}>
              {/* A picture narrower than the square frame (suits, 2026-11-09) left lighter bands at the sides; its own edge
                  colours are extended into them, as on the create and studio canvases. */}
              <RemoteImage uri={galleryImages[0]!} label={preview?.label || `${product.name}商品图`} usage="display" canvas canvasFade={false} style={styles.heroImage} />
            </Pressable>
          ) : (
            <>
              <FlatList<string>
                key={galleryKey}
                data={galleryImages}
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                keyExtractor={(uri, index) => `${uri}:${index}`}
                onMomentumScrollEnd={(event) => {
                  const next = Math.round(event.nativeEvent.contentOffset.x / slideWidth);
                  setSlideState({ key: galleryKey, index: Math.max(0, Math.min(galleryImages.length - 1, next)) });
                }}
                renderItem={({ item, index }) => (
                  <Pressable accessibilityRole="button" accessibilityLabel={`放大查看${product.name}第${index + 1}张图片`} onPress={() => setViewerIndex(index)} style={[styles.heroSlide, { width: slideWidth }]}>
                    <RemoteImage uri={item} label={index === 0 ? (preview?.label || `${product.name}商品图`) : `${product.name}商品图 ${index + 1}`} usage="display" canvas canvasFade={false} style={styles.heroImage} />
                  </Pressable>
                )}
              />
              <View pointerEvents="none" style={styles.galleryCounter}>
                <Text style={styles.galleryCounterText}>{activeIndex + 1} / {galleryImages.length}</Text>
              </View>
            </>
          )
        ) : (
          <View accessibilityLabel="商品图片待补充" style={styles.heroPlaceholder}>
            <OutlineIcon name="image" size={32} color={colors.quiet} />
            <Text style={styles.heroPlaceholderMeta}>{preview ? productVariantCopy.noImage : "商品图片待补充"}</Text>
          </View>
        )}
      </View>
      {children}
    </View>
    <View testID="product-detail-summary" style={styles.summaryCard}>
      <Text style={styles.productPrice}>{`${formatAmount(selectedPrice ?? product.basePrice, product.currency)}${selectedPriceFrom ? " 起" : ""}`}</Text>
      <Text accessibilityRole="header" style={styles.productName}>{product.name}</Text>
      {presentation.description ? <Text style={styles.description}>{presentation.description}</Text> : null}
    </View>
    {viewerIndex !== null ? (
      <AppModal visible animationType={reducedMotion ? "none" : "fade"} onRequestClose={() => setViewerIndex(null)}>
        <View style={styles.viewerRoot}>
          <View style={styles.viewerTopBar}>
            <Text style={styles.viewerCounter}>{(viewerIndex ?? 0) + 1} / {galleryImages.length}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="关闭图片预览" hitSlop={touchTargets.compactIconHitSlop} onPress={() => setViewerIndex(null)} style={({ pressed }) => [styles.viewerClose, pressed && styles.pressed]}>
              <OutlineIcon name="close" size={22} color={colors.inverse} />
            </Pressable>
          </View>
          <FlatList<string>
            data={galleryImages}
            horizontal
            pagingEnabled
            initialScrollIndex={Math.min(viewerIndex, Math.max(0, galleryImages.length - 1))}
            getItemLayout={(_data, index) => ({ length: slideWidth, offset: slideWidth * index, index })}
            showsHorizontalScrollIndicator={false}
            keyExtractor={(uri, index) => `viewer:${uri}:${index}`}
            onMomentumScrollEnd={(event) => {
              const next = Math.round(event.nativeEvent.contentOffset.x / slideWidth);
              setViewerIndex(Math.max(0, Math.min(galleryImages.length - 1, next)));
            }}
            renderItem={({ item, index }) => (
              <View style={[styles.viewerSlide, { width: slideWidth }]}>
                <RemoteImage uri={item} label={`${product.name}大图 ${index + 1}`} usage="display" resizeMode="contain" dark style={styles.viewerImage} />
              </View>
            )}
          />
        </View>
      </AppModal>
    ) : null}
  </>;
}

function buildProductGalleryImages(coverUrl: string | null, gallery: readonly string[], preview?: { imageUrl: string | null; label: string }): readonly string[] {
  const result: string[] = [];
  const push = (url: string | null | undefined) => {
    const clean = url?.trim();
    if (clean && !result.includes(clean)) result.push(clean);
  };
  if (preview) {
    if (!preview.imageUrl) return [];
    push(preview.imageUrl);
  }
  push(coverUrl);
  for (const url of gallery) push(url);
  return result;
}

function ReviewSectionHeader({ detail }: { readonly detail: PublicProductDetailPageView }) {
  return <View style={[styles.reviewSectionHeader, !detail.reviews.total && styles.emptyReviewSection]}>
    <View style={styles.reviewHeading}>
      <OutlineIcon name="review" size={20} color={colors.muted} />
      <Text accessibilityRole="header" style={styles.reviewTitle}>{copy.buyerReviews}</Text>
      {detail.reviews.total > 0 ? <Text style={styles.reviewCount}>{copy.reviewCount(detail.reviews.total)}</Text> : null}
    </View>
    {!detail.reviews.total ? <Text style={styles.emptyCopy}>{copy.noReviews}</Text> : null}
  </View>;
}

function ProductReviewRow({ review }: { readonly review: PublicProductReview }) {
  return <View style={styles.review}>
    <View style={styles.reviewTop}><Text style={styles.reviewName}>{review.reviewerName}</Text><Text accessibilityLabel={`${review.rating} 星`} style={styles.reviewRating}>{"★".repeat(Math.max(0, Math.min(5, Math.round(review.rating))))}</Text></View>
    <Text style={styles.reviewBody}>{review.body || "用户未填写文字评价。"}</Text>
    {review.merchantReply ? (
      <View style={styles.merchantReplyBox}>
        <Text style={styles.merchantReplyLabel}>商家回复</Text>
        <Text style={styles.merchantReplyBody}>{review.merchantReply}</Text>
      </View>
    ) : null}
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
      <ProblemReference code={failure.code} traceId={failure.traceId} style={styles.paginationFailureMeta} />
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
      <ProblemReference code={failure.code} traceId={failure.traceId} style={styles.paginationFailureMeta} />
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
  return formatMoney(amount, currency);
}


const styles = StyleSheet.create({
  favoriteFeedback: { minHeight: touchTargets.minimum, backgroundColor: colors.roseSoft },
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  noticeBody: { ...typography.body, color: colors.muted, padding: spacing.lg },
  pressed: { opacity: 0.72 },
  stateRoot: { flex: 1, paddingHorizontal: spacing.xl, alignItems: "center", justifyContent: "center" },
  stateMark: { width: 58, height: 58, borderRadius: 29, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  stateMarkText: { ...typography.label, color: colors.inverse },
  stateTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.md, textAlign: "center" },
  stateBody: { ...typography.body, color: colors.muted, marginTop: spacing.xs, textAlign: "center" },
  retryButton: { minHeight: touchTargets.minimum, marginTop: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.sm, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  retryButtonText: { ...typography.label, color: colors.inverse },
  mediaGroup: { marginHorizontal: -spacing.md, backgroundColor: colors.softFill },
  hero: { aspectRatio: 1, overflow: "hidden", backgroundColor: colors.softFill },
  heroSlide: { height: "100%" },
  heroImage: { width: "100%", height: "100%" },
  galleryCounter: { position: "absolute", right: spacing.sm, bottom: spacing.sm, borderRadius: 6, backgroundColor: "rgba(17, 24, 39, 0.58)", paddingHorizontal: spacing.sm, paddingVertical: 3 },
  galleryCounterText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  viewerRoot: { flex: 1, backgroundColor: colors.ink },
  viewerTopBar: { minHeight: touchTargets.minimum + spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  viewerCounter: { ...typography.label, color: colors.inverse },
  viewerClose: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  viewerSlide: { flex: 1, justifyContent: "center", alignItems: "center" },
  viewerImage: { width: "100%", height: "100%" },
  heroPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center" },
  heroPlaceholderText: { ...typography.display, color: colors.quiet },
  heroPlaceholderMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  summaryCard: { padding: spacing.md, marginHorizontal: -spacing.md, backgroundColor: colors.surface, gap: spacing.xs },
  offShelfBanner: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, backgroundColor: colors.softFill, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, gap: 2 },
  offShelfTitle: { ...typography.label, color: colors.ink, fontWeight: "700" },
  offShelfBody: { ...typography.small, color: colors.muted },
  loadingLines: { gap: spacing.xs, marginTop: spacing.xxs },
  loadingInfo: { marginTop: spacing.sm, marginHorizontal: -spacing.md, padding: spacing.md, backgroundColor: colors.surface, gap: spacing.sm },
  productName: { ...typography.heading, color: colors.ink },
  productPrice: { ...typography.title, color: colors.ink },
  description: { ...typography.body, color: colors.muted },
  variantPagination: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.md, borderBottomLeftRadius: radii.lg, borderBottomRightRadius: radii.lg, backgroundColor: colors.surface },
  reviewSectionHeader: { marginTop: spacing.sm, marginHorizontal: -spacing.md, padding: spacing.md, paddingBottom: spacing.sm, backgroundColor: colors.surface },
  reviewHeading: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  reviewTitle: { ...typography.heading, color: colors.ink, flexShrink: 1 },
  reviewCount: { ...typography.small, color: colors.muted },
  emptyReviewSection: { paddingBottom: spacing.md },
  emptyCopy: { ...typography.body, color: colors.muted, marginTop: spacing.sm },
  review: { marginHorizontal: -spacing.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, backgroundColor: colors.surface },
  reviewTop: { flexDirection: "row", justifyContent: "space-between", gap: spacing.sm },
  reviewName: { ...typography.label, color: colors.ink, flex: 1 },
  reviewRating: { ...typography.small, color: colors.warning },
  reviewBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  merchantReplyBox: { marginTop: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.md, backgroundColor: colors.canvas },
  merchantReplyLabel: { ...typography.caption, color: colors.ink, fontWeight: "700" },
  merchantReplyBody: { ...typography.small, color: colors.secondaryInk, marginTop: 2 },
  reviewDate: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  reviewPagination: { marginHorizontal: -spacing.md, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.md, backgroundColor: colors.surface },
  paginationStatus: { ...typography.small, color: colors.muted },
  paginationFailure: { marginTop: spacing.sm, padding: spacing.sm, borderRadius: radii.md, backgroundColor: colors.roseSoft },
  paginationFailureTitle: { ...typography.label, color: colors.rose },
  paginationFailureBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xxs },
  paginationFailureMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xs },
  paginationButton: { minHeight: touchTargets.minimum, marginTop: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radii.sm, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  paginationButtonText: { ...typography.label, color: colors.inverse },
  restartButton: { minHeight: touchTargets.minimum, marginTop: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radii.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  restartButtonText: { ...typography.label, color: colors.secondaryInk },
});
