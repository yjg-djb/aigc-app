import { Component, useState, type ReactNode } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import type { ProductEntryKey } from "../../platform/navigation/contract";
import { demoStores } from "../../shared/catalog/demoStores";
import type { PublicProduct } from "../../shared/catalog/publicCatalogTypes";
import type { ConsumerRoute } from "../../shared/navigation/routes";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { LocalPreviewNotice } from "../../shared/ui/LocalPreviewNotice";
import { SearchGlyph, SectionHeading } from "../../shared/ui/Primitives";
import { useMarketCatalog, type ConnectedMarketData, type MarketCatalogState } from "./useMarketCatalog";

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
type MarketProduct = (typeof marketProducts)[number];
type MarketScreenProps = {
  cartCount: number;
  cartIds: readonly string[];
  savedIds: readonly string[];
  onAddToCart: (id: string) => void;
  onNavigate: (entry: ProductEntryKey) => void;
  onOpen: (route: ConsumerRoute) => void;
  onOpenProduct: (id: string) => void;
  onOpenStore: (id: string) => void;
  onToggleSave: (id: string) => void;
};

export function MarketScreen({ cartCount, cartIds, savedIds, onAddToCart, onNavigate, onOpen, onOpenProduct, onOpenStore, onToggleSave }: MarketScreenProps) {
  const [activeCategory, setActiveCategory] = useState(0);
  const [activeStyle, setActiveStyle] = useState(0);
  const [query, setQuery] = useState("");
  const [savedFeatures, setSavedFeatures] = useState<number[]>([]);
  const connectedMarket = useMarketCatalog();
  if (connectedMarket.state.status !== "preview") {
    return <MarketFeatureBoundary onReset={connectedMarket.retry}><ConnectedMarketScreen state={connectedMarket.state} onOpenProduct={onOpenProduct} onRetry={connectedMarket.retry} /></MarketFeatureBoundary>;
  }
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleProducts = marketProducts.filter((product) => {
    const matchesQuery = !normalizedQuery || `${product.name}${product.meta}${product.type}`.toLocaleLowerCase().includes(normalizedQuery);
    const matchesCategory = activeCategory === 0 || activeCategory === 1 || product.category === activeCategory;
    const matchesStyle = activeStyle === 0 || (activeStyle === 4 && product.type === "服装") || (activeStyle === 5 && product.type === "鞋包");
    return matchesQuery && matchesCategory && matchesStyle;
  });
  const resetFilters = () => { setQuery(""); setActiveCategory(0); setActiveStyle(0); };
  const toggleFeatureSave = (index: number) => setSavedFeatures((current) => current.includes(index) ? current.filter((item) => item !== index) : [...current, index]);

  return (
    <>
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.headerRow}>
        <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
        <View style={styles.headerActions}>
          <Pressable accessibilityRole="button" accessibilityLabel="品牌店铺" onPress={() => onOpenStore("snowline")} style={({ pressed }) => [styles.storeActionButton, pressed && styles.pressed]}>
            <AppIcon color={colors.ink} name="chevron-right" size={22} />
          </Pressable>
          <Pressable accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityRole="button" accessibilityLabel={`本地购物车预览，${cartCount} 件商品`} onPress={() => onOpen("cart")} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}>
            <View style={styles.bagHandle} />
            <View style={styles.bagBody} />
            {cartCount ? <View style={styles.cartBadge}><Text style={styles.cartBadgeText}>{cartCount > 99 ? "99+" : cartCount}</Text></View> : null}
          </Pressable>
        </View>
      </View>

      <LocalPreviewNotice message={zhCN.boundaries.localMarket} style={styles.previewBoundary} />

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
        {query ? <Pressable accessibilityRole="button" accessibilityLabel="清除搜索" hitSlop={touchTargets.compactIconHitSlop} onPress={() => setQuery("")} style={({ pressed }) => [styles.clearSearch, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={16} /></Pressable> : null}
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
                <Pressable accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityRole="button" accessibilityLabel={savedFeatures.includes(index) ? "取消本地模板收藏" : "添加到本地模板收藏"} hitSlop={touchTargets.compactIconHitSlop} onPress={() => toggleFeatureSave(index)} style={({ pressed }) => [styles.saveButton, savedFeatures.includes(index) && styles.saveButtonActive, pressed && styles.pressed]}><AppIcon color={savedFeatures.includes(index) ? colors.inverse : colors.ink} filled={savedFeatures.includes(index)} name="bookmark" size={18} /></Pressable>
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
          {demoStores.map((store) => <Pressable key={store.id} accessibilityRole="button" onPress={() => onOpenStore(store.id)} style={styles.storeCard}><Image source={store.image} style={styles.storeCardImage} /><View style={styles.storeCardShade} /><View style={styles.storeCardBadge}><Text style={styles.storeCardBadgeText}>{store.id === "snowline" ? "IP 授权" : "品牌店铺"}</Text></View><View style={styles.storeCardCopy}><Text numberOfLines={1} style={styles.storeCardName}>{store.name}</Text><Text numberOfLines={1} style={styles.storeCardMeta}>{store.meta}</Text></View></Pressable>)}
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
        </View> : <View style={styles.emptyState}><SearchGlyph color={colors.muted} /><Text style={styles.emptyTitle}>没有找到匹配内容</Text><Text style={styles.emptyBody}>换个关键词，或清除当前分类和风格筛选。</Text><Pressable accessibilityRole="button" onPress={resetFilters} style={({ pressed }) => [styles.resetButton, pressed && styles.pressed]}><Text style={styles.resetButtonText}>清除筛选</Text></Pressable></View>}
      </View>
    </ScrollView>
    </>
  );
}

