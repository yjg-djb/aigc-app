import { Component, useState, type ReactNode } from "react";
import { ActivityIndicator, FlatList, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect";
import type { MobileApiError } from "../../platform/network/apiError";
import type { PublicProductListItem } from "../../shared/catalog/publicCatalogTypes";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { FigmaIcon } from "../../shared/ui/FigmaIcon";
import { SearchGlyph } from "../../shared/ui/Primitives";
import { buildConnectedMarketRows, type ConnectedMarketRow } from "./connectedMarketRows";
import type { ConnectedMarketData, MarketCatalogState } from "./useMarketCatalog";
import { MarketCatalogSections } from "./MarketCatalogSections.tsx";
import { selectMarketPresentation, type MarketProductFilter } from "./marketPresentation.ts";
import { marketMessages as messages } from "./marketMessages.ts";

const copy = zhCN.entries.market;
type MarketSection = keyof typeof messages.sections;
type ConnectedMarketState = Exclude<MarketCatalogState, { readonly status: "preview" }>;

type Props = {
  readonly state: ConnectedMarketState;
  readonly loadingMoreProducts: boolean;
  readonly productPageFailure: MobileApiError | null;
  readonly loadingMoreExperience: boolean;
  readonly experiencePageFailure: MobileApiError | null;
  readonly maxLoaded: number;
  readonly onLoadMoreProducts: () => void;
  readonly onLoadMoreExperience: () => void;
  readonly onOpenProduct: (id: string) => void;
  readonly onRetry: () => void;
  readonly onOpenCart: () => void;
  readonly onOpenSearch: () => void;
};

export function ConnectedMarketScreen(props: Props) {
  return <MarketFeatureBoundary onReset={props.onRetry}><ConnectedMarketContent {...props} /></MarketFeatureBoundary>;
}

class MarketFeatureBoundary extends Component<{
  readonly children: ReactNode;
  readonly onReset: () => void;
}, { readonly failed: boolean }> {
  state = { failed:false };

  static getDerivedStateFromError(): { readonly failed: true } { return { failed:true }; }

  componentDidCatch(error: unknown): void { console.error("market_render_failed",error); }

  private readonly reset = (): void => {
    this.setState({ failed:false });
    this.props.onReset();
  };

  render(): ReactNode {
    return this.state.failed
      ? <ScrollView contentContainerStyle={styles.content}><MarketStateCard alert title="市场页面暂时无法显示" body="页面渲染遇到异常，请重新加载真实市场数据。" action="重新加载" onAction={this.reset} /></ScrollView>
      : this.props.children;
  }
}

function ConnectedMarketContent({ state, loadingMoreProducts, productPageFailure, loadingMoreExperience, experiencePageFailure, maxLoaded, onLoadMoreProducts, onLoadMoreExperience, onOpenProduct, onRetry, onOpenCart, onOpenSearch }: Props) {
  const [query,setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [filter, setFilter] = useState<MarketProductFilter>("all");
  const [section, setSection] = useState<MarketSection>("recommended");
  const session = useMobileSession();
  const requestLogin = useLoginRedirect();
  const selectSection = (next: MarketSection) => {
    if (next === "following" && session.status !== "authenticated" && requestLogin) { requestLogin(); return; }
    setSection(next);
  };
  const viewport = useWindowDimensions();
  const data = state.status === "content" || state.status === "empty" ? state.data : null;
  const presentation = selectMarketPresentation(data, query, category, filter);
  const singleColumn = viewport.fontScale >= 1.6 || viewport.width < 360;
  const rows = data ? buildConnectedMarketRows({ ...data, products: presentation.products }, "", singleColumn ? 1 : 2).filter(row => row.kind === "product-row") : [];
  return <FlatList<ConnectedMarketRow>
    contentContainerStyle={styles.content}
    data={section === "recommended" ? rows : []}
    extraData={`${state.status}:${query}:${category}:${filter}:${singleColumn}:${loadingMoreExperience}:${experiencePageFailure?.code ?? "none"}:${loadingMoreProducts}:${productPageFailure?.code ?? "none"}`}
    keyboardDismissMode="on-drag"
    keyboardShouldPersistTaps="handled"
    keyExtractor={(row) => row.id}
    ListFooterComponent={data && section === "recommended" ? <ProductPagination
      failure={productPageFailure}
      loading={loadingMoreProducts}
      nextCursor={data.nextProductCursor}
      productCount={data.products.length}
      capped={data.productsCapped}
      maxLoaded={maxLoaded}
      onLoadMore={onLoadMoreProducts}
      onRestart={onRetry}
    /> : null}
    ListHeaderComponent={<MarketHeader onOpenSearch={onOpenSearch} section={section} onSection={selectSection}
      data={data}
      query={query}
      state={state}
      onQueryChange={setQuery}
      onRetry={onRetry}
      presentation={presentation}
      category={category}
      filter={filter}
      onCategory={setCategory}
      onFilter={setFilter}
      onOpenProduct={onOpenProduct}
      onOpenCart={onOpenCart}
      experiencePagination={data ? <ExperiencePagination count={data.experience.items.length} nextCursor={data.experience.nextCursor} capped={data.experience.capped} maxLoaded={maxLoaded} loading={loadingMoreExperience} failure={experiencePageFailure} onLoadMore={onLoadMoreExperience} onRestart={onRetry} /> : null}
    />}
    renderItem={({ item }) => <ConnectedMarketRowView
      productColumns={singleColumn ? 1 : 2}
      row={item}
      onOpenProduct={onOpenProduct}
    />}
    showsVerticalScrollIndicator={false}
  />;
}

function MarketHeader({ onOpenSearch, section, onSection, state, data, query, onQueryChange, onRetry, presentation, category, filter, onCategory, onFilter, onOpenProduct, onOpenCart, experiencePagination }: {
  readonly onOpenSearch: () => void;
  readonly section: MarketSection; readonly onSection: (value: MarketSection) => void;
  readonly state: ConnectedMarketState; readonly data: ConnectedMarketData | null; readonly query: string;
  readonly onQueryChange: (value: string) => void; readonly onRetry: () => void;
  readonly presentation: ReturnType<typeof selectMarketPresentation>;
  readonly category: string | null; readonly filter: MarketProductFilter;
  readonly onCategory: (value: string | null) => void; readonly onFilter: (value: MarketProductFilter) => void;
  readonly onOpenProduct: (id: string) => void; readonly onOpenCart: () => void; readonly experiencePagination: ReactNode;
}) {
  const [details, setDetails] = useState(false);
  const [storesVisible, setStoresVisible] = useState(false);
  return <>
    <View style={styles.headerRow}>
      <View accessibilityRole="tablist" style={styles.topTabs}>{(["recommended", "following", "crowdfunding"] as const).map(value => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: section === value }} onPress={() => onSection(value)} style={styles.topTab}><Text style={[styles.topTabText, section === value && styles.topTabSelected]}>{messages.sections[value]}</Text>{section === value ? <View style={styles.topUnderline} /> : null}</Pressable>)}</View>
      <View style={styles.headerActions}>
        <Pressable accessibilityLabel={messages.stores} accessibilityRole="button" onPress={() => setStoresVisible(true)} style={styles.headerAction}><FigmaIcon name="store-glyph" size={24} /></Pressable>
        <Pressable accessibilityLabel={messages.cart} accessibilityRole="button" onPress={onOpenCart} style={styles.headerAction}><AppIcon name="cart" color={colors.ink} size={24} /></Pressable>
      </View>
    </View>
    {section !== "recommended" ? <MarketStateCard title={section === "following" ? messages.followingUnavailable : messages.crowdfundingUnavailable} body="" action={messages.backToRecommended} onAction={() => onSection("recommended")} /> : <>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.search} onPress={onOpenSearch} style={styles.search}><SearchGlyph /><Text style={styles.searchPlaceholder}>{copy.search}</Text></Pressable>
    {state.status === "loading" ? <MarketStateCard title={messages.loading} body="" busy /> : state.status === "error" ? <MarketStateCard alert title={messages.error} body={messages.errorBody} action={messages.retry} onAction={onRetry} /> : state.status === "empty" ? <MarketStateCard title={messages.empty} body={messages.emptyBody} action={messages.retry} onAction={onRetry} /> : null}
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoryChips}>
      {[null, ...presentation.categories].map(value => <Pressable key={value ?? "all"} accessibilityRole="button" accessibilityState={{ selected: category === value }} onPress={() => onCategory(value)} style={styles.categoryChip}><View style={[styles.categoryChipSurface, category === value && styles.categoryChipSelected]}><Text style={[styles.categoryChipText, category === value && styles.categoryChipTextSelected]}>{value ?? messages.all}</Text></View></Pressable>)}
    </ScrollView>
    {data && presentation.products.length === 0 ? <MarketStateCard title={query || category || filter !== "all" ? messages.searchEmpty : messages.empty} body={query || category || filter !== "all" ? messages.searchEmptyBody : messages.emptyBody} action={messages.reset} onAction={() => { onQueryChange(""); onCategory(null); onFilter("all"); }} /> : null}
    {!data ? <View style={styles.gridPlaceholder}><View style={styles.emptyProduct} /><View style={styles.emptyProduct} /></View> : null}
    {state.status === "error" ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: details }} onPress={() => setDetails(value => !value)} style={styles.connectionDetails}><Text style={styles.loadedScope}>{details ? messages.hideDetails : messages.details}</Text></Pressable> : null}
    {details ? <View style={styles.connectionPanel}>
      {state.status === "error" ? <Text selectable style={styles.presentationMeta}>{failureMeta(state.error)}</Text> : null}
      {data ? <><></><></></> : null}
      <Pressable accessibilityRole="button" onPress={onRetry} style={styles.headerAction}><Text style={styles.loadedScope}>{messages.refresh}</Text></Pressable>
    </View> : null}
    </>}
    <Modal transparent visible={storesVisible} animationType="none" onRequestClose={() => setStoresVisible(false)}><View style={styles.modalRoot}><Pressable accessibilityRole="button" accessibilityLabel={messages.close} onPress={() => setStoresVisible(false)} style={styles.modalScrim} /><View accessibilityViewIsModal style={styles.storeSheet}><View style={styles.headerRow}><Text style={styles.title}>{messages.brands}</Text><Pressable accessibilityRole="button" onPress={() => setStoresVisible(false)} style={styles.headerAction}><Text>{messages.close}</Text></Pressable></View><ScrollView><MarketCatalogSections presentation={presentation} ready={data !== null} category={category} filter={filter} onCategory={value => { onCategory(value); setStoresVisible(false); }} onFilter={value => { onFilter(value); setStoresVisible(false); }} onOpenProduct={id => { setStoresVisible(false); onOpenProduct(id); }} />{experiencePagination}</ScrollView></View></View></Modal>
  </>;
}

