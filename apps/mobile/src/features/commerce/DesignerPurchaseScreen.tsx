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
import { ShareSheet } from "../../shared/ui/ShareSheet.tsx";
import { PublicEntityDetailScreen } from "../content/PublicEntityDetailScreen.tsx";
import { productDetailPresentation } from "../market/productDetailPresentation.ts";
import { ProductStoreStrip } from "../market/ProductStoreStrip.tsx";
import { useProductFavorite } from "../market/useProductFavorite.ts";
import { ProductDetailActions, ProductDetailHeaderActions } from "./ProductDetailActions.tsx";
import { DesignerOrderPanel } from "./DesignerOrderPanel.tsx";
import { useDesignerProduct } from "./useDesignerProduct.ts";
import { useOriginalProduct } from "./useOriginalProduct.ts";
import { formatMoneyMinor } from "../../shared/commerce/money.ts";

const money = (value: number) => formatMoneyMinor(value);
export function DesignerPurchaseScreen({ binding, confirmed, onBack, onCart, onAddresses, onOrder, onCustomize, onOpenAccount = onBack, cartItem, preview, imageError, onImageError, onRetryImage }: {
  binding: string; confirmed: ConfirmedDesign; onBack: () => void; onCart?: () => void; onAddresses?: () => void; onOrder?: (id: string) => void;
  onCustomize?: (product: PublicProduct) => void; onOpenAccount?: () => void;
  cartItem?: DesignerCartItem; preview?: string; imageError?: string | null; onImageError?: () => void; onRetryImage?: () => void;
}) {
  const largeText = useWindowDimensions().fontScale >= 1.5;
  const product = useDesignerProduct(binding, confirmed, cartItem), [checkout, setCheckout] = useState(false), [locked, setLocked] = useState(false);
  const [specifications, setSpecifications] = useState<"add" | "buy" | null>(null);
  const [shareVisible, setShareVisible] = useState(false), [storeVisible, setStoreVisible] = useState(false), [notice, setNotice] = useState("");
  const original = useOriginalProduct(product.product?.context.productId);
  const favorite = useProductFavorite(product.product?.context.productId, onOpenAccount);
  const disabled = locked || product.cartUncertain || !product.active;
  const addDisabled = !product.active || product.cartState === "adding" || product.cartState === "added" || !product.quote && !product.cartUncertain;
  const title = product.product?.product.name ?? copy.title;
  const selected = product.product?.context.variants.find(item => item.id === product.variant)?.name ?? copy.standard;
  const presentation = productDetailPresentation({ product: { description: product.product?.product.description ?? "" },
    commerce: { deliveryDays: { minimum: product.quote?.delivery?.minimumDays ?? 0, maximum: product.quote?.delivery?.maximumDays ?? 0 },
      shipping: { method: product.quote?.delivery?.shippingMethod ?? "", fee: (product.quote?.shippingFeeMinor ?? 0) / 100 },
      afterSalesSummary: original.product?.afterSalesSummary ?? "" } });
  const resetSelection = () => { setLocked(false); setCheckout(false); product.retry(); };
  const price = product.quote ? money(product.quote.unitPriceMinor) : product.quoteError ? copy.priceUnavailable : copy.priceLoading;
  return <View style={styles.screen}>
    {checkout ? <DetailHeader title={copy.checkout} backLabel={copy.back} onBack={!locked ? () => setCheckout(false) : onBack} /> : null}
    <ScrollView contentContainerStyle={styles.content}>
      {preview ? <Image accessibilityLabel={copy.workTitle} source={{ uri: preview }} onError={onImageError} style={styles.hero} resizeMode="contain" />
        : <View style={[styles.hero, styles.placeholder]}>{imageError ? <Text style={styles.body}>{copy.imageError}</Text> : <ActivityIndicator accessibilityLabel={copy.loading} color={colors.muted} />}</View>}
      {imageError && onRetryImage ? <Action label={copy.retryImage} onPress={onRetryImage} /> : null}
      <View style={styles.summary}>
        <Text accessibilityLiveRegion="polite" style={product.quote ? styles.price : styles.meta}>{price}</Text>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        {presentation.description ? <Text style={styles.description}>{presentation.description}</Text> : null}
        {product.error ? <><Text accessibilityRole="alert" style={styles.body}>{copy.failure}</Text><Action label={copy.retry} onPress={product.retry} /></> : null}
        {product.quoteError ? <><Text accessibilityRole="alert" style={styles.meta}>{copy.quoteFailed}</Text><Action label={copy.refresh} onPress={product.refreshPrice} disabled={disabled} /></> : null}
      </View>
      {product.quote && presentation.services.length ? <View style={styles.card}>{presentation.services.map(service => <View key={service.label} style={styles.service}><Text style={styles.meta}>{service.label}</Text><Text style={styles.serviceValue}>{service.value}</Text></View>)}</View> : null}
      {product.product && !checkout ? <Pressable accessibilityRole="button" accessibilityLabel={copy.chooseVariant} onPress={() => setSpecifications("add")} style={[styles.card, styles.specificationEntry]}>
        <Text style={styles.meta}>{detailCopy.specifications}</Text><Text style={styles.serviceValue}>{selected} · {copy.pieces(product.quantity)}</Text><AppIcon name="chevron-right" size={18} color={colors.muted} />
      </Pressable> : null}
      {/* The same product information and store strip as the product detail page (2026-10-27 D8). */}
      {product.product && !checkout ? <View style={styles.card}><Text accessibilityRole="header" style={styles.heading}>{detailCopy.information}</Text>
        <View style={styles.facts}>{[...(original.product?.category.trim() ? [{ label: detailCopy.category, value: original.product.category }] : []),
          { label: detailCopy.store, value: product.product.product.storeName },
          { label: detailCopy.customization, value: original.product ? original.product.customizable ? detailCopy.customizable : detailCopy.standardProduct : detailCopy.customizationPending }].map(fact => <View key={fact.label} style={[styles.fact, largeText && styles.factLarge]}>
            <Text style={styles.serviceValue}>{fact.value}</Text><Text style={styles.meta}>{fact.label}</Text></View>)}</View>
      </View> : null}
      {product.product && !checkout ? <View style={styles.strip}><ProductStoreStrip name={product.product.product.storeName} onOpen={() => setStoreVisible(true)} /></View> : null}
      {original.error && !checkout ? <View style={styles.card}><Text style={styles.meta}>{copy.templateUnavailable}</Text><Action label={copy.retryTemplate} onPress={original.retry} /></View> : null}
      {favorite.error ? <Action label={favorite.error} onPress={favorite.toggle} disabled={favorite.busy} /> : null}
      {checkout ? <><View style={styles.card}><Text style={styles.body}>{selected} · {copy.pieces(product.quantity)}</Text>
        {product.quote ? <View style={styles.quantity}><Text style={styles.heading}>{copy.total}</Text><Text style={styles.heading}>{money(product.quote.totalMinor)}</Text></View> : null}
      </View><DesignerOrderPanel autoLoad binding={binding} quote={product.quote} onLock={() => setLocked(true)} onReset={resetSelection} onOpenOrder={onOrder} cartItem={cartItem} />
        {onAddresses && !locked ? <Action label={copy.address} onPress={onAddresses} /> : null}</> : null}
    </ScrollView>
    {!checkout ? <>
      <ProductDetailHeaderActions onBack={onBack} onShare={() => setShareVisible(true)} onFavorite={product.product ? favorite.toggle : undefined} saved={favorite.saved} favoriteBusy={favorite.busy} />
      <ProductDetailActions onStore={() => product.product ? setStoreVisible(true) : setNotice(detailCopy.storeUnavailable)} onSupport={() => setNotice(detailCopy.supportUnavailable)}
        onCart={() => setSpecifications("add")} cartDisabled={!product.product}
        onCustomize={() => { if (original.product?.customizable && onCustomize) onCustomize(original.product); else setNotice(detailCopy.customizeUnavailable); }}
        customizeDisabled={disabled || original.product?.customizable !== true || !onCustomize} onBuy={() => setSpecifications("buy")} buyDisabled={disabled || !product.quote} />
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
        onPress={() => { if (specifications === "buy") { setSpecifications(null); setCheckout(true); } else void product.add(); }} /></View>
    </ConsumerSheet>
    <ShareSheet target={{ kind: "private", title }} title={title} visible={shareVisible} onClose={() => setShareVisible(false)} />
    <ConsumerSheet title={detailCopy.unavailableTitle} visible={!!notice} onClose={() => setNotice("")}><Text style={styles.description}>{notice}</Text></ConsumerSheet>
    <AppModal visible={storeVisible} animationType="slide" onRequestClose={() => setStoreVisible(false)}>
      {storeVisible && product.product ? <PublicEntityDetailScreen entity={{ type: "store", id: product.product.context.storeId, title: product.product.product.storeName, subtitle: "", imageUrl: null, badge: "" }}
        backLabel={copy.backToProduct} onBack={() => setStoreVisible(false)} /> : null}
    </AppModal>
  </View>;
}
function Action({ label, accessibilityLabel, onPress, disabled = false, selected = false, primary = false }: { label: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; selected?: boolean; primary?: boolean }) {
  return <Pressable accessibilityLabel={accessibilityLabel ?? label} accessibilityRole="button" accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.action, selected && styles.selected, primary && styles.primary, (pressed || disabled) && styles.dim]}><Text style={[styles.body, primary && styles.inverse]}>{label}</Text></Pressable>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas }, content: { paddingBottom: spacing.lg },
  hero: { width: "100%", aspectRatio: 1, backgroundColor: colors.softFill }, placeholder: { alignItems: "center", justifyContent: "center" },
  summary: { padding: spacing.md, gap: spacing.xs, backgroundColor: colors.surface },
  card: { marginHorizontal: spacing.md, marginTop: spacing.sm, padding: spacing.md, gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radii.md },
  facts: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }, fact: { flex: 1, minWidth: 96, gap: spacing.xxs }, factLarge: { flexBasis: "100%" },
  strip: { marginTop: spacing.sm },
  title: { ...typography.title, color: colors.ink }, heading: { ...typography.heading, color: colors.ink }, body: { ...typography.body, color: colors.ink },
  meta: { ...typography.body, color: colors.muted }, description: { ...typography.body, color: colors.muted }, price: { ...typography.display, color: colors.ink },
  store: { flexDirection: "row", gap: spacing.xs, alignItems: "center", minHeight: touchTargets.minimum }, storeName: { ...typography.small, color: colors.muted, flexShrink: 1 },
  service: { flexDirection: "row", gap: spacing.md, minHeight: touchTargets.minimum, alignItems: "center" }, serviceValue: { ...typography.body, color: colors.ink, flex: 1 },
  specificationEntry: { flexDirection: "row", alignItems: "center", minHeight: 56 },
  specifications: { padding: spacing.md, gap: spacing.md }, specificationProduct: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  specificationProductLarge: { flexDirection: "column", alignItems: "flex-start" }, summaryCopyLarge: { flex: 0, alignSelf: "stretch" }, specificationPrice: { ...typography.title, color: colors.ink },
  summaryCopy: { flex: 1, minWidth: 0 }, thumbnail: { width: 84, height: 100, borderRadius: radii.sm, backgroundColor: colors.softFill },
  variants: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }, quantity: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: spacing.sm }, quantityButtons: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  sheetFooter: { padding: spacing.md }, action: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.strongLine, borderRadius: radii.sm },
  selected: { backgroundColor: colors.softFill, borderColor: colors.ink }, primary: { backgroundColor: colors.ink }, inverse: { color: colors.inverse }, dim: { opacity: 0.5 },
});
