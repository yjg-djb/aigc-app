import type { ReactNode } from "react";
import { touchProduct } from "./usePublicProductDetail.ts";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, productCards, typography, spacing } from "../../shared/theme/tokens";
import { FigmaIcon } from "../../shared/ui/FigmaIcon";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { marketMessages as messages } from "./marketMessages.ts";
import { formatMoney } from "../../shared/commerce/money.ts";

/** The market grid's price: the shared APP format (¥1,199). */
export function formatMarketPrice(amount: number, currency: string): string {
  return formatMoney(amount, currency);
}

/** The market's product card, shared with the store page so both grids look the same. */
/** showStore=false on a store's own page, where every card would repeat the same store name. */
/** badge (e.g. "新" for a followed store's new product) sits cleanly at top-left of the image; absent by default. */
export function MarketProductCard({ name, imageUrl, storeName, price, customizable, width, onOpen, showStore = true, badge, productId }: {
  readonly name: string; readonly imageUrl: string | null; readonly storeName: string | null; readonly price: string; readonly showStore?: boolean; readonly badge?: string;
  readonly customizable: boolean; readonly width: number; readonly onOpen: () => void;
  /** When given, touching the card starts reading the product (loading plan B). */
  readonly productId?: string;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`查看${name}商品详情`} onPress={onOpen}
    onPressIn={productId ? () => touchProduct({ id: productId, name, coverUrl: imageUrl }) : undefined} style={({ pressed }) => [styles.productCard, { width }, pressed && styles.pressed]}>
    <View style={styles.productImageWrap}>
      {imageUrl ? <RemoteImage uri={imageUrl} label={`${name}商品图片`} usage="thumbnail" resizeMode="cover" style={styles.productImage} /> : <View testID="market-product-placeholder" style={styles.assetPlaceholder}><OutlineIcon name="package" size={28} color={colors.quiet} /></View>}
      {badge ? <View style={styles.imageBadge}><Text style={styles.imageBadgeText}>{badge}</Text></View> : null}
    </View>
    <View style={styles.productFooter}>
      <View style={styles.productHead}>
        <Text numberOfLines={1} style={styles.productName}>{name}</Text>
        {showStore ? <View style={styles.productStore}><FigmaIcon name="store-glyph" size={12} color={colors.quiet} /><Text numberOfLines={1} style={styles.productStoreName}>{storeName || messages.storeUnavailable}</Text></View> : null}
      </View>
      <View style={styles.productTitleRow}>
        <Text numberOfLines={1} style={styles.productPrice}>{price}</Text>
        {customizable ? <View style={styles.customTag}><Text numberOfLines={1} style={styles.customTagText}>{messages.customizable}</Text></View> : null}
      </View>
    </View>
  </Pressable>;
}

export function MarketProductRow({ single, children }: { readonly single: boolean; readonly children: ReactNode }) {
  return <View style={[styles.productRow, single && styles.productRowSingle]}>{children}</View>;
}

const styles = StyleSheet.create({
  imageBadge: { position: "absolute", left: spacing.xs, top: spacing.xs, backgroundColor: colors.darkGlass, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  imageBadgeText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  productRow: { flexDirection: "row", alignItems: "stretch", gap: productCards.gap, marginBottom: productCards.gap },
  productRowSingle: { flexDirection: "column" },
  productCard: { borderRadius: productCards.radius, overflow: "hidden", backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  productImageWrap: { aspectRatio: productCards.imageAspectRatio, overflow: "hidden", backgroundColor: colors.softFill },
  productImage: { width: "100%", height: "100%" },
  customTag: { marginLeft: "auto", flexShrink: 0, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, backgroundColor: colors.softFill },
  customTagText: { ...typography.caption, color: colors.secondaryInk, fontWeight: "600" },
  assetPlaceholder: { flex: 1, minHeight: 150, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  productFooter: { flex: 1, justifyContent: "space-between", paddingHorizontal: 10, paddingVertical: 9 },
  productHead: { gap: 3 },
  productTitleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 5, marginTop: 6 },
  productName: { ...typography.body, fontSize: 14, lineHeight: 20, color: colors.ink, fontWeight: "700" },
  productPrice: { ...typography.heading, fontSize: 16, lineHeight: 22, color: colors.ink, fontWeight: "700", flexShrink: 1 },
  productStore: { flexDirection: "row", alignItems: "center", gap: 4 },
  productStoreName: { ...typography.caption, lineHeight: 16, color: colors.quiet, flex: 1, minWidth: 0 },
  pressed: { opacity: 0.62 },
});