function ConnectedMarketRowView({ row, productColumns, onOpenProduct }: {
  readonly row: ConnectedMarketRow; readonly productColumns: 1 | 2; readonly onOpenProduct: (id: string) => void;
}) {
  if (row.kind !== "product-row") return null;
  return <View style={[styles.productRow, productColumns === 1 && styles.productRowSingle]}>{row.products.map(product => <ProductCard key={product.id} product={product} singleColumn={productColumns === 1} onOpen={() => onOpenProduct(product.id)} />)}</View>;
}

function ExperiencePagination({ count, nextCursor, capped, maxLoaded, loading, failure, onLoadMore, onRestart }: {
  readonly count: number;
  readonly nextCursor: string | null;
  readonly capped: boolean;
  readonly maxLoaded: number;
  readonly loading: boolean;
  readonly failure: MobileApiError | null;
  readonly onLoadMore: () => void;
  readonly onRestart: () => void;
}) {
  const restart = Boolean(failure && !failure.retryable);
  const [details, setDetails] = useState(false);
  return <View style={styles.pagination}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: details }} onPress={() => setDetails(value => !value)} style={styles.connectionDetails}><Text style={styles.loadedScope}>{details ? messages.hideDetails : messages.details}</Text></Pressable>
    {details ? <Text accessibilityLiveRegion="polite" style={styles.loadedScope}>{capped ? `当前最多保留前 ${maxLoaded} 个市场栏目；刷新可获取最新发布排序。` : nextCursor ? `已加载 ${count} 个市场栏目，服务端仍有更多记录。` : `已读取全部 ${count} 个服务端市场栏目。`}</Text> : null}
    {failure ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.pageFailure}>
      <Text accessibilityRole="header" style={styles.pageFailureTitle}>更多市场栏目读取失败</Text>
      <Text style={styles.pageFailureBody}>{messages.errorBody}</Text>
      {details ? <Text selectable style={styles.pageFailureMeta}>错误代码：{failure.code}{failure.traceId ? ` · Trace ID：${failure.traceId}` : ""}</Text> : null}
    </View> : null}
    {nextCursor ? <Pressable
      accessibilityHint={restart ? "丢弃当前版本游标并重新读取市场" : failure ? "使用同一个版本游标重试下一页" : "读取市场精选的下一页"}
      accessibilityLabel={loading ? "正在读取更多市场栏目" : restart ? "重新读取市场" : failure ? "重试读取更多市场栏目" : "读取更多市场栏目"}
      accessibilityRole="button"
      accessibilityState={{ busy:loading,disabled:loading }}
      disabled={loading}
      onPress={restart ? onRestart : onLoadMore}
      style={({ pressed }) => [styles.loadMore,loading && styles.disabled,pressed && !loading && styles.pressed]}
    >{loading ? <ActivityIndicator color={colors.inverse} /> : null}<Text style={styles.loadMoreText}>{loading ? "正在读取更多…" : restart ? "重新读取市场" : failure ? "重试读取更多" : "读取更多精选"}</Text></Pressable> : null}
  </View>;
}

