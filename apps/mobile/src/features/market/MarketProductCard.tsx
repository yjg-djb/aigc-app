import type { ReactNode } from "react";
import { touchProduct } from "./usePublicProductDetail.ts";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, productCards, radii, typography, spacing } from "../../shared/theme/tokens";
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
/** badge (e.g. "新" for a followed store's new product) sits after the store name; absent by default. */
export function MarketProductCard({ name, imageUrl, storeName, price, customizable, width, onOpen, showStore = true, badge, productId }: {
  readonly name: string; readonly imageUrl: string | null; readonly storeName: string | null; readonly price: string; readonly showStore?: boolean; readonly badge?: string;
  readonly customizable: boolean; readonly width: number; readonly onOpen: () => void;
  /** When given, touching the card starts reading the product (loading plan B). */
  readonly productId?: string;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`查看${name}商品详情`} onPress={onOpen}
    onPressIn={productId ? () => touchProduct({ id: productId, name, coverUrl: imageUrl }) : undefined} style={({ pressed }) => [styles.productCard,{ width },pressed && styles.pressed]}>
    <View style={styles.productImageWrap}>
      {imageUrl ? <RemoteImage uri={imageUrl} label={`${name}商品图片`} usage="thumbnail" resizeMode="cover" style={styles.productImage} /> : <View testID="market-product-placeholder" style={styles.assetPlaceholder}><OutlineIcon name="package" size={28} color={colors.quiet} /></View>}
    </View>
    <View style={styles.productFooter}>
      <Text numberOfLines={2} style={styles.productName}>{name}</Text>
      {showStore ? <View style={styles.productStore}><FigmaIcon name="store-glyph" size={16} color={colors.muted} /><Text numberOfLines={1} style={styles.productStoreName}>{storeName || messages.storeUnavailable}</Text>{badge ? <Text style={styles.badge}>{badge}</Text> : null}</View> : null}
      <View style={styles.productTitleRow}><Text style={styles.productPrice}>{price}</Text>
        {customizable ? <View style={styles.customTag}><Text style={styles.customTagText}>{messages.customizable}</Text></View> : null}
      </View>
    </View>
  </Pressable>;
}

export function MarketProductRow({ single, children }: { readonly single: boolean; readonly children: ReactNode }) {
  return <View style={[styles.productRow, single && styles.productRowSingle]}>{children}</View>;
}

const styles = StyleSheet.create({
  badge: { ...typography.caption, color: colors.inverse, backgroundColor: colors.rose, borderRadius: radii.pill, overflow: "hidden", paddingHorizontal: spacing.xs, marginLeft: spacing.xxs },
  productRow: { flexDirection:"row",gap:productCards.gap,marginBottom:productCards.gap },
  productRowSingle: { flexDirection:"column" },
  productCard: { borderRadius:productCards.radius,overflow:"hidden",backgroundColor:colors.surface,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.line },
  productImageWrap: { aspectRatio:productCards.imageAspectRatio,overflow:"hidden",backgroundColor:colors.softFill },
  productImage: { width:"100%",height:"100%" },
  customTag: { marginLeft:"auto",flexShrink:0,paddingHorizontal:7,paddingVertical:2,borderRadius:6,backgroundColor:colors.tealSoft,borderWidth:StyleSheet.hairlineWidth,borderColor:"rgba(15,118,110,0.18)" },
  customTagText: { ...typography.caption,color:colors.teal,fontWeight:"700" },
  assetPlaceholder: { flex:1,minHeight:150,backgroundColor:colors.softFill,alignItems:"center",justifyContent:"center" },
  assetPlaceholderText: { ...typography.heading,color:colors.quiet,fontWeight:"900",letterSpacing:1.5 },
  productFooter: { padding:10 },
  productTitleRow: { flexDirection:"row",flexWrap:"wrap",alignItems:"center",justifyContent:"space-between",gap:5,marginTop:4 },
  productName: { ...typography.body,color:colors.ink,fontWeight:"700",flex:1,minWidth:88 },
  productPrice: { ...typography.heading,color:colors.ink,fontWeight:"700" },
  productStore: { flexDirection: "row", alignItems: "center", gap: spacing.xxs, marginTop: spacing.xxs },
  productStoreName: { ...typography.small, color: colors.muted, flex: 1, minWidth: 0 },
  pressed: { opacity:0.62 },
});
