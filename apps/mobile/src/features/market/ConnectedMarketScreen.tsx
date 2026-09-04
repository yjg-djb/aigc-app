import { Component, useState, type ReactNode } from "react";
import { ActivityIndicator, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";

import type { MobileApiError } from "../../platform/network/apiError";
import type { PublicProductListItem } from "../../shared/catalog/publicCatalogTypes";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { SearchGlyph, SectionHeading } from "../../shared/ui/Primitives";
import { buildConnectedMarketRows, type ConnectedMarketRow, type MarketExperienceItem } from "./connectedMarketRows";
import type { ConnectedMarketData, MarketCatalogState } from "./useMarketCatalog";

const copy = zhCN.entries.market;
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

function ConnectedMarketContent({ state, loadingMoreProducts, productPageFailure, loadingMoreExperience, experiencePageFailure, maxLoaded, onLoadMoreProducts, onLoadMoreExperience, onOpenProduct, onRetry }: Props) {
  const [query,setQuery] = useState("");
  const viewport = useWindowDimensions();
  const data = state.status === "content" ? state.data : null;
  const singleColumn = viewport.fontScale >= 1.6 || viewport.width < 360;
  const rows = data ? buildConnectedMarketRows(data,query,singleColumn ? 1 : 2) : [];
  return <FlatList<ConnectedMarketRow>
    contentContainerStyle={styles.content}
    data={rows}
    extraData={`${state.status}:${query}:${singleColumn}:${loadingMoreExperience}:${experiencePageFailure?.code ?? "none"}:${loadingMoreProducts}:${productPageFailure?.code ?? "none"}`}
    keyboardDismissMode="on-drag"
    keyboardShouldPersistTaps="handled"
    keyExtractor={(row) => row.id}
    ListFooterComponent={data ? <ProductPagination
      failure={productPageFailure}
      loading={loadingMoreProducts}
      nextCursor={data.nextProductCursor}
      productCount={data.products.length}
      capped={data.productsCapped}
      maxLoaded={maxLoaded}
      onLoadMore={onLoadMoreProducts}
      onRestart={onRetry}
    /> : null}
    ListHeaderComponent={<MarketHeader
      data={data}
      query={query}
      state={state}
      onQueryChange={setQuery}
      onRetry={onRetry}
    />}
    renderItem={({ item }) => <ConnectedMarketRowView
      data={data!}
      experienceFailure={experiencePageFailure}
      experienceLoading={loadingMoreExperience}
      maxLoaded={maxLoaded}
      productColumns={singleColumn ? 1 : 2}
      row={item}
      onLoadMoreExperience={onLoadMoreExperience}
      onOpenProduct={onOpenProduct}
      onRestart={onRetry}
    />}
    showsVerticalScrollIndicator={false}
  />;
}

function MarketHeader({ state, data, query, onQueryChange, onRetry }: {
  readonly state: ConnectedMarketState;
  readonly data: ConnectedMarketData | null;
  readonly query: string;
  readonly onQueryChange: (value: string) => void;
  readonly onRetry: () => void;
}) {
  return <>
    <View style={styles.headerRow}>
      <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
      <View accessibilityLabel="预发布真实数据，只读" style={styles.readOnlyPill}><View style={styles.liveDot} /><Text style={styles.readOnlyPillText}>真实数据 · 只读</Text></View>
    </View>
    <View accessibilityLabel={copy.search} style={styles.search}>
      <SearchGlyph />
      <TextInput
        accessibilityHint="仅筛选当前已加载的市场栏目与商品"
        accessibilityLabel={copy.search}
        autoCapitalize="none"
        editable={state.status === "content"}
        onChangeText={onQueryChange}
        placeholder={state.status === "content" ? copy.search : "等待市场数据加载"}
        placeholderTextColor={colors.quiet}
        returnKeyType="search"
        style={styles.searchInput}
        value={query}
      />
      {query ? <Pressable accessibilityRole="button" accessibilityLabel="清除搜索" hitSlop={touchTargets.compactIconHitSlop} onPress={() => onQueryChange("")} style={({ pressed }) => [styles.clearSearch, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={16} /></Pressable> : null}
    </View>
    {state.status === "loading"
      ? <MarketStateCard title="正在连接预发布市场" body="正在核对服务版本和公开目录，请稍候。" busy />
      : state.status === "error"
        ? <MarketStateCard alert title="市场数据暂时无法读取" body={state.error.message} meta={failureMeta(state.error)} action="重新加载" onAction={onRetry} />
        : state.status === "empty"
          ? <MarketStateCard title="预发布市场暂未发布内容" body="连接和数据协议均正常；等待运营录入首批商品与市场栏目。" action="重新检查" onAction={onRetry} />
          : data ? <>
            <View style={styles.liveStatusRow}>
              <Text style={styles.liveStatusText}>市场版本 {data.experience.version.number}</Text>
              <Text style={styles.liveStatusMeta}>{data.experience.version.label}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="刷新真实市场数据" onPress={onRetry} style={({ pressed }) => [styles.liveRefresh, pressed && styles.pressed]}><Text style={styles.liveRefreshText}>刷新</Text></Pressable>
            </View>
            <Text selectable style={styles.presentationMeta}>匿名市场栏目 GET Request ID：{data.experiencePresentationEvidence.requestId}{data.experiencePresentationEvidence.traceId ? ` · Trace ID：${data.experiencePresentationEvidence.traceId}` : ""}</Text>
            <Text selectable style={styles.presentationMeta}>匿名商品目录 GET Request ID：{data.productPresentationEvidence.requestId}{data.productPresentationEvidence.traceId ? ` · Trace ID：${data.productPresentationEvidence.traceId}` : ""}</Text>
          </> : null}
  </>;
}

function ConnectedMarketRowView({ row, data, productColumns, experienceLoading, experienceFailure, maxLoaded, onLoadMoreExperience, onOpenProduct, onRestart }: {
  readonly row: ConnectedMarketRow;
  readonly data: ConnectedMarketData;
  readonly productColumns: 1 | 2;
  readonly experienceLoading: boolean;
  readonly experienceFailure: MobileApiError | null;
  readonly maxLoaded: number;
  readonly onLoadMoreExperience: () => void;
  readonly onOpenProduct: (id: string) => void;
  readonly onRestart: () => void;
}) {
  if (row.kind === "experience-heading") {
    return <View style={styles.sectionHeading}><SectionHeading title="市场精选" action={`当前显示 ${row.visibleCount} 项`} /><Text style={styles.loadedScope}>搜索与数量仅作用于已加载的 {data.experience.items.length} 个栏目。</Text></View>;
  }
  if (row.kind === "experience") return <ExperienceCard item={row.item} />;
  if (row.kind === "experience-pagination") {
    return <ExperiencePagination
      count={data.experience.items.length}
      failure={experienceFailure}
      loading={experienceLoading}
      nextCursor={data.experience.nextCursor}
      capped={data.experience.capped}
      maxLoaded={maxLoaded}
      onLoadMore={onLoadMoreExperience}
      onRestart={onRestart}
    />;
  }
  if (row.kind === "catalog-heading") {
    return <View style={styles.catalogHeading}>
      <SectionHeading title="真实商品目录" action={`当前显示 ${row.visibleCount} 件`} />
      <Text style={styles.loadedScope}>搜索与数量仅作用于已加载的 {data.products.length} 件商品；{data.productsCapped ? "设备已达到本次保留上限。" : data.nextProductCursor ? "服务端仍有更多记录。" : "已到达服务端目录末尾。"}</Text>
    </View>;
  }
  if (row.kind === "product-row") {
    return <View style={[styles.productRow,productColumns === 1 && styles.productRowSingle]}>{row.products.map(product => <ProductCard key={product.id} product={product} singleColumn={productColumns === 1} onOpen={() => onOpenProduct(product.id)} />)}</View>;
  }
  return <MarketStateCard
    title={row.filtered ? "没有匹配结果" : "真实市场暂时没有可展示内容"}
    body={row.filtered ? "搜索只覆盖当前已加载栏目与商品；可以清除关键词或继续读取后续页面。" : "连接和数据协议正常，等待运营发布市场栏目或商品。"}
  />;
}

function ExperienceCard({ item }: { readonly item: MarketExperienceItem }) {
  return <View style={styles.experienceCard}>
    {item.assetUrl ? <Image accessibilityLabel={`${item.title}市场图片`} source={{ uri:item.assetUrl }} resizeMode="cover" style={styles.experienceImage} /> : <View style={styles.assetPlaceholder}><Text style={styles.assetPlaceholderText}>IDO</Text></View>}
    <View style={styles.experienceShade} />
    <View style={styles.experienceCopy}><Text style={styles.experienceTitle}>{item.title}</Text><Text style={styles.experienceSubtitle}>{item.subtitle}</Text></View>
  </View>;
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
  return <View style={styles.pagination}>
    <Text accessibilityLiveRegion="polite" style={styles.loadedScope}>{capped ? `当前最多保留前 ${maxLoaded} 个市场栏目；刷新可获取最新发布排序。` : nextCursor ? `已加载 ${count} 个市场栏目，服务端仍有更多记录。` : `已读取全部 ${count} 个服务端市场栏目。`}</Text>
    {failure ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.pageFailure}>
      <Text accessibilityRole="header" style={styles.pageFailureTitle}>更多市场栏目读取失败</Text>
      <Text style={styles.pageFailureBody}>{failure.message}</Text>
      <Text selectable style={styles.pageFailureMeta}>错误代码：{failure.code}{failure.traceId ? ` · Trace ID：${failure.traceId}` : ""}</Text>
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
  return <View style={styles.pagination}>
    <Text accessibilityLiveRegion="polite" style={styles.loadedScope}>{capped ? `当前最多保留前 ${maxLoaded} 件商品；刷新可获取最新目录排序。` : nextCursor ? `已加载 ${productCount} 件商品，服务端仍有更多记录。` : `已读取全部 ${productCount} 件服务端商品。`}</Text>
    {failure ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.pageFailure}>
      <Text accessibilityRole="header" style={styles.pageFailureTitle}>更多商品读取失败</Text>
      <Text style={styles.pageFailureBody}>{failure.message}</Text>
      <Text selectable style={styles.pageFailureMeta}>错误代码：{failure.code}{failure.traceId ? ` · Trace ID：${failure.traceId}` : ""}</Text>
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
  return <Pressable accessibilityRole="button" accessibilityLabel={`查看${product.name}只读详情`} onPress={onOpen} style={({ pressed }) => [styles.productCard,singleColumn && styles.productCardSingle,pressed && styles.pressed]}>
    <View style={styles.productImageWrap}>
      {product.coverUrl ? <Image accessibilityLabel={`${product.name}商品图片`} source={{ uri:product.coverUrl }} resizeMode="cover" style={styles.productImage} /> : <View style={styles.assetPlaceholder}><Text style={styles.assetPlaceholderText}>IDO</Text></View>}
      <View style={styles.productBadges}><Text style={styles.productBadge}>{product.category}</Text>{product.customizable ? <Text style={styles.customBadge}>支持定制</Text> : null}</View>
    </View>
    <View style={styles.productFooter}>
      <View style={styles.productTitleRow}><Text style={styles.productName}>{product.name}</Text><Text style={styles.productPrice}>{formatProductPrice(product)}</Text></View>
      <Text style={styles.productMeta}>{product.description || `${product.deliveryDays.minimum}–${product.deliveryDays.maximum} 天交付`}</Text>
      <View style={styles.readOnlyAction}><Text style={styles.readOnlyActionText}>查看真实详情 · 购买待账号接入</Text></View>
    </View>
  </Pressable>;
}

function failureMeta(error: MobileApiError): string {
  return `错误代码：${error.code}${error.traceId ? ` · Trace ID：${error.traceId}` : ""}`;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal:spacing.lg,paddingTop:12,paddingBottom:20,backgroundColor:colors.canvas },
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
  productCard: { width:"48.4%",borderRadius:20,overflow:"hidden",backgroundColor:colors.surface,...shadows.card },
  productCardSingle: { width:"100%" },
  productImageWrap: { height:185,overflow:"hidden",backgroundColor:colors.softFill },
  productImage: { width:"100%",height:"100%" },
  productBadges: { position:"absolute",left:9,top:9,right:9,flexDirection:"row",flexWrap:"wrap",gap:4 },
  productBadge: { ...typography.utility,color:colors.secondaryInk,fontWeight:"900",borderRadius:radii.pill,backgroundColor:colors.glass,paddingHorizontal:7,paddingVertical:4 },
  customBadge: { ...typography.utility,color:colors.info,fontWeight:"900",borderRadius:radii.pill,backgroundColor:colors.infoSoft,paddingHorizontal:7,paddingVertical:4 },
  productFooter: { padding:10 },
  productTitleRow: { flexDirection:"row",flexWrap:"wrap",alignItems:"flex-start",gap:5 },
  productName: { ...typography.small,color:colors.ink,fontWeight:"900",flex:1,minWidth:88 },
  productPrice: { ...typography.small,color:colors.teal,fontWeight:"900" },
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
  networkState: { minHeight:280,borderRadius:22,backgroundColor:colors.surface,alignItems:"center",justifyContent:"center",padding:26,marginTop:16,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.line,...shadows.card },
  networkStateMark: { width:50,height:50,borderRadius:17,backgroundColor:colors.ink,alignItems:"center",justifyContent:"center" },
  networkStateMarkText: { ...typography.utility,color:colors.inverse,fontWeight:"900",letterSpacing:0.8 },
  networkStateTitle: { ...typography.heading,color:colors.ink,textAlign:"center",marginTop:15 },
  networkStateBody: { ...typography.small,color:colors.muted,textAlign:"center",marginTop:6,maxWidth:280 },
  networkStateMeta: { ...typography.utility,color:colors.muted,textAlign:"center",marginTop:spacing.xs },
  retryButton: { minHeight:touchTargets.minimum,borderRadius:radii.pill,backgroundColor:colors.ink,paddingHorizontal:20,alignItems:"center",justifyContent:"center",marginTop:16 },
  retryButtonText: { ...typography.small,color:colors.inverse,fontWeight:"900" },
  pressed: { opacity:0.62 },
});