function ProductPagination({ productCount, nextCursor, capped, maxLoaded, loading, failure, onLoadMore, onRestart }: {
  readonly productCount: number;
  readonly nextCursor: string | null;
  readonly capped: boolean;
  readonly maxLoaded: number;
  readonly loading: boolean;
  readonly failure: MobileApiError | null;
  readonly onLoadMore: () => void;
  readonly onRestart: () => void;
}) {
  const restart = Boolean(failure && !failure.retryable);
  const [details, setDetails] = useState(false);
  return <View style={styles.pagination}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: details }} onPress={() => setDetails(value => !value)} style={styles.connectionDetails}><Text style={styles.loadedScope}>{details ? messages.hideDetails : messages.details}</Text></Pressable>
    {details ? <Text accessibilityLiveRegion="polite" style={styles.loadedScope}>{capped ? `当前最多保留前 ${maxLoaded} 件商品；刷新可获取最新目录排序。` : nextCursor ? `已加载 ${productCount} 件商品，服务端仍有更多记录。` : `已读取全部 ${productCount} 件服务端商品。`}</Text> : null}
    {failure ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.pageFailure}>
      <Text accessibilityRole="header" style={styles.pageFailureTitle}>更多商品读取失败</Text>
      <Text style={styles.pageFailureBody}>{messages.errorBody}</Text>
      {details ? <Text selectable style={styles.pageFailureMeta}>错误代码：{failure.code}{failure.traceId ? ` · Trace ID：${failure.traceId}` : ""}</Text> : null}
    </View> : null}
    {nextCursor ? <Pressable
      accessibilityHint={restart ? "丢弃当前续页游标并重新读取商品目录" : failure ? "使用同一个服务端游标重试下一页" : "读取商品目录的下一页"}
      accessibilityLabel={loading ? "正在读取更多商品" : restart ? "重新读取商品目录" : failure ? "重试读取更多商品" : "读取更多商品"}
      accessibilityRole="button"
      accessibilityState={{ busy:loading,disabled:loading }}
      disabled={loading}
      onPress={restart ? onRestart : onLoadMore}
      style={({ pressed }) => [styles.loadMore, loading && styles.disabled, pressed && !loading && styles.pressed]}
    >{loading ? <ActivityIndicator color={colors.inverse} /> : null}<Text style={styles.loadMoreText}>{loading ? "正在读取更多…" : restart ? "重新读取目录" : failure ? "重试读取更多" : "读取更多"}</Text></Pressable> : null}
  </View>;
}