type ConnectedMarketState = Exclude<MarketCatalogState, { readonly status: "preview" }>;

class MarketFeatureBoundary extends Component<{
  readonly children: ReactNode;
  readonly onReset: () => void;
}, { readonly failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { readonly failed: true } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.error("market_render_failed", error);
  }

  private readonly reset = (): void => {
    this.setState({ failed: false });
    this.props.onReset();
  };

  render(): ReactNode {
    return this.state.failed
      ? <ScrollView contentContainerStyle={styles.content}><ConnectedMarketStateCard title="市场页面暂时无法显示" body="页面渲染遇到异常，请重新加载真实市场数据。" action="重新加载" onAction={this.reset} /></ScrollView>
      : this.props.children;
  }
}

function ConnectedMarketScreen({ state, onOpenProduct, onRetry }: {
  state: ConnectedMarketState;
  onOpenProduct: (id: string) => void;
  onRetry: () => void;
}) {
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLocaleLowerCase();

  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.headerRow}>
        <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
        <View accessibilityLabel="预发布真实数据，只读" style={styles.readOnlyPill}>
          <View style={styles.liveDot} />
          <Text style={styles.readOnlyPillText}>真实数据 · 只读</Text>
        </View>
      </View>

      <View accessibilityLabel={copy.search} style={styles.search}>
        <SearchGlyph />
        <TextInput
          accessibilityLabel={copy.search}
          autoCapitalize="none"
          editable={state.status === "content"}
          onChangeText={setQuery}
          placeholder={state.status === "content" ? copy.search : "等待市场数据加载"}
          placeholderTextColor={colors.quiet}
          returnKeyType="search"
          style={styles.searchInput}
          value={query}
        />
        {query ? <Pressable accessibilityRole="button" accessibilityLabel="清除搜索" hitSlop={touchTargets.compactIconHitSlop} onPress={() => setQuery("")} style={({ pressed }) => [styles.clearSearch, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={16} /></Pressable> : null}
      </View>

      {state.status === "loading"
        ? <ConnectedMarketStateCard title="正在连接预发布市场" body="正在核对服务版本和公开目录，请稍候。" busy />
        : state.status === "error"
          ? <ConnectedMarketStateCard title="市场数据暂时无法读取" body={state.error.message} action="重新加载" onAction={onRetry} />
          : state.status === "empty"
            ? <ConnectedMarketStateCard title="预发布市场暂未发布内容" body="连接和数据协议均正常；等待运营录入首批商品与市场栏目。" action="重新检查" onAction={onRetry} />
            : <ConnectedMarketContent data={state.data} normalizedQuery={normalizedQuery} onOpenProduct={onOpenProduct} onRetry={onRetry} />}
    </ScrollView>
  );
}

