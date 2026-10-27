import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { CommerceCartItem } from "../../shared/commerce/commerceTypes";
import { formatCommerceMoney } from "../../shared/commerce/commercePresentation";
import { cartCopy as copy } from "../../shared/messages/cart";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { CartSwipeRow } from "./CartSwipeRow";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";

export function CartProductRow({ item, open, locked, deleting, onReveal, onRemove, onQuantity }: {
  item: CommerceCartItem; open: boolean; locked: boolean; deleting: boolean;
  onReveal: (open: boolean) => void; onRemove: () => void; onQuantity: (quantity: number) => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const stacked = fontScale >= 1.5 || width < 360;
  const product = item.product, title = product?.name ?? copy.productUnavailable;
  return <CartSwipeRow title={title} open={open} disabled={locked} deleting={deleting} onReveal={onReveal} onRemove={onRemove}>
    {actions => <View style={styles.card}>
      <View style={styles.summary}>
        {product?.coverUrl ? <RemoteImage uri={product.coverUrl} label={title} usage="thumbnail" resizeMode="contain" style={styles.image} />
          : <View style={[styles.image, styles.placeholder]}><Text style={styles.placeholderText}>IDO</Text></View>}
        <View style={styles.details}>
          <Pressable {...actions} accessibilityRole="text" accessibilityLabel={title} onPress={open ? () => onReveal(false) : undefined} style={styles.titleTarget}>
            <Text numberOfLines={fontScale >= 1.5 ? undefined : 2} style={styles.name}>{title}</Text>
          </Pressable>
          <Text style={styles.meta}>{product?.variantName ?? (item.variantId ? copy.selected : copy.standard)}</Text>
          {!stacked ? <View style={styles.purchaseRow}>
            <Price product={product} />
            <Quantity item={item} title={title} locked={locked} onQuantity={onQuantity} />
          </View> : null}
        </View>
      </View>
      {stacked ? <View style={styles.purchaseRow}><Price product={product} /><Quantity item={item} title={title} locked={locked} onQuantity={onQuantity} /></View> : null}
    </View>}
  </CartSwipeRow>;
}
function Price({ product }: { product: CommerceCartItem["product"] }) {
  return <View style={styles.priceBlock}>
    {product ? <Text style={styles.reference}>{copy.referencePrice}</Text> : null}
    <Text style={styles.price}>{product ? formatCommerceMoney(product.basePrice, product.currency) : copy.priceUnavailable}</Text>
  </View>;
}
function Quantity({ item, title, locked, onQuantity }: { item: CommerceCartItem; title: string; locked: boolean; onQuantity: (quantity: number) => void }) {
  return <View style={styles.quantityControl}>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.less(title)} disabled={locked || item.quantity <= 1}
      accessibilityState={{ disabled: locked || item.quantity <= 1 }} onPress={() => onQuantity(item.quantity - 1)}
      style={({ pressed }) => [styles.quantityButton, (locked || item.quantity <= 1) && styles.disabled, pressed && styles.pressed]}><Text style={styles.quantityGlyph}>−</Text></Pressable>
    <Text accessibilityLabel={copy.quantity(item.quantity)} style={styles.quantityValue}>{item.quantity}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.more(title)} disabled={locked || item.quantity >= 99}
      accessibilityState={{ disabled: locked || item.quantity >= 99 }} onPress={() => onQuantity(item.quantity + 1)}
      style={({ pressed }) => [styles.quantityButton, (locked || item.quantity >= 99) && styles.disabled, pressed && styles.pressed]}><Text style={styles.quantityGlyph}>＋</Text></Pressable>
  </View>;
}
const styles = StyleSheet.create({
  card: { padding: spacing.sm, backgroundColor: colors.surface, gap: spacing.sm },
  summary: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  image: { width: 84, height: 104, borderRadius: radii.sm, backgroundColor: colors.softFill },
  placeholder: { alignItems: "center", justifyContent: "center" }, placeholderText: { ...typography.label, color: colors.quiet },
  details: { flex: 1, minWidth: 0 }, titleTarget: { minHeight: touchTargets.minimum, justifyContent: "center" },
  name: { ...typography.heading, color: colors.ink }, meta: { ...typography.small, color: colors.muted },
  purchaseRow: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", columnGap: spacing.xs, rowGap: spacing.sm, marginTop: spacing.xs },
  priceBlock: { flexShrink: 1 }, reference: { ...typography.caption, color: colors.muted }, price: { ...typography.heading, color: colors.ink },
  quantityControl: { flexDirection: "row", alignItems: "center", borderRadius: radii.xs, backgroundColor: colors.raisedSurface },
  quantityButton: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  quantityGlyph: { ...typography.heading, color: colors.ink }, quantityValue: { minWidth: 24, ...typography.label, color: colors.ink, textAlign: "center" },
  pressed: { opacity: 0.68 }, disabled: { opacity: 0.4 },
});