function MarketStateCard({ title, body, action, meta, alert = false, busy = false, onAction }: {
  readonly title: string;
  readonly body: string;
  readonly action?: string;
  readonly meta?: string;
  readonly alert?: boolean;
  readonly busy?: boolean;
  readonly onAction?: () => void;
}) {
  return <View accessibilityLiveRegion={alert ? "assertive" : "polite"} accessibilityRole={alert ? "alert" : undefined} accessibilityState={{ busy }} style={styles.networkState}>
    <View style={styles.networkStateMark}>{busy ? <ActivityIndicator color={colors.inverse} /> : <Text style={styles.networkStateMarkText}>IDO</Text>}</View>
    <Text style={styles.networkStateTitle}>{title}</Text><Text style={styles.networkStateBody}>{body}</Text>
    {meta ? <Text selectable style={styles.networkStateMeta}>{meta}</Text> : null}
    {action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}><Text style={styles.retryButtonText}>{action}</Text></Pressable> : null}
  </View>;
}

function formatProductPrice(product: PublicProductListItem): string {
  const amount = Number.isInteger(product.basePrice) ? product.basePrice.toFixed(0) : product.basePrice.toFixed(2);
  return `${product.currency === "CNY" ? "¥" : `${product.currency} `}${amount}`;
}

