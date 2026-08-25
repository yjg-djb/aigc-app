import { useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { demoCatalog, type DemoProductId } from "../../shared/catalog/demoCatalog";
import { demoStores, type DemoStoreId } from "../../shared/catalog/demoStores";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { ProductRow } from "../../shared/ui/ProductRow";
import { ShareSheet } from "../../shared/ui/ShareSheet";

const copy = zhCN.entries.storeDetail;
const backIcon = require("../../../assets/store-back.png");
const shareIcon = require("../../../assets/store-share.png");

type StoreDetailScreenProps = {
  storeId: DemoStoreId;
  onBack: () => void;
  onOpenProduct: (productId: DemoProductId) => void;
};

export function StoreDetailScreen({ storeId, onBack, onOpenProduct }: StoreDetailScreenProps) {
  const { width } = useWindowDimensions();
  const [shareVisible, setShareVisible] = useState(false);
  const store = demoStores.find((item) => item.id === storeId) ?? demoStores[0];
  const horizontalPadding = width >= 430 ? spacing.lg : spacing.md;

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <Pressable accessibilityLabel="返回市场" accessibilityRole="button" hitSlop={touchTargets.compactIconHitSlop} onPress={onBack} style={({ pressed }) => [styles.heroAction, styles.backAction, pressed && styles.pressed]}><Image accessible={false} source={backIcon} style={styles.heroIcon} /></Pressable>
          <View style={styles.badge}><Text numberOfLines={1} style={styles.badgeText}>{store.badge}</Text></View>
          <Pressable accessibilityLabel="分享店铺" accessibilityRole="button" hitSlop={touchTargets.compactIconHitSlop} onPress={() => setShareVisible(true)} style={({ pressed }) => [styles.heroAction, styles.shareAction, pressed && styles.pressed]}><Image accessible={false} source={shareIcon} style={styles.heroIcon} /></Pressable>
          <View style={[styles.heroCopy, { left: horizontalPadding, right: horizontalPadding }]}><Text numberOfLines={1} style={styles.storeName}>{store.name}</Text><Text style={styles.storeMeta}>{store.meta}</Text></View>
        </View>
        <View style={{ paddingHorizontal: horizontalPadding }}>
          <View style={styles.introCard}><Text accessibilityRole="header" style={styles.introTitle}>{copy.intro}</Text><Text style={styles.introBody}>{store.description}</Text></View>
          <Text accessibilityRole="header" style={styles.sectionTitle}>{copy.featuredProducts}</Text>
          <View style={styles.products}>
            {store.productIds.map((productId) => {
              const product = demoCatalog[productId];
              return <ProductRow key={productId} image={product.image} meta="可定制 · 三层防水" onPress={() => onOpenProduct(productId)} price={product.price} title={product.title} />;
            })}
          </View>
        </View>
      </ScrollView>
      <ShareSheet onClose={() => setShareVisible(false)} title={store.name} visible={shareVisible} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { paddingBottom: spacing.xl },
  hero: { height: 216, backgroundColor: colors.ink },
  heroAction: { position: "absolute", top: 0, width: 44, height: 44, borderRadius: 22, backgroundColor: colors.inverseControl, alignItems: "center", justifyContent: "center" },
  backAction: { left: spacing.xs },
  shareAction: { right: spacing.xs },
  heroIcon: { width: 20, height: 20, resizeMode: "contain" },
  badge: { position: "absolute", top: 0, left: 64, minWidth: 108, height: 44, borderRadius: 22, backgroundColor: colors.surface, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  badgeText: { ...typography.small, color: colors.ink },
  heroCopy: { position: "absolute", bottom: 34 },
  storeName: { ...typography.title, color: colors.inverse },
  storeMeta: { ...typography.small, color: colors.inverseMuted, marginTop: spacing.xs },
  introCard: { minHeight: 132, borderRadius: radii.xl, backgroundColor: colors.surface, padding: 14, marginTop: 18 },
  introTitle: { ...typography.heading, color: colors.ink },
  introBody: { ...typography.body, color: colors.muted, marginTop: spacing.xs },
  sectionTitle: { ...typography.heading, color: colors.ink, marginTop: 20, marginBottom: 12 },
  products: { gap: 12 },
  pressed: { opacity: 0.62 },
});