function ConnectedMarketStateCard({ title, body, action, busy = false, onAction }: {
  title: string;
  body: string;
  action?: string;
  busy?: boolean;
  onAction?: () => void;
}) {
  return (
    <View accessibilityLiveRegion="polite" accessibilityState={{ busy }} style={styles.networkState}>
      <View style={styles.networkStateMark}>{busy ? <ActivityIndicator color={colors.inverse} /> : <Text style={styles.networkStateMarkText}>IDO</Text>}</View>
      <Text style={styles.networkStateTitle}>{title}</Text>
      <Text style={styles.networkStateBody}>{body}</Text>
      {action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={styles.retryButton}><Text style={styles.retryButtonText}>{action}</Text></Pressable> : null}
    </View>
  );
}

function ConnectedMarketContent({ data, normalizedQuery, onOpenProduct, onRetry }: {
  data: ConnectedMarketData;
  normalizedQuery: string;
  onOpenProduct: (id: string) => void;
  onRetry: () => void;
}) {
  const experienceItems = data.experience.items.filter((item) => !normalizedQuery || `${item.title}${item.subtitle}`.toLocaleLowerCase().includes(normalizedQuery));
  const products = data.products.filter((product) => !normalizedQuery || `${product.name}${product.category}${product.description ?? ""}`.toLocaleLowerCase().includes(normalizedQuery));
  const resultCount = experienceItems.length + products.length;

  return (
    <>
      <View style={styles.liveStatusRow}>
        <Text style={styles.liveStatusText}>市场版本 {data.experience.version.number}</Text>
        <Text style={styles.liveStatusMeta}>{data.experience.version.label}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="刷新真实市场数据" onPress={onRetry} style={styles.liveRefresh}><Text style={styles.liveRefreshText}>刷新</Text></Pressable>
      </View>

      {experienceItems.length ? <View style={styles.sectionBlock}>
        <SectionHeading title="市场精选" action={`${experienceItems.length} 项`} />
        <View style={styles.liveExperienceGrid}>
          {experienceItems.map((item) => (
            <View key={item.id} style={styles.liveExperienceCard}>
              {item.assetUrl ? <Image source={{ uri: item.assetUrl }} resizeMode="cover" style={styles.liveExperienceImage} /> : <View style={styles.liveAssetPlaceholder}><Text style={styles.liveAssetPlaceholderText}>IDO</Text></View>}
              <View style={styles.liveExperienceShade} />
              <View style={styles.liveExperienceCopy}>
                <Text numberOfLines={1} style={styles.liveExperienceTitle}>{item.title}</Text>
                <Text numberOfLines={2} style={styles.liveExperienceSubtitle}>{item.subtitle}</Text>
              </View>
            </View>
          ))}
        </View>
      </View> : null}

      {products.length ? <View style={styles.sectionBlock}>
        <SectionHeading title="真实商品目录" action={`${products.length} 件`} />
        <View style={styles.grid}>
          {products.map((product) => <ConnectedProductCard key={product.id} product={product} onOpen={() => onOpenProduct(product.id)} />)}
        </View>
      </View> : null}

      {!resultCount ? <ConnectedMarketStateCard title="没有匹配结果" body="换一个关键词，或清除搜索内容后重试。" /> : null}
    </>
  );
}

function formatProductPrice(product: PublicProduct): string {
  const amount = Number.isInteger(product.basePrice) ? product.basePrice.toFixed(0) : product.basePrice.toFixed(2);
  return `${product.currency === "CNY" ? "¥" : `${product.currency} `}${amount}`;
}