function ProductCard({ product,singleColumn,onOpen }: { readonly product: PublicProductListItem;readonly singleColumn: boolean;readonly onOpen: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`查看${product.name}商品详情`} onPress={onOpen} style={({ pressed }) => [styles.productCard,singleColumn && styles.productCardSingle,pressed && styles.pressed]}>
    <View style={styles.productImageWrap}>
      {product.coverUrl ? <Image accessibilityLabel={`${product.name}商品图片`} source={{ uri:product.coverUrl }} resizeMode="cover" style={styles.productImage} /> : <View style={styles.assetPlaceholder}><Text style={styles.assetPlaceholderText}>IDO</Text></View>}

    </View>
    <View style={styles.productFooter}>
      <Text numberOfLines={2} style={styles.productName}>{product.name}</Text>
      <Text numberOfLines={1} style={styles.productMeta}>{product.description || product.category}</Text>
      <View style={styles.productTitleRow}><Text style={styles.productPrice}>{formatProductPrice(product)}</Text><AppIcon name={product.customizable ? "plus" : "cart"} color={colors.muted} size={14} /></View>
    </View>
  </Pressable>;
}

function failureMeta(error: MobileApiError): string {
  return `错误代码：${error.code}${error.traceId ? ` · Trace ID：${error.traceId}` : ""}`;
}

