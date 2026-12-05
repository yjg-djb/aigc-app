import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { CommerceCartItem } from "../../shared/commerce/commerceTypes";
import { formatCommerceMoney } from "../../shared/commerce/commercePresentation";
import { cartCopy as copy } from "../../shared/messages/cart";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { CartSwipeRow } from "./CartSwipeRow";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";

const AFTER_SALES_NEGATION = /不支持|不适用|不享受|无七天|无7天|不可退|不退|只换不退|仅换不退|非质量问题不退/u;
const SEVEN_DAY_AFFIRMATIVE = /(?:^|[^\u4e00-\u9fa5])(?:支持|提供|享)?(?:七|7)\s*天无理由(?:退货|退换)?/u;

export function buildCartServiceTags(product: CommerceCartItem["product"]): readonly { readonly label: string; readonly tone: "green" | "neutral" }[] {
  if (!product) return [];
  const tags: { label: string; tone: "green" | "neutral" }[] = [];
  if (product.shippingFee === 0) tags.push({ label: copy.freeShipping, tone: "green" });
  const afterSales = product.afterSalesSummary?.trim();
  if (afterSales) {
    if (!AFTER_SALES_NEGATION.test(afterSales) && SEVEN_DAY_AFFIRMATIVE.test(afterSales)) {
      tags.push({ label: "七天无理由", tone: "neutral" });
    } else {
      tags.push({ label: afterSales, tone: "neutral" });
    }
  }
  if (product.customizable) tags.push({ label: copy.customizableTag, tone: "neutral" });
  return tags;
}

