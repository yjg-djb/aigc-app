import { useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { ConfirmedDesign } from "../../shared/ai/agentClient/types.ts";
import type { PublicProduct } from "../../shared/catalog/publicCatalogTypes.ts";
import type { DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";
import { confirmedProductCopy as copy } from "../../shared/messages/confirmedProduct.ts";
import { productDetailCopy as detailCopy } from "../../shared/messages/productDetail.zh-CN.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { AppModal } from "../../shared/ui/AppModal.tsx";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { ShareSheet } from "../../shared/ui/ShareSheet.tsx";
import { PublicEntityDetailScreen } from "../content/PublicEntityDetailScreen.tsx";
import { productDetailPresentation } from "../market/productDetailPresentation.ts";
import { ProductStoreStrip } from "../market/ProductStoreStrip.tsx";
import { useProductFavorite } from "../market/useProductFavorite.ts";
import { AddToCartFeedbackOverlay } from "./AddToCartFeedback.tsx";
import { useAddToCartFeedback } from "./useAddToCartFeedback.ts";
import { ProductDetailActions, ProductDetailHeaderActions } from "./ProductDetailActions.tsx";
import { DesignerOrderPanel } from "./DesignerOrderPanel.tsx";
import { useDesignerProduct } from "./useDesignerProduct.ts";
import { useOriginalProduct } from "./useOriginalProduct.ts";
import { formatMoneyMinor } from "../../shared/commerce/money.ts";
import { productVariantCopy } from "../../shared/messages/productVariants.zh-CN.ts";

const money = (value: number) => formatMoneyMinor(value);
export function DesignerPurchaseScreen({ binding, confirmed, onBack, onCart, onAddresses, onOrder, onCustomize, onOpenAccount = onBack, onContact, onOpenProduct, onOpenContent, cartItem, preview, imageError, onImageError, onRetryImage }: {
  binding: string; confirmed: ConfirmedDesign; onBack: () => void; onCart?: () => void; onAddresses?: () => void; onOrder?: (id: string) => void;
  onCustomize?: (product: PublicProduct) => void; onOpenAccount?: () => void; onContact?: (productId: string) => void;
  onOpenProduct?: (productId: string) => void; onOpenContent?: (contentId: string) => void;
  cartItem?: DesignerCartItem; preview?: string; imageError?: string | null; onImageError?: () => void; onRetryImage?: () => void;
}) {
  const largeText = useWindowDimensions().fontScale >= 1.5;
  const product = useDesignerProduct(binding, confirmed, cartItem), [checkout, setCheckout] = useState(false), [locked, setLocked] = useState(false);
  const [headerSolid, setHeaderSolid] = useState(false);
  const [specifications, setSpecifications] = useState<"add" | "buy" | null>(null);
  const [shareVisible, setShareVisible] = useState(false), [storeVisible, setStoreVisible] = useState(false), [notice, setNotice] = useState("");
  const original = useOriginalProduct(product.product?.context.productId);
  const favorite = useProductFavorite(product.product?.context.productId, onOpenAccount);
  const { setScreenNode, setCartNode, cartPulseKey, cartPulseQuantity, trigger: triggerCartFly, overlayState: cartOverlayState } = useAddToCartFeedback();
  const disabled = locked || product.cartUncertain || !product.active;
  const addDisabled = !product.active || product.cartState === "adding" || product.cartState === "added" || !product.quote && !product.cartUncertain;
  const title = product.product?.product.name ?? copy.title;
  const selected = product.product?.context.variants.find(item => item.id === product.variant)?.name ?? copy.standard;
  const hasAvailableVariants = Boolean(product.product?.context.variants.length);
  const allVariantsUnavailable = Boolean(product.product && product.product.context.variantRequired && !hasAvailableVariants);
  const variantSelectionUnavailable = product.lockedVariantUnavailable || allVariantsUnavailable;
  const railVariants = hasAvailableVariants
    ? product.product!.context.variants
    : variantSelectionUnavailable ? [] : [{ id: "__default__", name: selected }];
  const reviews = original.reviews?.items ?? [];
  const reviewTotal = original.reviews?.total ?? reviews.length;
  const presentation = productDetailPresentation({ product: { description: product.product?.product.description ?? "" },
    commerce: { deliveryDays: { minimum: product.quote?.delivery?.minimumDays ?? 0, maximum: product.quote?.delivery?.maximumDays ?? 0 },
      shipping: { method: product.quote?.delivery?.shippingMethod ?? "", fee: (product.quote?.shippingFeeMinor ?? 0) / 100 },
      afterSalesSummary: original.product?.afterSalesSummary ?? "" } });
  const resetSelection = () => { setLocked(false); setCheckout(false); product.retry(); };
  const price = product.quote
    ? money(product.quote.unitPriceMinor)
    : variantSelectionUnavailable
      ? (hasAvailableVariants ? "请选择可用规格" : "当前规格已停售")
      : product.quoteError ? copy.priceUnavailable : copy.priceLoading;
  return <View ref={setScreenNode} collapsable={false} style={styles.screen}>
    {checkout ? <DetailHeader title={copy.checkout} backLabel={copy.back} onBack={!locked ? () => setCheckout(false) : onBack} /> : null}
    <ScrollView contentContainerStyle={styles.content} scrollEventThrottle={16} onScroll={event => setHeaderSolid(event.nativeEvent.contentOffset.y > spacing.md)}>
      <View style={styles.mediaGroup}>
        {preview ? <Image accessibilityLabel={copy.workTitle} source={{ uri: preview }} onError={onImageError} style={styles.hero} resizeMode="contain" />
          : <View style={[styles.hero, styles.placeholder]}>{imageError ? <Text style={styles.body}>{copy.imageError}</Text> : <ActivityIndicator accessibilityLabel={copy.loading} color={colors.muted} />}</View>}
        {imageError && onRetryImage ? <View style={styles.retryRow}><Action label={copy.retryImage} onPress={onRetryImage} /></View> : null}
        {product.product && !checkout && railVariants.length > 0 ? <View style={styles.variantRail}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.variantList} contentContainerStyle={styles.variantContent}>
            {railVariants.map(item => {
              const isSelected = product.product?.context.variants.length ? product.variant === item.id : true;
              return <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={item.name} accessibilityState={{ selected: isSelected, disabled }}
                disabled={disabled} onPress={() => item.id === "__default__" ? setSpecifications("add") : product.choose(item.id)}
                style={({ pressed }) => [styles.variantOption, { width: largeText ? 220 : 156 }, isSelected && styles.variantOptionSelected, pressed && styles.dim]}>
                {preview ? <Image accessible={false} source={{ uri: preview }} resizeMode="cover" style={styles.variantThumb} />
                  : <View style={[styles.variantThumb, styles.placeholder]}><OutlineIcon name="image" size={20} color={colors.muted} /></View>}
                <View style={styles.variantCopy}><Text numberOfLines={2} style={styles.variantLabel}>{item.name}</Text></View>
              </Pressable>;
            })}
          </ScrollView>
          <Pressable accessibilityRole="button" accessibilityLabel={copy.chooseVariant} onPress={() => setSpecifications("add")} style={({ pressed }) => [styles.variantAll, pressed && styles.dim]}>
            <Text style={styles.variantLabel}>{productVariantCopy.all}</Text><AppIcon name="chevron-right" size={16} color={colors.muted} />
          </Pressable>
        </View> : null}
      </View>
      <View style={styles.summary}>
        <Text accessibilityLiveRegion="polite" style={product.quote ? styles.price : styles.meta}>{price}</Text>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        {presentation.description ? <Text style={styles.description}>{presentation.description}</Text> : null}
        {variantSelectionUnavailable ? (
          <Text accessibilityRole="alert" style={styles.body}>
            {hasAvailableVariants
              ? `原确认规格${product.unavailableVariantName ? `（${product.unavailableVariantName}）` : ""}已停售或无货，请先在上方重新选择其他可用规格后再获取报价与购买。`
              : product.lockedVariantUnavailable
                ? `原确认规格${product.unavailableVariantName ? `（${product.unavailableVariantName}）` : ""}已停售或无货，且当前暂无其他可用规格，暂无法下单。`
                : "该商品规格已全部停售或无货，暂无法下单。"}
          </Text>
        ) : null}
        {product.error ? <><Text accessibilityRole="alert" style={styles.body}>{copy.failure}</Text><Action label={copy.retry} onPress={product.retry} /></> : null}
        {product.quoteError ? <><Text accessibilityRole="alert" style={styles.meta}>{copy.quoteFailed}</Text><Action label={copy.refresh} onPress={product.refreshPrice} disabled={disabled} /></> : null}
      </View>
      {/* Full-width product information, store strip and reviews aligned to PublicProductDetailScreen. */}
      {product.product && !checkout ? <View style={styles.infoSection}>
        <View style={styles.infoRow}>
          <View style={styles.infoIcon}><OutlineIcon name="document" size={20} color={colors.muted} /></View>
          <View style={styles.infoCopy}>
            <Text accessibilityRole="header" style={styles.infoLabel}>{detailCopy.information}</Text>
            <View style={styles.facts}>{[...(original.product?.category.trim() ? [{ label: detailCopy.category, value: original.product.category }] : []),
              { label: detailCopy.store, value: product.product.product.storeName },
              { label: detailCopy.customization, value: original.product ? original.product.customizable ? detailCopy.customizable : detailCopy.standardProduct : detailCopy.customizationPending }].map(fact => <View key={fact.label} style={[styles.fact, largeText && styles.factLarge]}>
                <Text style={styles.infoValue}>{fact.value}</Text><Text style={styles.infoCaption}>{fact.label}</Text></View>)}</View>
          </View>
        </View>
        {product.quote && (presentation.delivery || presentation.shipping) ? <View style={[styles.infoRow, styles.infoDivided]}>
          <View style={styles.infoIcon}><OutlineIcon name="truck" size={20} color={colors.muted} /></View>
          <View style={styles.infoCopy}>
            <Text accessibilityRole="header" style={styles.infoLabel}>{detailCopy.fulfillment}</Text>
            {presentation.delivery ? <Text style={styles.infoValue}>{presentation.delivery}</Text> : null}
            {presentation.shipping ? <Text style={presentation.delivery ? styles.infoCaption : styles.infoValue}>{presentation.shipping}</Text> : null}
          </View>
        </View> : null}
        {product.quote && presentation.service ? <View style={[styles.infoRow, styles.infoDivided]}>
          <View style={styles.infoIcon}><OutlineIcon name="shield" size={20} color={colors.muted} /></View>
          <View style={styles.infoCopy}>
            <Text accessibilityRole="header" style={styles.infoLabel}>{detailCopy.servicePolicy}</Text>
            <Text style={styles.infoValue}>{presentation.service}</Text>
          </View>
        </View> : null}
      </View> : null}
      {product.product && !checkout ? <ProductStoreStrip name={product.product.product.storeName} onOpen={() => setStoreVisible(true)} /> : null}
      {product.product && !checkout ? <View style={[styles.reviewSectionHeader, !reviewTotal && styles.emptyReviewSection]}>
        <View style={styles.reviewHeading}>
          <OutlineIcon name="review" size={20} color={colors.muted} />
          <Text accessibilityRole="header" style={styles.reviewTitle}>{detailCopy.buyerReviews}</Text>
          {reviewTotal > 0 ? <Text style={styles.reviewCount}>{detailCopy.reviewCount(reviewTotal)}</Text> : null}
        </View>
        {!reviewTotal ? <Text style={styles.emptyReviewCopy}>{detailCopy.noReviews}</Text> : null}
      </View> : null}
      {product.product && !checkout ? reviews.map(review => <View key={review.id} style={styles.review}>
        <View style={styles.reviewTop}><Text style={styles.reviewName}>{review.reviewerName}</Text><Text accessibilityLabel={`${review.rating} 星`} style={styles.reviewRating}>{"★".repeat(Math.max(0, Math.min(5, Math.round(review.rating))))}</Text></View>
        <Text style={styles.reviewBody}>{review.body || "用户未填写文字评价。"}</Text>
        {review.merchantReply ? (
          <View style={styles.merchantReplyBox}>
            <Text style={styles.merchantReplyLabel}>商家回复</Text>
            <Text style={styles.merchantReplyBody}>{review.merchantReply}</Text>
          </View>
        ) : null}
        <Text style={styles.reviewDate}>{new Date(review.publishedAt).toLocaleDateString("zh-CN")}</Text>
      </View>) : null}
      {original.error && !checkout ? <View style={styles.card}><Text style={styles.meta}>{copy.templateUnavailable}</Text><Action label={copy.retryTemplate} onPress={original.retry} /></View> : null}
      {favorite.error ? <Action label={favorite.error} onPress={favorite.toggle} disabled={favorite.busy} /> : null}
      {checkout ? <><View style={styles.card}><Text style={styles.body}>{selected} · {copy.pieces(product.quantity)}</Text>
        {product.quote ? <View style={styles.quantity}><Text style={styles.heading}>{copy.total}</Text><Text style={styles.heading}>{money(product.quote.totalMinor)}</Text></View> : null}
      </View><DesignerOrderPanel autoLoad binding={binding} quote={product.quote} onLock={() => setLocked(true)} onReset={resetSelection} onOpenOrder={onOrder} cartItem={cartItem} />
        {onAddresses && !locked ? <Action label={copy.address} onPress={onAddresses} /> : null}</> : null}
    </ScrollView>
    {!checkout ? <>
      <ProductDetailHeaderActions solid={headerSolid} onBack={onBack} onShare={() => setShareVisible(true)} onFavorite={product.product ? favorite.toggle : undefined} saved={favorite.saved} favoriteBusy={favorite.busy} />
      <ProductDetailActions onStore={() => product.product ? setStoreVisible(true) : setNotice(detailCopy.storeUnavailable)} onSupport={() => onContact && product.product ? onContact(product.product.context.productId) : setNotice(detailCopy.supportUnavailable)}
        onCart={() => setSpecifications("add")} cartDisabled={!product.product || allVariantsUnavailable}
        onCustomize={() => { if (original.product?.customizable && onCustomize) onCustomize(original.product); else setNotice(detailCopy.customizeUnavailable); }}
        customizeDisabled={disabled || original.product?.customizable !== true || !onCustomize} onBuy={() => setSpecifications("buy")} buyDisabled={disabled || !product.quote}
        cartIconRef={setCartNode} cartPulseKey={cartPulseKey} cartPulseQuantity={cartPulseQuantity} />
      <AddToCartFeedbackOverlay state={cartOverlayState} />
    </> : null}
    <ConsumerSheet visible={specifications !== null} title={copy.variant} onClose={() => setSpecifications(null)}>
      <ScrollView contentContainerStyle={styles.specifications}>
        <View style={[styles.specificationProduct, largeText && styles.specificationProductLarge]}>{preview ? <Image accessibilityLabel={copy.workTitle} source={{ uri: preview }} onError={onImageError} resizeMode="contain" style={styles.thumbnail} /> : null}
          <View style={[styles.summaryCopy, largeText && styles.summaryCopyLarge]}><Text style={styles.heading}>{title}</Text><Text style={styles.specificationPrice}>{price}</Text></View></View>
        <View style={styles.variants}>{product.product?.context.variants.length ? product.product.context.variants.map(item => <Action key={item.id} label={item.name} selected={product.variant === item.id} disabled={disabled} onPress={() => product.choose(item.id)} />) : <Text style={styles.body}>{copy.standard}</Text>}</View>
        <View style={styles.quantity}><Text style={styles.heading}>{copy.quantity}</Text><View style={styles.quantityButtons}>
          <Action label="−" accessibilityLabel={copy.less} disabled={disabled || product.quantity <= 1} onPress={() => product.changeQuantity(product.quantity - 1)} />
          <Text style={styles.body}>{product.quantity}</Text><Action label="+" accessibilityLabel={copy.more} disabled={disabled || product.quantity >= 99} onPress={() => product.changeQuantity(product.quantity + 1)} />
        </View></View>
        {product.quote ? <><View style={styles.quantity}><Text style={styles.meta}>{copy.shipping}</Text><Text style={styles.body}>{money(product.quote.shippingFeeMinor)}</Text></View>
          <View style={styles.quantity}><Text style={styles.heading}>{copy.total}</Text><Text style={styles.heading}>{money(product.quote.totalMinor)}</Text></View></> : null}
        {product.quoteError ? <><Text accessibilityRole="alert" style={styles.body}>{copy.quoteFailed}</Text><Action label={copy.refresh} onPress={product.refreshPrice} disabled={disabled} /></> : null}
        {product.cartState === "error" ? <Text accessibilityRole="alert" style={styles.body}>{copy.addFailed}</Text> : null}
        {product.cartState === "rejected" ? <Text accessibilityRole="alert" style={styles.body}>{copy.cartRejected}</Text> : null}
        {onCart && (product.cartState === "added" || product.cartUncertain) ? <Action label={copy.cart} onPress={() => { setSpecifications(null); onCart(); }} /> : null}
      </ScrollView>
      <View style={styles.sheetFooter}><Action label={specifications === "buy" ? copy.confirmPurchase : product.cartState === "adding" ? copy.adding : product.cartState === "added" ? copy.added : copy.add} primary
        disabled={specifications === "buy" ? disabled || !product.quote : addDisabled}
        onPress={() => {
          if (specifications === "buy") { setSpecifications(null); setCheckout(true); }
          else void product.add().then(result => {
            if (result === "added") {
              setSpecifications(null);
              triggerCartFly(preview ?? original.product?.coverUrl ?? null, product.quantity);
            }
          });
        }} /></View>
    </ConsumerSheet>
    <ShareSheet target={{ kind: "private", title }} title={title} visible={shareVisible} onClose={() => setShareVisible(false)} />
    <ConsumerSheet title={detailCopy.unavailableTitle} visible={!!notice} onClose={() => setNotice("")}><Text style={styles.description}>{notice}</Text></ConsumerSheet>
    <AppModal visible={storeVisible} animationType="slide" onRequestClose={() => setStoreVisible(false)}>
      {storeVisible && product.product ? <PublicEntityDetailScreen entity={{ type: "store", id: product.product.context.storeId, title: product.product.product.storeName, subtitle: "", imageUrl: null, badge: "" }}
        backLabel={copy.backToProduct} onBack={() => setStoreVisible(false)}
        onOpenProduct={onOpenProduct ? id => { setStoreVisible(false); onOpenProduct(id); } : undefined}
        onOpenContent={onOpenContent ? id => { setStoreVisible(false); onOpenContent(id); } : undefined} /> : null}
    </AppModal>
  </View>;
}
function Action({ label, accessibilityLabel, onPress, disabled = false, selected = false, primary = false }: { label: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; selected?: boolean; primary?: boolean }) {
  return <Pressable accessibilityLabel={accessibilityLabel ?? label} accessibilityRole="button" accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.action, selected && styles.selected, primary && styles.primary, (pressed || disabled) && styles.dim]}><Text style={[styles.body, primary && styles.inverse]}>{label}</Text></Pressable>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas }, content: { paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  mediaGroup: { marginHorizontal: -spacing.md, backgroundColor: colors.softFill },
  hero: { width: "100%", aspectRatio: 1, overflow: "hidden", backgroundColor: colors.softFill }, placeholder: { alignItems: "center", justifyContent: "center" },
  retryRow: { padding: spacing.sm, alignItems: "center" },
  variantRail: { paddingVertical: spacing.sm, flexDirection: "row", alignItems: "stretch", backgroundColor: colors.softFill },
  variantList: { flex: 1, minWidth: 0 }, variantContent: { paddingLeft: spacing.md, gap: spacing.xs },
  variantOption: { borderWidth: 2, borderColor: colors.line, borderRadius: radii.sm, padding: spacing.xxs, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  variantOptionSelected: { borderColor: colors.ink, backgroundColor: colors.surface },
  variantThumb: { width: 48, height: 48, borderRadius: radii.xs, overflow: "hidden", backgroundColor: colors.softFill },
  variantCopy: { flex: 1, minWidth: 0 }, variantLabel: { ...typography.small, color: colors.ink },
  variantAll: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, paddingHorizontal: spacing.xs, flexDirection: "row", gap: spacing.xxs, alignItems: "center", justifyContent: "center" },
  summary: { padding: spacing.md, marginHorizontal: -spacing.md, gap: spacing.xs, backgroundColor: colors.surface },
  infoSection: { marginHorizontal: -spacing.md, marginTop: spacing.sm, paddingHorizontal: spacing.md, backgroundColor: colors.surface },
  infoRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm, paddingVertical: spacing.md },
  infoDivided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  infoIcon: { paddingTop: 1 },
  infoCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  infoLabel: { ...typography.label, color: colors.ink, marginBottom: spacing.xxs },
  infoValue: { ...typography.body, color: colors.secondaryInk },
  infoCaption: { ...typography.small, color: colors.muted },
  facts: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }, fact: { flex: 1, minWidth: 108, gap: spacing.xxs }, factLarge: { flexBasis: "100%" },
  reviewSectionHeader: { marginTop: spacing.sm, marginHorizontal: -spacing.md, padding: spacing.md, paddingBottom: spacing.sm, backgroundColor: colors.surface },
  reviewHeading: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  reviewTitle: { ...typography.heading, color: colors.ink, flexShrink: 1 },
  reviewCount: { ...typography.small, color: colors.muted },
  emptyReviewSection: { paddingBottom: spacing.md },
  emptyReviewCopy: { ...typography.body, color: colors.muted, marginTop: spacing.sm },
  review: { marginHorizontal: -spacing.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, backgroundColor: colors.surface },
  reviewTop: { flexDirection: "row", justifyContent: "space-between", gap: spacing.sm },
  reviewName: { ...typography.label, color: colors.ink, flex: 1 },
  reviewRating: { ...typography.small, color: colors.warning },
  reviewBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  merchantReplyBox: { marginTop: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.md, backgroundColor: colors.canvas },
  merchantReplyLabel: { ...typography.caption, color: colors.ink, fontWeight: "700" },
  merchantReplyBody: { ...typography.small, color: colors.secondaryInk, marginTop: 2 },
  reviewDate: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  card: { marginTop: spacing.sm, padding: spacing.md, gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radii.md },
  title: { ...typography.heading, color: colors.ink }, heading: { ...typography.heading, color: colors.ink }, body: { ...typography.body, color: colors.ink },
  meta: { ...typography.body, color: colors.muted }, description: { ...typography.body, color: colors.muted }, price: { ...typography.title, color: colors.ink },
  specifications: { padding: spacing.md, gap: spacing.md }, specificationProduct: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  specificationProductLarge: { flexDirection: "column", alignItems: "flex-start" }, summaryCopyLarge: { flex: 0, alignSelf: "stretch" }, specificationPrice: { ...typography.title, color: colors.ink },
  summaryCopy: { flex: 1, minWidth: 0 }, thumbnail: { width: 84, height: 100, borderRadius: radii.sm, backgroundColor: colors.softFill },
  variants: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }, quantity: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: spacing.sm }, quantityButtons: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  sheetFooter: { padding: spacing.md }, action: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.strongLine, borderRadius: radii.sm },
  selected: { backgroundColor: colors.softFill, borderColor: colors.ink }, primary: { backgroundColor: colors.ink }, inverse: { color: colors.inverse }, dim: { opacity: 0.5 },
});
