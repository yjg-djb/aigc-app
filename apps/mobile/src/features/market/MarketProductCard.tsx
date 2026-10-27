import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, productCards, radii, typography, spacing } from "../../shared/theme/tokens";
import { FigmaIcon } from "../../shared/ui/FigmaIcon";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { marketMessages as messages } from "./marketMessages.ts";

/** ¥1,199 / ¥1,199.50: thousands grouping without Intl, which Hermes may not fully provide. */
export function formatMarketPrice(amount: number, currency: string): string {
  const [whole, fraction] = (Number.isInteger(amount) ? amount.toFixed(0) : amount.toFixed(2)).split(".");
  const value = whole!.replace(/\B(?=(\d{3})+(?!\d))/gu, ",") + (fraction ? `.${fraction}` : "");
  return `${currency === "CNY" ? "¥" : `${currency} `}${value}`;
}

/** The market's product card, shared with the store page so both grids look the same. */
/** showStore=false on a store's own page, where every card would repeat the same store name. */
export function MarketProductCard({ name, imageUrl, storeName, price, customizable, width, onOpen, showStore = true }: {
  readonly name: string; readonly imageUrl: string | null; readonly storeName: string | null; readonly price: string; readonly showStore?: boolean;
  readonly customizable: boolean; readonly width: number; readonly onOpen: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`查看${name}商品详情`} onPress={onOpen} style={({ pressed }) => [styles.productCard,{ width },pressed && styles.pressed]}>
    <View style={styles.productImageWrap}>
      {imageUrl ? <RemoteImage uri={imageUrl} label={`${name}商品图片`} usage="thumbnail" resizeMode="cover" style={styles.productImage} /> : <View style={styles.assetPlaceholder}><Text style={styles.assetPlaceholderText}>IDO</Text></View>}
      {/* A label, not a control: the old "+" beside the price read as an add-to-cart button. */}
      {customizable ? <View style={styles.customTag}><Text style={styles.customTagText}>{messages.customizable}</Text></View> : null}
    </View>
    <View style={styles.productFooter}>
      <Text numberOfLines={2} style={styles.productName}>{name}</Text>
      {showStore ? <View style={styles.productStore}><FigmaIcon name="store-glyph" size={16} color={colors.muted} /><Text numberOfLines={1} style={styles.productStoreName}>{storeName || messages.storeUnavailable}</Text></View> : null}
      <View style={styles.productTitleRow}><Text style={styles.productPrice}>{price}</Text></View>
    </View>
  </Pressable>;
}

export function MarketProductRow({ single, children }: { readonly single: boolean; readonly children: ReactNode }) {
  return <View style={[styles.productRow, single && styles.productRowSingle]}>{children}</View>;
}

const styles = StyleSheet.create({
  productRow: { flexDirection:"row",gap:productCards.gap,marginBottom:productCards.gap },
  productRowSingle: { flexDirection:"column" },
  productCard: { borderRadius:productCards.radius,overflow:"hidden",backgroundColor:colors.surface },
  productImageWrap: { aspectRatio:productCards.imageAspectRatio,overflow:"hidden",backgroundColor:colors.softFill },
  productImage: { width:"100%",height:"100%" },
  customTag: { position:"absolute",top:spacing.xs,left:spacing.xs,paddingHorizontal:spacing.xs,paddingVertical:2,borderRadius:radii.sm,backgroundColor:colors.ink },
  customTagText: { ...typography.caption,color:colors.inverse },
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
