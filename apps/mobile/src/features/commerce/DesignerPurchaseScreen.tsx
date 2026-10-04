import { useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { ConfirmedDesign } from "../../shared/ai/agentClient/types.ts";
import type { DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";
import { confirmedProductCopy as copy } from "../../shared/messages/confirmedProduct.ts";
import { designerPurchaseCopy } from "../../shared/messages/designerPurchase.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { DesignerOrderPanel } from "./DesignerOrderPanel.tsx";
import { useDesignerProduct } from "./useDesignerProduct.ts";

export function DesignerPurchaseScreen({ binding, confirmed, onBack, onCart, onAddresses, onOrder, cartItem, preview, imageError, onImageError, onRetryImage }: {
  binding: string; confirmed: ConfirmedDesign; onBack: () => void; onCart?: () => void; onAddresses?: () => void; onOrder?: (id: string) => void;
  cartItem?: DesignerCartItem; preview?: string; imageError?: string | null; onImageError?: () => void; onRetryImage?: () => void;
}) {
  const product = useDesignerProduct(binding, confirmed, cartItem), [checkout, setCheckout] = useState(false), [locked, setLocked] = useState(false);
  const disabled = locked || product.cartUncertain || !product.active;
  const money = (value: number) => `¥${(value / 100).toFixed(2)}`;
  const resetSelection = () => { setLocked(false); setCheckout(false); product.retry(); };
  return <View style={styles.screen}>
    <DetailHeader title={checkout ? copy.checkout : copy.title} backLabel={copy.back} onBack={checkout && !locked ? () => setCheckout(false) : onBack} />
    <ScrollView contentContainerStyle={styles.content}>
      {preview ? <Image accessibilityLabel={copy.workTitle} source={{ uri: preview }} onError={onImageError} style={styles.hero} resizeMode="contain" /> : <View style={[styles.hero, styles.placeholder]}><Text style={styles.body}>{imageError ? copy.imageError : copy.workTitle}</Text></View>}
      {imageError && onRetryImage ? <Action label={copy.retryImage} onPress={onRetryImage} /> : null}
      <View style={styles.card}>
        <Text style={styles.meta}>{copy.saved}</Text>
        <Text accessibilityRole="header" style={styles.title}>{product.product?.product.name ?? copy.title}</Text>
        {product.product ? <Text style={styles.body}>{product.product.product.storeName}</Text> : null}
        {!product.product && !product.error ? <ActivityIndicator accessibilityLabel={copy.loading} /> : null}
        {product.error ? <><Text accessibilityRole="alert" style={styles.body}>{copy.failure}</Text><Action label={copy.retry} onPress={product.retry} /></> : null}
        {product.quote ? <View accessibilityLiveRegion="polite" style={styles.priceRow}><Text style={styles.price}>{money(product.quote.unitPriceMinor)}</Text><Text style={styles.body}>{copy.fee}</Text></View>
          : product.product ? <Text accessibilityLiveRegion="polite" style={styles.body}>{product.quoteError ? copy.quoteFailed : copy.priceLoading}</Text> : null}
        {product.product && !checkout ? <Action label={copy.refresh} onPress={product.refreshPrice} disabled={disabled} /> : null}
      </View>
      {product.product && !checkout ? <View style={styles.card}>
        <Text style={styles.heading}>{copy.variant}</Text>
        <View style={styles.variants}>{product.product.context.variants.length ? product.product.context.variants.map(item => <Action key={item.id} label={item.name} selected={product.variant === item.id} disabled={disabled} onPress={() => product.choose(item.id)} />) : <Text style={styles.body}>{designerPurchaseCopy.standard}</Text>}</View>
        <View style={styles.quantity}><Text style={styles.heading}>{copy.quantity}</Text><View style={styles.quantityButtons}>
          <Action label="−" accessibilityLabel={copy.less} disabled={disabled || product.quantity <= 1} onPress={() => product.changeQuantity(product.quantity - 1)} />
          <Text style={styles.body}>{product.quantity}</Text><Action label="+" accessibilityLabel={copy.more} disabled={disabled || product.quantity >= 99} onPress={() => product.changeQuantity(product.quantity + 1)} />
        </View></View>
      </View> : null}
      {product.quote ? <View style={styles.card}>
        <View style={styles.quantity}><Text style={styles.body}>{copy.shipping}</Text><Text style={styles.body}>{money(product.quote.shippingFeeMinor)}</Text></View>
        <View style={styles.quantity}><Text style={styles.heading}>{copy.total} · {product.quantity} 件</Text><Text style={styles.heading}>{money(product.quote.totalMinor)}</Text></View>
        <Text style={styles.body}>{product.quote.scope}</Text>
        {product.quote.delivery ? <><Text style={styles.heading}>{copy.delivery}</Text><Text style={styles.body}>{product.quote.delivery.minimumDays === null ? copy.noDays : `${product.quote.delivery.minimumDays}–${product.quote.delivery.maximumDays} ${copy.days}`} · {product.quote.delivery.shippingMethod}</Text></> : null}
        <Text style={styles.meta}>{designerPurchaseCopy.note}</Text>
      </View> : null}
      {product.product?.product.description ? <View style={styles.card}><Text style={styles.body}>{product.product.product.description}</Text></View> : null}
      {product.cartState === "error" ? <Text accessibilityRole="alert" style={styles.body}>{copy.addFailed}</Text> : null}
      {product.cartState === "rejected" ? <Text accessibilityRole="alert" style={styles.body}>{copy.cartRejected}</Text> : null}
      {product.cartState === "added" ? <Text accessibilityLiveRegion="polite" style={styles.body}>{copy.added}</Text> : null}
      {checkout ? <><DesignerOrderPanel autoLoad binding={binding} quote={product.quote} onLock={() => setLocked(true)} onReset={resetSelection} onOpenOrder={onOrder} cartItem={cartItem} />{onAddresses && !locked ? <Action label={copy.address} onPress={onAddresses} /> : null}</> : null}
    </ScrollView>
    {!checkout ? <View style={styles.footer}>
      {onCart ? <Action label={copy.cart} onPress={onCart} /> : null}
      <Action label={product.cartState === "adding" ? copy.adding : product.cartState === "added" ? copy.added : copy.add} disabled={!product.active || product.cartState === "adding" || product.cartState === "added" || !product.quote && !product.cartUncertain} onPress={() => void product.add()} />
      <Action label={copy.buy} primary disabled={disabled || !product.quote} onPress={() => setCheckout(true)} />
    </View> : null}
  </View>;
}
function Action({ label, accessibilityLabel, onPress, disabled = false, selected = false, primary = false }: { label: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; selected?: boolean; primary?: boolean }) {
  return <Pressable accessibilityLabel={accessibilityLabel ?? label} accessibilityRole="button" accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.action, selected && styles.selected, primary && styles.primary, (pressed || disabled) && styles.dim]}><Text style={[styles.body, primary && styles.inverse]}>{label}</Text></Pressable>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas }, content: { paddingBottom: spacing.lg, gap: spacing.md },
  hero: { width: "100%", aspectRatio: 1, backgroundColor: colors.softFill }, placeholder: { alignItems: "center", justifyContent: "center" },
  card: { marginHorizontal: spacing.md, padding: spacing.md, gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radii.md },
  title: { ...typography.title, color: colors.ink }, heading: { ...typography.heading, color: colors.ink }, body: { ...typography.body, color: colors.ink }, meta: { ...typography.small, color: colors.secondaryInk },
  price: { ...typography.title, color: colors.ink }, priceRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  variants: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }, quantity: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: spacing.sm }, quantityButtons: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  footer: { padding: spacing.sm, gap: spacing.sm, flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  action: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.strongLine, borderRadius: radii.sm },
  selected: { backgroundColor: colors.softFill, borderColor: colors.ink }, primary: { backgroundColor: colors.ink }, inverse: { color: colors.inverse }, dim: { opacity: 0.5 },
});
