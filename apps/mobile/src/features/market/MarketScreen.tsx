import { useState } from "react";
import { Image, Modal, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import type { ProductEntryKey } from "../../platform/navigation/contract";
import type { ConsumerRoute } from "../../shared/navigation/routes";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, shadows, spacing, typography } from "../../shared/theme/tokens";
import { SearchGlyph, SectionHeading } from "../../shared/ui/Primitives";

const copy = zhCN.entries.market;
const productImages = [
  require("../../../assets/ski-lava-ridge.webp"),
  require("../../../assets/trousers-frost-grey.webp"),
  require("../../../assets/architectural-coat-ivory.webp"),
  require("../../../assets/crescent-bag-smoke.webp"),
] as const;

const marketProducts = [
  { id: "lava", ...copy.products[0], type: "服装", category: 2, price: "¥1,280", image: productImages[0] },
  { id: "frost", ...copy.products[1], type: "服装", category: 3, price: "¥680", image: productImages[1] },
  { id: "coat", ...copy.products[2], type: "服装", category: 4, price: "¥1,680", image: productImages[2] },
  { id: "bag", ...copy.products[3], type: "鞋包", category: 2, price: "¥680", image: productImages[3] },
] as const;

const featuredImages = [
  require("../../../assets/ski-lava-ridge.webp"),
  require("../../../assets/ski-polar-glacier.webp"),
] as const;
const marketStores = [
  { id: "zdy", name: "Z.D.Y LAB 店铺", meta: "认证品牌店铺 · 上海", description: "围绕真实运动与城市机能建立可生产的定制模板，保留清晰结构与强动态辨识度。", image: featuredImages[0], stats: ["18", "12", "1.8万"] },
  { id: "snowline", name: "SNOWLINE® 授权店", meta: "官方 IP 授权 · 雪山系列", description: "提供雪山图形、标识和配色的授权定制范围；商品页会明确展示授权主体和可用边界。", image: featuredImages[1], stats: ["9", "6", "8.4千"] },
  { id: "urban", name: "NIGHT GRID 城市机能", meta: "合作设计品牌 · 城市系列", description: "以夜行反光、建筑网格和轻量机能面料构成城市通勤定制系列。", image: productImages[2], stats: ["14", "8", "6.2千"] },
] as const;

type MarketProduct = (typeof marketProducts)[number];
type MarketScreenProps = {
  cartCount: number;
  cartIds: readonly string[];
  savedIds: readonly string[];
  onAddToCart: (id: string) => void;
  onNavigate: (entry: ProductEntryKey) => void;
  onOpen: (route: ConsumerRoute) => void;
  onOpenProduct: (id: string) => void;
  onToggleSave: (id: string) => void;
};