function ConnectedProductCard({ product, onOpen }: { product: PublicProduct; onOpen: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`查看${product.name}只读详情`} onPress={onOpen} style={({ pressed }) => [styles.productCard, pressed && styles.pressed]}>
      <View style={styles.productImageWrap}>
        {product.coverUrl ? <Image source={{ uri: product.coverUrl }} resizeMode="cover" style={styles.productImage} /> : <View style={styles.liveAssetPlaceholder}><Text style={styles.liveAssetPlaceholderText}>IDO</Text></View>}
        <View style={styles.productBadges}><Text style={styles.productBadge}>{product.category}</Text>{product.customizable ? <Text style={styles.customBadge}>支持定制</Text> : null}</View>
      </View>
      <View style={styles.productFooter}>
        <View style={styles.productTitleRow}><Text numberOfLines={2} style={styles.productName}>{product.name}</Text><Text style={styles.productPrice}>{formatProductPrice(product)}</Text></View>
        <Text numberOfLines={2} style={styles.productMeta}>{product.description || `${product.deliveryDays.minimum}–${product.deliveryDays.maximum} 天交付`}</Text>
        <View style={styles.connectedReadOnlyAction}><Text style={styles.connectedReadOnlyActionText}>查看真实详情 · 购买待账号接入</Text></View>
      </View>
    </Pressable>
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
        <Pressable accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityRole="button" accessibilityLabel={saved ? "取消本地商品收藏" : "添加到本地商品收藏"} hitSlop={touchTargets.compactIconHitSlop} onPress={() => onToggleSave(product.id)} style={({ pressed }) => [styles.productSave, saved && styles.productSaveActive, pressed && styles.pressed]}><AppIcon color={saved ? colors.inverse : colors.ink} filled={saved} name="bookmark" size={18} /></Pressable>
      </View>
      <View style={styles.productFooter}>
        <Pressable accessibilityRole="button" onPress={onDetail} style={styles.productInfoAction}>
          <View style={styles.productTitleRow}><Text numberOfLines={1} style={styles.productName}>{product.name}</Text><Text style={styles.productPrice}>{product.price}</Text></View>
          <Text numberOfLines={1} style={styles.productMeta}>{product.type} · {product.meta}</Text>
        </Pressable>
        <View style={styles.productActions}>
          <Pressable accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityRole="button" accessibilityLabel={`${inCart ? "已在本地购物车预览" : "加入本地购物车预览"}：${product.name}`} onPress={() => onAddToCart(product.id)} style={({ pressed }) => [styles.productCartAction, inCart && styles.productCartActionActive, pressed && styles.pressed]}><AppIcon color={inCart ? colors.inverse : colors.ink} name={inCart ? "check" : "cart"} size={18} /></Pressable>
          <Pressable accessibilityRole="button" onPress={onDetail} style={styles.productBuyAction}><Text style={styles.productBuyActionText}>选择规格</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={onCustomize} style={styles.productCustomizeAction}><Text style={styles.productCustomizeActionText}>定制同款</Text></Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingTop: 12, paddingBottom: 20, backgroundColor: colors.canvas },
  headerRow: { minHeight: 42, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { ...typography.title, color: colors.ink },
  previewBoundary: { marginTop: spacing.sm },
  headerActions: { flexDirection: "row", gap: 7 },
  storeActionButton: { width: 58, height: 44, alignItems: "center", justifyContent: "center" },
  storeActionIcon: { width: 58, height: 44, resizeMode: "contain" },
  headerButton: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: touchTargets.minimum / 2, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center", ...shadows.card },
  bagHandle: { position: "absolute", top: 13, width: 8, height: 6, borderWidth: 1.5, borderBottomWidth: 0, borderColor: colors.ink, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  bagBody: { position: "absolute", top: 17, width: 15, height: 14, borderWidth: 1.5, borderColor: colors.ink, borderRadius: 3 },
  cartBadge: { position: "absolute", top: -2, right: -2, minWidth: 15, height: 15, borderRadius: 8, paddingHorizontal: 3, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  cartBadgeText: { color: colors.inverse, fontSize: 8, lineHeight: 10, fontWeight: "800" },
  search: { minHeight: touchTargets.minimum, marginTop: 7, borderRadius: 14, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 8 },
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
  chip: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: 13, alignItems: "center", justifyContent: "center" },
  chipActive: { backgroundColor: colors.ink },
  chipText: { ...typography.small, color: colors.secondaryInk },
  chipTextActive: { color: colors.inverse, fontWeight: "700" },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: 9 },
  styleChip: { minHeight: touchTargets.minimum, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, paddingHorizontal: 11, alignItems: "center", justifyContent: "center" },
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
  productInfoAction: { minHeight: touchTargets.minimum, justifyContent: "center" },
  productTitleRow: { flexDirection: "row", alignItems: "flex-start", gap: 5 },
  productName: { ...typography.small, color: colors.ink, fontWeight: "900", flex: 1 },
  productPrice: { ...typography.small, color: colors.teal, fontWeight: "900" },
  productMeta: { ...typography.utility, color: colors.muted, marginTop: 3 },
  productActions: { minHeight: touchTargets.minimum, flexDirection: "row", gap: 5, marginTop: 9 },
  productCartAction: { width: touchTargets.minimum, borderRadius: 11, borderWidth: 1, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  productCartActionActive: { borderColor: "#99F6E4", backgroundColor: "#F0FDFA" },
  productCartActionText: { color: colors.secondaryInk, fontSize: 14 },
  productCartActionTextActive: { color: colors.teal },
  productBuyAction: { flex: 1, borderRadius: 11, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  productBuyActionText: { ...typography.utility, color: colors.inverse, fontWeight: "900" },
  productCustomizeAction: { flex: 1, borderRadius: 11, borderWidth: 1, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  productCustomizeActionText: { ...typography.utility, color: colors.secondaryInk, fontWeight: "900" },
  emptyState: { minHeight: 210, borderRadius: 22, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", padding: 24, marginTop: 8, ...shadows.card },
  emptyIcon: { fontSize: 28, color: colors.muted },
  emptyTitle: { ...typography.heading, color: colors.ink, marginTop: 10 },
  emptyBody: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: 4 },
  resetButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 18, alignItems: "center", justifyContent: "center", marginTop: 14 },
  resetButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  readOnlyPill: { minHeight: 34, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: 11, flexDirection: "row", alignItems: "center", gap: 6 },
  readOnlyPillText: { ...typography.utility, color: colors.secondaryInk, fontWeight: "800" },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.teal },
  networkState: { minHeight: 280, borderRadius: 22, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", padding: 26, marginTop: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadows.card },
  networkStateMark: { width: 50, height: 50, borderRadius: 17, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  networkStateMarkText: { ...typography.utility, color: colors.inverse, fontWeight: "900", letterSpacing: 0.8 },
  networkStateTitle: { ...typography.heading, color: colors.ink, textAlign: "center", marginTop: 15 },
  networkStateBody: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: 6, maxWidth: 280 },
  retryButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 20, alignItems: "center", justifyContent: "center", marginTop: 16 },
  retryButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  liveStatusRow: { minHeight: touchTargets.minimum, marginTop: 12, borderRadius: 14, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingLeft: 12, flexDirection: "row", alignItems: "center", gap: 7 },
  liveStatusText: { ...typography.small, color: colors.ink, fontWeight: "900" },
  liveStatusMeta: { ...typography.utility, color: colors.muted, flex: 1 },
  liveRefresh: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  liveRefreshText: { ...typography.utility, color: colors.teal, fontWeight: "900" },
  liveExperienceGrid: { marginTop: 8, gap: 10 },
  liveExperienceCard: { minHeight: 150, borderRadius: 20, overflow: "hidden", backgroundColor: colors.softFill, ...shadows.card },
  liveExperienceImage: { width: "100%", height: 150 },
  liveExperienceShade: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.28)" },
  liveAssetPlaceholder: { flex: 1, minHeight: 150, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  liveAssetPlaceholderText: { ...typography.heading, color: colors.quiet, fontWeight: "900", letterSpacing: 1.5 },
  liveExperienceCopy: { position: "absolute", left: 14, right: 14, bottom: 13 },
  liveExperienceTitle: { ...typography.heading, color: colors.inverse, fontWeight: "900" },
  liveExperienceSubtitle: { ...typography.small, color: colors.inverseMuted, marginTop: 3 },
  connectedReadOnlyAction: { minHeight: touchTargets.minimum, borderRadius: 11, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, marginTop: 10 },
  connectedReadOnlyActionText: { ...typography.utility, color: colors.secondaryInk, textAlign: "center", fontWeight: "800" },
  pressed: { opacity: 0.62 },
});