const styles = StyleSheet.create({
  searchPlaceholder: { ...typography.body, color: colors.quiet, flex: 1 },
  topTabs: { flexDirection: "row", gap: spacing.xxs },
  topTab: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  topTabText: { ...typography.body, color: colors.muted },
  topTabSelected: { color: colors.ink, fontWeight: "700" },
  topUnderline: { position: "absolute", bottom: 4, height: 2, width: 24, backgroundColor: colors.ink },
  categoryChips: { gap: spacing.xxs, paddingVertical: 0 },
  categoryChip: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  categoryChipSurface: { paddingHorizontal: 12, paddingVertical: 5, alignItems: "center", justifyContent: "center", borderRadius: radii.sm },
  categoryChipSelected: { backgroundColor: colors.ink },
  categoryChipText: { ...typography.small, color: colors.muted },
  categoryChipTextSelected: { color: colors.inverse },
  headerActions: { flexDirection:"row",alignItems:"center" },
  headerAction: { minWidth:touchTargets.minimum,minHeight:touchTargets.minimum,alignItems:"center",justifyContent:"center" },
  gridPlaceholder: { flexDirection:"row",gap:spacing.sm,marginTop:spacing.md },
  emptyProduct: { flex:1,height:180,borderRadius:radii.lg,backgroundColor:colors.softFill },
  connectionDetails: { minHeight:touchTargets.minimum,alignItems:"center",justifyContent:"center" },
  connectionPanel: { padding:spacing.sm },
  modalRoot: { flex:1,justifyContent:"flex-end" },
  modalScrim: { ...StyleSheet.absoluteFill,backgroundColor:colors.scrim },
  storeSheet: { maxHeight:"80%",padding:spacing.lg,backgroundColor:colors.surface,borderTopLeftRadius:radii.xl,borderTopRightRadius:radii.xl },
  content: { paddingHorizontal:spacing.md,paddingTop:0,paddingBottom:20,backgroundColor:colors.canvas },
  headerRow: { minHeight:42,flexDirection:"row",alignItems:"center",justifyContent:"space-between" },
  title: { ...typography.title,color:colors.ink },
  readOnlyPill: { minHeight:34,borderRadius:radii.pill,backgroundColor:colors.surface,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.line,paddingHorizontal:11,flexDirection:"row",alignItems:"center",gap:6 },
  readOnlyPillText: { ...typography.utility,color:colors.secondaryInk,fontWeight:"800" },
  liveDot: { width:7,height:7,borderRadius:4,backgroundColor:colors.teal },
  search: { minHeight:touchTargets.minimum,marginTop:7,borderRadius:14,backgroundColor:colors.surface,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.line,paddingHorizontal:12,flexDirection:"row",alignItems:"center",gap:8 },
  searchInput: { flex:1,minWidth:0,paddingVertical:0,...typography.small,color:colors.ink },
  clearSearch: { width:28,height:28,borderRadius:14,backgroundColor:colors.softFill,alignItems:"center",justifyContent:"center" },
  liveStatusRow: { minHeight:touchTargets.minimum,marginTop:12,borderRadius:14,backgroundColor:colors.surface,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.line,paddingLeft:12,flexDirection:"row",alignItems:"center",gap:7 },
  liveStatusText: { ...typography.small,color:colors.ink,fontWeight:"900" },
  liveStatusMeta: { ...typography.utility,color:colors.muted,flex:1 },
  presentationMeta: { ...typography.utility,color:colors.muted,marginTop:spacing.xs },
  liveRefresh: { minWidth:touchTargets.minimum,minHeight:touchTargets.minimum,alignItems:"center",justifyContent:"center" },
  liveRefreshText: { ...typography.utility,color:colors.teal,fontWeight:"900" },
  sectionHeading: { marginTop:spacing.lg,marginBottom:spacing.xs },
  experienceCard: { minHeight:150,marginTop:spacing.sm,borderRadius:20,overflow:"hidden",backgroundColor:colors.softFill,...shadows.card },
  experienceImage: { width:"100%",height:150 },
  experienceShade: { ...StyleSheet.absoluteFill,backgroundColor:"rgba(0,0,0,0.28)" },
  experienceCopy: { position:"absolute",left:14,right:14,bottom:13 },
  experienceTitle: { ...typography.heading,color:colors.inverse,fontWeight:"900" },
  experienceSubtitle: { ...typography.small,color:colors.inverseMuted,marginTop:3 },
  assetPlaceholder: { flex:1,minHeight:150,backgroundColor:colors.softFill,alignItems:"center",justifyContent:"center" },
  assetPlaceholderText: { ...typography.heading,color:colors.quiet,fontWeight:"900",letterSpacing:1.5 },
  catalogHeading: { marginTop:spacing.lg,marginBottom:spacing.sm },
  productRow: { flexDirection:"row",justifyContent:"space-between",gap:spacing.sm,marginBottom:spacing.md },
  productRowSingle: { flexDirection:"column" },
  productCard: { width:"48.4%",borderRadius:18,overflow:"hidden",backgroundColor:colors.surface },
  productCardSingle: { width:"100%" },
  productImageWrap: { aspectRatio:1.02,overflow:"hidden",backgroundColor:colors.softFill },
  productImage: { width:"100%",height:"100%" },
  productBadges: { position:"absolute",left:9,top:9,right:9,flexDirection:"row",flexWrap:"wrap",gap:4 },
  productBadge: { ...typography.utility,color:colors.secondaryInk,fontWeight:"900",borderRadius:radii.pill,backgroundColor:colors.glass,paddingHorizontal:7,paddingVertical:4 },
  customBadge: { ...typography.utility,color:colors.info,fontWeight:"900",borderRadius:radii.pill,backgroundColor:colors.infoSoft,paddingHorizontal:7,paddingVertical:4 },
  productFooter: { padding:10 },
  productTitleRow: { flexDirection:"row",flexWrap:"wrap",alignItems:"center",justifyContent:"space-between",gap:5,marginTop:4 },
  productName: { ...typography.small,color:colors.ink,fontWeight:"900",flex:1,minWidth:88 },
  productPrice: { ...typography.heading,color:colors.ink,fontWeight:"700" },
  productMeta: { ...typography.utility,color:colors.muted,marginTop:3 },
  readOnlyAction: { minHeight:touchTargets.minimum,borderRadius:11,backgroundColor:colors.softFill,alignItems:"center",justifyContent:"center",paddingHorizontal:8,marginTop:10 },
  readOnlyActionText: { ...typography.utility,color:colors.secondaryInk,textAlign:"center",fontWeight:"800" },
  loadedScope: { ...typography.small,color:colors.muted,marginTop:spacing.xs },
  pagination: { paddingVertical:spacing.md,alignItems:"stretch" },
  pageFailure: { marginTop:spacing.sm,borderRadius:radii.md,backgroundColor:colors.roseSoft,padding:spacing.md },
  pageFailureTitle: { ...typography.label,color:colors.rose,fontWeight:"900" },
  pageFailureBody: { ...typography.small,color:colors.secondaryInk,marginTop:spacing.xxs },
  pageFailureMeta: { ...typography.utility,color:colors.muted,marginTop:spacing.xs },
  loadMore: { minHeight:touchTargets.minimum,marginTop:spacing.sm,borderRadius:radii.pill,backgroundColor:colors.ink,paddingHorizontal:spacing.lg,flexDirection:"row",gap:spacing.xs,alignItems:"center",justifyContent:"center" },
  loadMoreText: { ...typography.label,color:colors.inverse,fontWeight:"900" },
  disabled: { opacity:0.48 },
  networkState: { minHeight:100,borderRadius:22,backgroundColor:colors.surface,alignItems:"center",justifyContent:"center",padding:16,marginTop:16,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.line,...shadows.card },
  networkStateMark: { width:50,height:50,borderRadius:17,backgroundColor:colors.ink,alignItems:"center",justifyContent:"center" },
  networkStateMarkText: { ...typography.utility,color:colors.inverse,fontWeight:"900",letterSpacing:0.8 },
  networkStateTitle: { ...typography.heading,color:colors.ink,textAlign:"center",marginTop:15 },
  networkStateBody: { ...typography.small,color:colors.muted,textAlign:"center",marginTop:6,maxWidth:280 },
  networkStateMeta: { ...typography.utility,color:colors.muted,textAlign:"center",marginTop:spacing.xs },
  retryButton: { minHeight:touchTargets.minimum,borderRadius:radii.pill,backgroundColor:colors.ink,paddingHorizontal:20,alignItems:"center",justifyContent:"center",marginTop:16 },
  retryButtonText: { ...typography.small,color:colors.inverse,fontWeight:"900" },
  pressed: { opacity:0.62 },
});