export function MarketScreen({ cartCount, cartIds, savedIds, onAddToCart, onNavigate, onOpen, onOpenProduct, onToggleSave }: MarketScreenProps) {
  const [activeCategory, setActiveCategory] = useState(0);
  const [activeStyle, setActiveStyle] = useState(0);
  const [storeVisible, setStoreVisible] = useState(false);
  const [activeStore, setActiveStore] = useState<(typeof marketStores)[number]>(marketStores[0]);
  const [storeFollowed, setStoreFollowed] = useState(false);
  const [query, setQuery] = useState("");
  const [savedFeatures, setSavedFeatures] = useState<number[]>([]);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleProducts = marketProducts.filter((product) => {
    const matchesQuery = !normalizedQuery || `${product.name}${product.meta}${product.type}`.toLocaleLowerCase().includes(normalizedQuery);
    const matchesCategory = activeCategory === 0 || activeCategory === 1 || product.category === activeCategory;
    const matchesStyle = activeStyle === 0 || (activeStyle === 4 && product.type === "服装") || (activeStyle === 5 && product.type === "鞋包");
    return matchesQuery && matchesCategory && matchesStyle;
  });
  const resetFilters = () => { setQuery(""); setActiveCategory(0); setActiveStyle(0); };
  const toggleFeatureSave = (index: number) => setSavedFeatures((current) => current.includes(index) ? current.filter((item) => item !== index) : [...current, index]);
  const openStore = (store: (typeof marketStores)[number]) => { setActiveStore(store); setStoreVisible(true); };

  return (
    <>
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.headerRow}>
        <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
        <View style={styles.headerActions}>
          <Pressable accessibilityRole="button" accessibilityLabel="品牌店铺" onPress={() => openStore(marketStores[0])} style={styles.headerButton}>
            <Text style={styles.storeIcon}>⌂</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={`购物车，${cartCount} 件商品`} onPress={() => onOpen("cart")} style={styles.headerButton}>
            <View style={styles.bagHandle} />
            <View style={styles.bagBody} />
            {cartCount ? <View style={styles.cartBadge}><Text style={styles.cartBadgeText}>{cartCount}</Text></View> : null}
          </Pressable>
        </View>
      </View>

      <View accessibilityLabel={copy.search} style={styles.search}>
        <SearchGlyph />
        <TextInput
          accessibilityLabel={copy.search}
          autoCapitalize="none"
          onChangeText={setQuery}
          placeholder={copy.search}
          placeholderTextColor={colors.quiet}
          returnKeyType="search"
          style={styles.searchInput}
          value={query}
        />
        {query ? <Pressable accessibilityRole="button" accessibilityLabel="清除搜索" onPress={() => setQuery("")} style={styles.clearSearch}><Text style={styles.clearSearchText}>×</Text></Pressable> : null}
      </View>

      <View style={styles.sectionBlock}>
        <SectionHeading title={copy.featured} action={copy.daily} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.featuredRail}>
          {featuredImages.map((source, index) => (
            <View key={index} style={styles.featuredCard}>
              <Pressable accessibilityRole="button" accessibilityLabel={`使用${index === 0 ? "雪线跃迁" : "极昼冰川计划"}模板创作`} onPress={() => onNavigate("create")} style={StyleSheet.absoluteFill}>
              <Image source={source} resizeMode="cover" style={styles.featuredImage} />
              <View style={styles.featuredShade} />
              </Pressable>
              <View style={styles.featuredTop}>
                <Text style={styles.featuredIndex}>EDIT / 0{index + 1}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={savedFeatures.includes(index) ? "取消收藏" : "收藏模板"} onPress={() => toggleFeatureSave(index)} style={[styles.saveButton, savedFeatures.includes(index) && styles.saveButtonActive]}><Text style={[styles.saveIcon, savedFeatures.includes(index) && styles.saveIconActive]}>{savedFeatures.includes(index) ? "♥" : "♡"}</Text></Pressable>
              </View>
              <Pressable accessibilityRole="button" onPress={() => onNavigate("create")} style={styles.featuredBottom}>
                <Text style={styles.featuredTitle}>{index === 0 ? "雪线跃迁：极昼×熔岩" : "极昼冰川计划"}</Text>
                <Text style={styles.featuredMeta}>使用同款模板继续创作</Text>
              </Pressable>
            </View>
          ))}
        </ScrollView>
      </View>

      <View style={styles.sectionBlock}>
        <SectionHeading title="授权 IP 与品牌店铺" action="消费者可用" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.storeRail}>
          {marketStores.map((store) => <Pressable key={store.id} accessibilityRole="button" onPress={() => openStore(store)} style={styles.storeCard}><Image source={store.image} style={styles.storeCardImage} /><View style={styles.storeCardShade} /><View style={styles.storeCardBadge}><Text style={styles.storeCardBadgeText}>{store.id === "snowline" ? "IP 授权" : "品牌店铺"}</Text></View><View style={styles.storeCardCopy}><Text numberOfLines={1} style={styles.storeCardName}>{store.name}</Text><Text numberOfLines={1} style={styles.storeCardMeta}>{store.meta}</Text></View></Pressable>)}
        </ScrollView>
      </View>

      <Text style={styles.categoryTitle}>产品分类</Text>
      <View style={styles.categoryCard}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {copy.categories.map((item, index) => (
            <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: index === activeCategory }} onPress={() => setActiveCategory(index)} style={[styles.chip, index === activeCategory && styles.chipActive]}>
              <Text style={[styles.chipText, index === activeCategory && styles.chipTextActive]}>{item}</Text>
            </Pressable>
          ))}
        </ScrollView>
        <View style={styles.divider} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {copy.styles.map((item, index) => (
            <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: index === activeStyle }} onPress={() => setActiveStyle(index)} style={[styles.styleChip, index === activeStyle && styles.styleChipActive]}>
              <Text style={[styles.styleChipText, index === activeStyle && styles.styleChipTextActive]}>{item}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      <View style={styles.sectionBlock}>
        <SectionHeading title={copy.popular} action={visibleProducts.length === marketProducts.length ? "查看全部" : `${visibleProducts.length} 个结果`} />
        {visibleProducts.length ? <View style={styles.grid}>
          {visibleProducts.map((product) => (
            <MarketProductCard key={product.id} cartIds={cartIds} product={product} savedIds={savedIds} onAddToCart={onAddToCart} onCustomize={() => onNavigate("create")} onDetail={() => onOpenProduct(product.id)} onToggleSave={onToggleSave} />
          ))}
        </View> : <View style={styles.emptyState}><Text style={styles.emptyIcon}>⌕</Text><Text style={styles.emptyTitle}>没有找到匹配内容</Text><Text style={styles.emptyBody}>换个关键词，或清除当前分类和风格筛选。</Text><Pressable onPress={resetFilters} style={styles.resetButton}><Text style={styles.resetButtonText}>清除筛选</Text></Pressable></View>}
      </View>
    </ScrollView>
      <Modal animationType="slide" onRequestClose={() => setStoreVisible(false)} visible={storeVisible}>
        <SafeAreaView style={styles.storeSafeArea}>
        <ScrollView contentContainerStyle={styles.storeContent} showsVerticalScrollIndicator={false}>
          <View style={styles.storeHero}>
            <Image source={activeStore.image} style={styles.storeHeroImage} />
            <View style={styles.storeHeroShade} />
            <Pressable accessibilityRole="button" accessibilityLabel="关闭店铺" onPress={() => setStoreVisible(false)} style={styles.storeBack}><Text style={styles.storeBackText}>‹</Text></Pressable>
            <View style={styles.storeIdentity}><Image source={require("../../../assets/ido-auth-original.png")} style={styles.storeAvatar} /><View style={styles.storeCopy}><Text style={styles.storeName}>{activeStore.name}</Text><Text style={styles.storeMeta}>{activeStore.meta}</Text></View><Pressable onPress={() => setStoreFollowed((value) => !value)} style={styles.storeFollow}><Text style={styles.storeFollowText}>{storeFollowed ? "已关注" : "关注"}</Text></Pressable></View>
          </View>
          <View style={styles.storeBody}>
            <View style={styles.storeStats}>{[["在售商品", activeStore.stats[0]], ["创作模板", activeStore.stats[1]], ["粉丝", activeStore.stats[2]]].map(([label, value]) => <View key={label} style={styles.storeStat}><Text style={styles.storeStatValue}>{value}</Text><Text style={styles.storeStatLabel}>{label}</Text></View>)}</View>
            <Text style={styles.storeDescription}>{activeStore.description}</Text>
            <View style={styles.storeSection}><SectionHeading title="店铺精选" action="查看全部" /><View style={styles.grid}>{marketProducts.map((item) => <MarketProductCard key={`store-${item.id}`} cartIds={cartIds} product={item} savedIds={savedIds} onAddToCart={onAddToCart} onCustomize={() => { setStoreVisible(false); onNavigate("create"); }} onDetail={() => { setStoreVisible(false); onOpenProduct(item.id); }} onToggleSave={onToggleSave} />)}</View></View>
          </View>
        </ScrollView>
        </SafeAreaView>
      </Modal>
    </>
  );
}