export function CartProductRow({ item, open, locked, deleting, selected = true, managing = false, embedded = false, onToggleSelect, onOpenProduct, onReveal, onRemove, onQuantity }: {
  item: CommerceCartItem; open: boolean; locked: boolean; deleting: boolean;
  selected?: boolean; managing?: boolean; embedded?: boolean;
  onToggleSelect?: () => void; onOpenProduct?: (productId: string) => void;
  onReveal: (open: boolean) => void; onRemove: () => void; onQuantity: (quantity: number) => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const stacked = fontScale >= 1.5 || width < 360;
  const product = item.product, title = product?.name ?? copy.productUnavailable;
  const specLabel = product?.variantName ?? (item.variantId ? copy.selected : copy.standard);
  const serviceTags = buildCartServiceTags(product);
  const openDetail = () => {
    if (open) { onReveal(false); return; }
    if (onOpenProduct) onOpenProduct(item.productId);
  };
  const thumbnail = product?.coverUrl
    ? <RemoteImage uri={product.coverUrl} label={title} usage="thumbnail" resizeMode="contain" style={styles.image} />
    : <View style={[styles.image, styles.placeholder]}><OutlineIcon name="package" size={24} color={colors.muted} /></View>;
  return <CartSwipeRow title={title} open={open} disabled={locked} deleting={deleting} onReveal={onReveal} onRemove={onRemove}>
    {actions => <View style={[styles.card, embedded && styles.cardEmbedded]}>
      <View style={styles.summary}>
        {onToggleSelect ? <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: selected, disabled: locked }}
          accessibilityLabel={selected ? copy.unselectItem(title) : copy.selectItem(title)}
          disabled={locked} hitSlop={touchTargets.compactIconHitSlop} onPress={onToggleSelect}
          style={({ pressed }) => [styles.checkTarget, locked && styles.disabled, pressed && styles.pressed]}>
          <View style={[styles.checkBox, selected && styles.checkBoxSelected]}>
            {selected ? <AppIcon name="check" size={12} color={colors.inverse} /> : null}
          </View>
        </Pressable> : null}
        {onOpenProduct ? <Pressable accessibilityRole="button" accessibilityLabel={copy.openProduct(title)} disabled={locked} onPress={openDetail}
          style={({ pressed }) => [pressed && styles.pressed]}>{thumbnail}</Pressable> : thumbnail}
        <View style={styles.details}>
          <View style={styles.titleRow}>
            <Pressable {...actions} accessibilityRole={onOpenProduct ? "button" : "text"} accessibilityLabel={title} onPress={open || onOpenProduct ? openDetail : undefined} style={styles.titleTarget}>
              <Text numberOfLines={fontScale >= 1.5 ? undefined : 2} style={styles.name}>{title}</Text>
            </Pressable>
            {managing ? <Pressable accessibilityRole="button" accessibilityLabel={copy.removeItem(title)} accessibilityState={{ busy: deleting, disabled: locked }}
              disabled={locked} hitSlop={touchTargets.compactIconHitSlop} onPress={onRemove}
              style={({ pressed }) => [styles.manageRemove, locked && styles.disabled, pressed && styles.pressed]}>
              <Text style={styles.manageRemoveText}>{deleting ? copy.removing : copy.remove}</Text>
            </Pressable> : null}
          </View>
          <View style={styles.specPill}>
            <Text numberOfLines={1} style={styles.specText}>{specLabel}</Text>
          </View>
          {serviceTags.length ? (
            <View style={styles.serviceTags}>
              {serviceTags.map(tag => (
                <View key={tag.label} style={[styles.serviceTag, tag.tone === "green" && styles.serviceTagGreen]}>
                  <Text numberOfLines={1} style={[styles.serviceTagText, tag.tone === "green" && styles.serviceTagTextGreen]}>{tag.label}</Text>
                </View>
              ))}
            </View>
          ) : null}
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
    <Text style={styles.price}>{product ? formatCommerceMoney(product.basePrice, product.currency) : copy.priceUnavailable}</Text>
  </View>;
}
function Quantity({ item, title, locked, onQuantity }: { item: CommerceCartItem; title: string; locked: boolean; onQuantity: (quantity: number) => void }) {
  return <View style={styles.quantityControl}>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.less(title)} disabled={locked || item.quantity <= 1}
      accessibilityState={{ disabled: locked || item.quantity <= 1 }} hitSlop={6} onPress={() => onQuantity(item.quantity - 1)}
      style={({ pressed }) => [styles.quantityButton, (locked || item.quantity <= 1) && styles.disabled, pressed && styles.pressed]}><Text style={styles.quantityGlyph}>−</Text></Pressable>
    <Text accessibilityLabel={copy.quantity(item.quantity)} style={styles.quantityValue}>{item.quantity}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.more(title)} disabled={locked || item.quantity >= 99}
      accessibilityState={{ disabled: locked || item.quantity >= 99 }} hitSlop={6} onPress={() => onQuantity(item.quantity + 1)}
      style={({ pressed }) => [styles.quantityButton, (locked || item.quantity >= 99) && styles.disabled, pressed && styles.pressed]}><Text style={styles.quantityGlyph}>＋</Text></Pressable>
  </View>;
}
const styles = StyleSheet.create({
  card: { padding: spacing.sm, backgroundColor: colors.surface, gap: spacing.sm },
  cardEmbedded: { paddingHorizontal: 0, paddingVertical: spacing.xs, backgroundColor: colors.surface },
  summary: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  checkTarget: { minWidth: 26, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  checkBox: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  checkBoxSelected: { backgroundColor: colors.ink, borderColor: colors.ink },
  image: { width: 84, height: 84, borderRadius: 12, backgroundColor: colors.softFill },
  placeholder: { alignItems: "center", justifyContent: "center" },
  details: { flex: 1, minWidth: 0, alignSelf: "flex-start", gap: 4 },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.xs },
  titleTarget: { flex: 1, minWidth: 0, justifyContent: "center" },
  manageRemove: { minHeight: 28, paddingHorizontal: spacing.sm, borderRadius: radii.pill, backgroundColor: colors.roseSoft, alignItems: "center", justifyContent: "center" },
  manageRemoveText: { ...typography.small, color: colors.rose, fontWeight: "700" },
  name: { ...typography.label, fontSize: 14, lineHeight: 19, color: colors.ink },
  specPill: { alignSelf: "flex-start", maxWidth: "100%", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: "#F4F5F7" },
  specText: { fontSize: 11, lineHeight: 15, color: colors.muted },
  serviceTags: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  serviceTag: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, borderWidth: StyleSheet.hairlineWidth, borderColor: "#E4E4E7", backgroundColor: "#F8F9FA" },
  serviceTagGreen: { borderColor: "#BBF7D0", backgroundColor: "#ECFDF5" },
  serviceTagText: { fontSize: 10, lineHeight: 13, fontWeight: "600", color: "#52525B" },
  serviceTagTextGreen: { color: "#059669" },
  purchaseRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", columnGap: spacing.xs, rowGap: spacing.xs, marginTop: 2 },
  priceBlock: { flexShrink: 1 }, price: { ...typography.heading, fontSize: 16, color: colors.ink },
  quantityControl: { flexDirection: "row", alignItems: "center", borderRadius: 8, backgroundColor: "#F4F5F7" },
  quantityButton: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  quantityGlyph: { fontSize: 15, fontWeight: "700", color: colors.ink }, quantityValue: { minWidth: 24, fontSize: 13, fontWeight: "700", color: colors.ink, textAlign: "center" },
  pressed: { opacity: 0.68 }, disabled: { opacity: 0.4 },
});