function MarketProductCard({ product, cartIds, savedIds, onAddToCart, onCustomize, onDetail, onToggleSave }: { product: MarketProduct; cartIds: readonly string[]; savedIds: readonly string[]; onAddToCart: (id: string) => void; onCustomize: () => void; onDetail: () => void; onToggleSave: (id: string) => void }) {
  const saved = savedIds.includes(product.id);
  const inCart = cartIds.includes(product.id);
  return (
    <View style={styles.productCard}>
      <View style={styles.productImageWrap}>
        <Pressable accessibilityRole="button" accessibilityLabel={`查看${product.name}`} onPress={onDetail} style={StyleSheet.absoluteFill}>
          <Image source={product.image} resizeMode="cover" style={styles.productImage} />
          <View style={styles.productShade} />
          <View style={styles.productBadges}><Text style={styles.productBadge}>店铺</Text><Text style={styles.customBadge}>支持定制</Text></View>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={saved ? "取消收藏" : "收藏商品"} onPress={() => onToggleSave(product.id)} style={[styles.productSave, saved && styles.productSaveActive]}><Text style={[styles.productSaveText, saved && styles.productSaveTextActive]}>{saved ? "♥" : "♡"}</Text></Pressable>
      </View>
      <View style={styles.productFooter}>
        <Pressable accessibilityRole="button" onPress={onDetail}>
          <View style={styles.productTitleRow}><Text numberOfLines={1} style={styles.productName}>{product.name}</Text><Text style={styles.productPrice}>{product.price}</Text></View>
          <Text numberOfLines={1} style={styles.productMeta}>{product.type} · {product.meta}</Text>
        </Pressable>
        <View style={styles.productActions}>
          <Pressable accessibilityRole="button" accessibilityLabel={`${inCart ? "已加入购物车" : "加入购物车"}：${product.name}`} onPress={() => onAddToCart(product.id)} style={[styles.productCartAction, inCart && styles.productCartActionActive]}><Text style={[styles.productCartActionText, inCart && styles.productCartActionTextActive]}>{inCart ? "✓" : "▱"}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={onDetail} style={styles.productBuyAction}><Text style={styles.productBuyActionText}>选择规格</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={onCustomize} style={styles.productCustomizeAction}><Text style={styles.productCustomizeActionText}>定制同款</Text></Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: 12, paddingBottom: 20, backgroundColor: colors.canvas },
  storeSafeArea: { flex: 1, backgroundColor: colors.canvas },
  headerRow: { minHeight: 42, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { ...typography.title, color: colors.ink },
  headerActions: { flexDirection: "row", gap: 7 },
  headerButton: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center", ...shadows.card },
  storeIcon: { color: colors.ink, fontSize: 17, lineHeight: 20, fontWeight: "800" },
  bagHandle: { position: "absolute", top: 9, width: 8, height: 6, borderWidth: 1.5, borderBottomWidth: 0, borderColor: colors.ink, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  bagBody: { position: "absolute", top: 13, width: 15, height: 14, borderWidth: 1.5, borderColor: colors.ink, borderRadius: 3 },
  cartBadge: { position: "absolute", top: -2, right: -2, minWidth: 15, height: 15, borderRadius: 8, paddingHorizontal: 3, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  cartBadgeText: { color: colors.inverse, fontSize: 8, lineHeight: 10, fontWeight: "800" },
  search: { height: 40, marginTop: 7, borderRadius: 14, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 8 },
  searchInput: { flex: 1, minWidth: 0, paddingVertical: 0, ...typography.small, color: colors.ink },
  clearSearch: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  clearSearchText: { color: colors.secondaryInk, fontSize: 18, lineHeight: 20 },
  sectionBlock: { marginTop: 15 },
  featuredRail: { paddingTop: 8, gap: 9, paddingRight: 4 },
  featuredCard: { width: 270, height: 190, borderRadius: 20, overflow: "hidden", backgroundColor: colors.softFill, ...shadows.card },
  featuredImage: { width: "100%", height: "100%" },
  featuredShade: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(0,0,0,0.26)" },
  featuredTop: { position: "absolute", top: 11, left: 12, right: 11, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  featuredIndex: { ...typography.utility, color: "rgba(255,255,255,0.84)", fontWeight: "700" },
  saveButton: { width: 30, height: 30, borderRadius: 15, backgroundColor: "rgba(255,255,255,0.92)", alignItems: "center", justifyContent: "center" },
  saveButtonActive: { backgroundColor: colors.ink },
  saveIcon: { color: colors.ink, fontSize: 18, lineHeight: 20 },
  saveIconActive: { color: colors.inverse },
  featuredBottom: { position: "absolute", left: 13, right: 13, bottom: 12 },
  featuredTitle: { color: colors.inverse, fontSize: 20, lineHeight: 25, fontWeight: "900" },
  featuredMeta: { ...typography.small, color: "rgba(255,255,255,0.78)", marginTop: 2 },
  storeRail: { paddingTop: 8, gap: 9, paddingRight: 4 },
  storeCard: { width: 224, height: 130, borderRadius: 19, overflow: "hidden", backgroundColor: colors.ink, ...shadows.card },
  storeCardImage: { width: "100%", height: "100%" },
  storeCardShade: { ...StyleSheet.absoluteFill, backgroundColor: colors.imageShadeStrong },
  storeCardBadge: { position: "absolute", top: 10, left: 10, borderRadius: radii.pill, backgroundColor: colors.glass, paddingHorizontal: 8, paddingVertical: 4 },
  storeCardBadgeText: { ...typography.utility, color: colors.ink, fontWeight: "900" },
  storeCardCopy: { position: "absolute", left: 12, right: 12, bottom: 11 },
  storeCardName: { ...typography.heading, color: colors.inverse, fontWeight: "900" },
  storeCardMeta: { ...typography.utility, color: colors.inverseMuted, marginTop: 2 },
  categoryTitle: { ...typography.heading, color: colors.ink, marginTop: 17, marginBottom: 8 },
  categoryCard: { borderRadius: 18, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingVertical: 10, ...shadows.card },
  chipRow: { paddingHorizontal: 10, gap: 7 },
  chip: { minHeight: 30, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: 13, alignItems: "center", justifyContent: "center" },
  chipActive: { backgroundColor: colors.ink },
  chipText: { ...typography.small, color: colors.secondaryInk },
  chipTextActive: { color: colors.inverse, fontWeight: "700" },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: 9 },
  styleChip: { minHeight: 27, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, paddingHorizontal: 11, alignItems: "center", justifyContent: "center" },
  styleChipText: { ...typography.label, color: colors.muted },
  styleChipActive: { borderColor: colors.ink, backgroundColor: colors.ink },
  styleChipTextActive: { color: colors.inverse },
  grid: { marginTop: 8, flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 15 },
  productCard: { width: "48.4%", borderRadius: 20, overflow: "hidden", backgroundColor: colors.surface, ...shadows.card },
  productImageWrap: { height: 185, overflow: "hidden", backgroundColor: colors.softFill },
  productImage: { width: "100%", height: "100%" },
  productShade: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.08)" },
  productBadges: { position: "absolute", left: 9, top: 9, right: 45, flexDirection: "row", flexWrap: "wrap", gap: 4 },
  productBadge: { ...typography.utility, color: colors.secondaryInk, fontWeight: "900", borderRadius: radii.pill, backgroundColor: colors.glass, paddingHorizontal: 7, paddingVertical: 4 },
  customBadge: { ...typography.utility, color: colors.info, fontWeight: "900", borderRadius: radii.pill, backgroundColor: "rgba(239,246,255,0.94)", paddingHorizontal: 7, paddingVertical: 4 },
  productSave: { position: "absolute", top: 9, right: 9, width: 29, height: 29, borderRadius: 15, backgroundColor: "rgba(255,255,255,0.92)", alignItems: "center", justifyContent: "center" },
  productSaveActive: { backgroundColor: colors.ink },
  productSaveText: { color: colors.ink, fontSize: 17, lineHeight: 19 },
  productSaveTextActive: { color: colors.inverse },
  productFooter: { padding: 10 },
  productTitleRow: { flexDirection: "row", alignItems: "flex-start", gap: 5 },
  productName: { ...typography.small, color: colors.ink, fontWeight: "900", flex: 1 },
  productPrice: { ...typography.small, color: colors.teal, fontWeight: "900" },
  productMeta: { ...typography.utility, color: colors.muted, marginTop: 3 },
  productActions: { height: 34, flexDirection: "row", gap: 5, marginTop: 9 },
  productCartAction: { width: 32, borderRadius: 11, borderWidth: 1, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  productCartActionActive: { borderColor: "#99F6E4", backgroundColor: "#F0FDFA" },
  productCartActionText: { color: colors.secondaryInk, fontSize: 14 },
  productCartActionTextActive: { color: colors.teal },
  productBuyAction: { flex: 1, borderRadius: 11, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  productBuyActionText: { ...typography.utility, color: colors.inverse, fontWeight: "900" },
  productCustomizeAction: { flex: 1, borderRadius: 11, borderWidth: 1, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  productCustomizeActionText: { ...typography.utility, color: colors.secondaryInk, fontWeight: "900" },
  emptyState: { minHeight: 210, borderRadius: 22, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", padding: 24, marginTop: 8, ...shadows.card },
  emptyIcon: { fontSize: 28, color: colors.quiet },
  emptyTitle: { ...typography.heading, color: colors.ink, marginTop: 10 },
  emptyBody: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: 4 },
  resetButton: { minHeight: 38, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 18, alignItems: "center", justifyContent: "center", marginTop: 14 },
  resetButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  storeContent: { paddingBottom: 28, backgroundColor: colors.canvas },
  storeHero: { height: 270, backgroundColor: colors.ink },
  storeHeroImage: { width: "100%", height: "100%" },
  storeHeroShade: { ...StyleSheet.absoluteFill, backgroundColor: colors.imageShadeStrong },
  storeBack: { position: "absolute", top: 18, left: 16, width: 38, height: 38, borderRadius: 19, backgroundColor: colors.glass, alignItems: "center", justifyContent: "center" },
  storeBackText: { color: colors.ink, fontSize: 26, lineHeight: 29 },
  storeIdentity: { position: "absolute", left: 20, right: 20, bottom: 18, flexDirection: "row", alignItems: "center" },
  storeAvatar: { width: 62, height: 62, borderRadius: 20, borderWidth: 2, borderColor: colors.surface },
  storeCopy: { flex: 1, minWidth: 0, marginLeft: 11 },
  storeName: { fontSize: 21, lineHeight: 26, color: colors.inverse, fontWeight: "900" },
  storeMeta: { ...typography.small, color: colors.inverseMuted, marginTop: 2 },
  storeFollow: { minHeight: 38, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 16, alignItems: "center", justifyContent: "center" },
  storeFollowText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  storeBody: { padding: spacing.lg },
  storeStats: { minHeight: 72, borderRadius: 18, backgroundColor: colors.surface, flexDirection: "row", ...shadows.card },
  storeStat: { flex: 1, alignItems: "center", justifyContent: "center" },
  storeStatValue: { ...typography.heading, color: colors.ink },
  storeStatLabel: { ...typography.utility, color: colors.muted, marginTop: 3 },
  storeDescription: { ...typography.body, color: colors.muted, marginTop: 14 },
  storeSection: { marginTop: 18 },
});
