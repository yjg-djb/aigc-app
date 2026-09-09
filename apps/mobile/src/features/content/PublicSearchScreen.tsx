import { SearchInputOptions } from "./SearchInputOptions";
import { useState } from "react";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { SearchLandingPanel, type SearchVisit } from "./SearchLandingPanel.tsx";
import { ActivityIndicator, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import type { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicCatalogSearchType, PublicSearchResult } from "../../shared/catalog/publicCatalogTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { FigmaIcon } from "../../shared/ui/FigmaIcon.tsx";
import { PublicEntityDetailScreen } from "./PublicEntityDetailScreen.tsx";
import { SearchGlyph } from "../../shared/ui/Primitives.tsx";
import type { PublicSearchViewPage } from "./publicSearchPagination.ts";
import { usePublicSearch } from "./usePublicSearch.ts";

type Props = {
  readonly onBack: () => void;
  readonly onOpenContent: (contentId: string) => void;
  readonly onOpenProduct: (productId: string) => void;
};

const filters: readonly { readonly label: string; readonly type: PublicCatalogSearchType }[] = [
  { label: "全部", type: "all" },
  { label: "作品", type: "content" },
  { label: "商品", type: "product" },
  { label: "店铺", type: "store" },
  { label: "创作者", type: "creator" },
];


export function PublicSearchScreen({ onBack, onOpenContent, onOpenProduct }: Props) {
  const [entity, setEntity] = useState<PublicSearchResult | null>(null);
  const [visits, setVisits] = useState<readonly SearchVisit[]>([]);
  const [history, setHistory] = useState<readonly string[]>([]);
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [type, setType] = useState<PublicCatalogSearchType>("all");
  const search = usePublicSearch(submittedQuery, type);

  const submit = (value = query) => {
    const normalized = value.normalize("NFKC").replace(/\s+/gu, " ").trim();
    setQuery(normalized);
    setSubmittedQuery(normalized);
    if (normalized) setHistory((current) => [normalized, ...current.filter((item) => item !== normalized)].slice(0, 10));
  };

  const clear = () => {
    setQuery("");
    setSubmittedQuery("");
  };
  const page = search.state.status === "content" ? search.state.data : null;
  const rememberVisit = (visit: SearchVisit) => setVisits(current => [visit, ...current.filter(item => item.type !== visit.type || item.id !== visit.id)].slice(0, 20));
  const recordResult = (item: PublicSearchResult) => rememberVisit({ type: item.type, id: item.contentId ?? item.target.resourceId, title: item.title, imageUrl: item.imageUrl, entity: item.type === "creator" || item.type === "store" ? item : undefined });
  const openVisit = (visit: SearchVisit) => {
    rememberVisit(visit);
    if (visit.type === "content") onOpenContent(visit.id);
    else if (visit.type === "product") onOpenProduct(visit.id);
    else if (visit.entity) setEntity(visit.entity);
  };
  const openRecommendation = (content: PublicContent) => {
    rememberVisit({ type: "content", id: content.id, title: content.title, imageUrl: content.coverUrl });
    onOpenContent(content.id);
  };


  if (entity) return <PublicEntityDetailScreen entity={entity} onBack={() => setEntity(null)} onOpenContent={onOpenContent} onOpenProduct={onOpenProduct} />;
  return (
    <View style={[styles.screen, search.state.status === "idle" && styles.idleScreen]}>
      {search.state.status !== "idle" ? <DetailHeader backLabel="首页" title="搜索" subtitle="查找作品、商品、店铺和创作者" onBack={onBack} /> : null}
      <FlatList<PublicSearchResult>
        contentContainerStyle={styles.content}
        data={page?.items ?? []}
        extraData={`${search.state.status}:${search.loadingMore}:${search.pageFailure?.code ?? "none"}`}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item) => `${item.type}:${item.id}`}
        ListEmptyComponent={search.state.status === "loading"
          ? <SearchState busy title="正在搜索…" body="" />
          : search.state.status === "error"
            ? <SearchState alert title="搜索暂时不可用" body={search.state.error.message} meta={errorMeta(search.state.error)} action="重新搜索" onAction={search.retry} />
            : search.state.status === "empty"
              ? <SearchState title="没有找到相关结果" body="换一个关键词，或切换为“全部”后再试。" action="清空搜索" onAction={clear} />
              : null}
        ListFooterComponent={page ? <SearchPagination
          failure={search.pageFailure}
          loading={search.loadingMore}
          nextCursor={page.nextCursor}
          capped={page.capped}
          maxLoaded={search.maxLoaded}
          onLoadMore={search.loadMore}
          onRestart={search.retry}
        /> : null}
        ListHeaderComponent={<SearchHeader
          onBack={onBack}
          history={history}
          visits={visits}
          onClearVisits={() => setVisits([])}
          onOpenVisit={openVisit}
          onOpenRecommendation={openRecommendation}
          onClearHistory={() => setHistory([])}
          onRemoveHistory={(value) => setHistory((current) => current.filter((item) => item !== value))}
          page={page}
          query={query}
          state={search.state.status}
          submittedQuery={submittedQuery}
          type={type}
          onClear={clear}
          onQueryChange={(value) => {
            setQuery(value);
            if (value.normalize("NFKC").replace(/\s+/gu, " ").trim() !== submittedQuery) setSubmittedQuery("");
          }}
          onSubmit={submit}
          onTypeChange={setType}
        />}
        renderItem={({ item }) => <PublicSearchResultCard item={item} onOpenContent={onOpenContent} onOpenProduct={onOpenProduct} onOpenEntity={setEntity} onOpenResult={() => recordResult(item)} />}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

function SearchHeader({ visits, onClearVisits, onOpenVisit, onOpenRecommendation, page, query, submittedQuery, type, state, history, onClearHistory, onRemoveHistory, onClear, onQueryChange, onSubmit, onTypeChange, onBack }: {
  readonly onBack: () => void;
  readonly history: readonly string[];
  readonly visits: readonly SearchVisit[];
  readonly onClearVisits: () => void;
  readonly onOpenVisit: (visit: SearchVisit) => void;
  readonly onOpenRecommendation: (content: PublicContent) => void;
  readonly onClearHistory: () => void;
  readonly onRemoveHistory: (value: string) => void;
  readonly page: PublicSearchViewPage | null;
  readonly query: string;
  readonly submittedQuery: string;
  readonly type: PublicCatalogSearchType;
  readonly state: ReturnType<typeof usePublicSearch>["state"]["status"];
  readonly onClear: () => void;
  readonly onQueryChange: (value: string) => void;
  readonly onSubmit: (value?: string) => void;
  readonly onTypeChange: (value: PublicCatalogSearchType) => void;
}) {
  const dark = state === "idle";
  return <>
    <View style={styles.searchRow}>
    {dark ? <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={onBack} style={styles.headerBack}><AppIcon name="back" size={20} color={colors.inverse} /></Pressable> : null}
    <View style={[styles.searchBox, styles.searchBoxFlex, dark && styles.searchBoxDark]}>
      <FigmaIcon name="search" size={20} color={dark ? colors.inverseMuted : colors.muted} />
      <TextInput
        accessibilityHint="输入完成后使用键盘搜索按钮提交"
        accessibilityLabel="搜索作品、商品、店铺或创作者"
        autoCapitalize="none"
        autoFocus
        maxLength={80}
        onChangeText={onQueryChange}
        onSubmitEditing={() => onSubmit()}
        placeholder="搜索作品、商品、店铺或创作者"
        placeholderTextColor={dark ? colors.inverseQuiet : colors.quiet}
        returnKeyType="search"
        style={[styles.searchInput, dark && styles.lightText]}
        value={query}
      />

      {query ? <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" hitSlop={touchTargets.compactIconHitSlop} onPress={onClear} style={({ pressed }) => [styles.clearButton, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={16} /></Pressable> : null}
    </View>
    {dark ? <Pressable accessibilityRole="button" accessibilityLabel="搜索" onPress={() => onSubmit()} style={styles.submitSearch}><Text style={styles.lightLabel}>搜索</Text></Pressable> : null}
    </View>
    {!dark ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
      {filters.map((filter) => <Pressable
        key={filter.type}
        accessibilityRole="button"
        accessibilityState={{ selected:filter.type === type }}
        onPress={() => onTypeChange(filter.type)}
        style={({ pressed }) => [styles.filter,filter.type === type && styles.filterActive,pressed && styles.pressed]}
      ><Text style={[styles.filterText,filter.type === type && styles.filterTextActive]}>{filter.label}</Text></Pressable>)}
    </ScrollView> : null}
    {dark ? <SearchInputOptions /> : null}
    {state === "idle" ? <SearchLandingPanel history={history} visits={visits} onSubmit={value => onSubmit(value)} onClearHistory={onClearHistory} onRemoveHistory={onRemoveHistory} onClearVisits={onClearVisits} onOpenVisit={onOpenVisit} onOpenRecommendation={onOpenRecommendation} /> : null}
    {page && page.suggestions.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.relatedSuggestions}>{page.suggestions.map((suggestion) => <Pressable key={suggestion} accessibilityRole="button" accessibilityLabel={`搜索建议${suggestion}`} onPress={() => onSubmit(suggestion)} style={({ pressed }) => [styles.relatedSuggestion, pressed && styles.pressed]}><Text style={styles.relatedSuggestionText}>{suggestion}</Text></Pressable>)}</ScrollView> : null}
    {!page && submittedQuery && state === "loading" ? <Text accessibilityLiveRegion="polite" style={styles.queryScope}>正在搜索“{submittedQuery}”</Text> : null}
  </>;
}

function SearchPagination({ nextCursor, capped, maxLoaded, loading, failure, onLoadMore, onRestart }: {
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
    <Text accessibilityLiveRegion="polite" style={styles.loadedScope}>{capped ? `已显示 ${maxLoaded} 条，重新搜索可查看最新结果。` : nextCursor ? "" : "没有更多了"}</Text>
    {failure ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.pageFailure}>
      <Text accessibilityRole="header" style={styles.pageFailureTitle}>更多搜索结果读取失败</Text>
      <Text style={styles.pageFailureBody}>{failure.message}</Text>
      <Text selectable style={styles.pageFailureMeta}>{errorMeta(failure)}</Text>
    </View> : null}
    {nextCursor ? <Pressable
      accessibilityHint={restart ? "丢弃当前续页游标并重新执行搜索" : failure ? "使用同一个服务端游标重试下一页" : "读取当前搜索的下一页"}
      accessibilityLabel={loading ? "正在读取更多搜索结果" : restart ? "重新执行搜索" : failure ? "重试读取更多搜索结果" : "读取更多搜索结果"}
      accessibilityRole="button"
      accessibilityState={{ busy:loading,disabled:loading }}
      disabled={loading}
      onPress={restart ? onRestart : onLoadMore}
      style={({ pressed }) => [styles.loadMore,loading && styles.disabled,pressed && !loading && styles.pressed]}
    >{loading ? <ActivityIndicator color={colors.ink} /> : null}<Text style={styles.loadMoreText}>{loading ? "正在读取更多…" : restart ? "重新执行搜索" : failure ? "重试读取更多" : "读取更多"}</Text></Pressable> : null}
  </View>;
}

function SearchState({ title, body, action, meta, alert = false, busy = false, onAction }: {
  readonly title: string;
  readonly body: string;
  readonly action?: string;
  readonly meta?: string | null;
  readonly alert?: boolean;
  readonly busy?: boolean;
  readonly onAction?: () => void;
}) {
  return (
    <View accessibilityLiveRegion={alert ? "assertive" : "polite"} accessibilityRole={alert ? "alert" : undefined} accessibilityState={{ busy }} style={styles.stateCard}>
      <View style={styles.stateMark}>{busy ? <ActivityIndicator color={colors.inverse} /> : <SearchGlyph color={colors.inverse} />}</View>
      <Text style={styles.stateTitle}>{title}</Text>
      <Text style={styles.stateBody}>{body}</Text>
      {meta ? <Text selectable style={styles.stateMeta}>{meta}</Text> : null}
      {action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.stateAction, pressed && styles.pressed]}><Text style={styles.stateActionText}>{action}</Text></Pressable> : null}
    </View>
  );
}

function errorMeta(error: MobileApiError): string { return error.code; }

function PublicSearchResultCard({ item, onOpenContent, onOpenProduct, onOpenEntity, onOpenResult }: {
  readonly onOpenResult: () => void;
  readonly item: PublicSearchResult;
  readonly onOpenEntity: (item: PublicSearchResult) => void;
  readonly onOpenContent: (id: string) => void;
  readonly onOpenProduct: (id: string) => void;
}) {
  const content = (
    <>
      {item.imageUrl ? <Image accessibilityLabel={`${item.title}图片`} source={{ uri: item.imageUrl }} style={styles.resultImage} /> : <View style={styles.resultPlaceholder}><Text style={styles.resultPlaceholderText}>IDO</Text></View>}
      <View style={styles.resultCopy}>
        <Text style={styles.resultType}>{typeLabel(item.type)}{item.badge ? ` · ${item.badge}` : ""}</Text>
        <Text style={styles.resultTitle}>{item.title}</Text>
        {item.subtitle ? <Text style={styles.resultMeta}>{item.subtitle}</Text> : null}
        {item.product ? <Text style={styles.productPrice}>{formatPrice(item.product.basePrice, item.product.currency)}</Text> : null}
      </View>
      <AppIcon name="chevron-right" color={colors.muted} size={16} />
    </>
  );

  if (item.type === "content") {
    return <Pressable accessibilityRole="button" accessibilityLabel={`查看作品${item.title}`} onPress={() => { onOpenResult(); onOpenContent(item.contentId ?? item.target.resourceId); }} style={({ pressed }) => [styles.resultCard, pressed && styles.pressed]}>{content}</Pressable>;
  }
  return item.type === "product"
    ? <Pressable accessibilityRole="button" accessibilityLabel={`查看商品${item.title}`} onPress={() => { onOpenResult(); onOpenProduct(item.target.resourceId); }} style={({ pressed }) => [styles.resultCard, pressed && styles.pressed]}>{content}</Pressable>
    : <Pressable accessibilityRole="button" accessibilityLabel={`查看${typeLabel(item.type)}${item.title}`} onPress={() => { onOpenResult(); onOpenEntity(item); }} style={({ pressed }) => [styles.resultCard, pressed && styles.pressed]}>{content}</Pressable>;
}

function typeLabel(type: PublicSearchResult["type"]): string {
  return ({ content: "作品", product: "商品", store: "店铺", creator: "创作者" } as const)[type];
}

function formatPrice(amount: number, currency: string): string {
  const formatted = amount.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  return currency === "CNY" ? `¥${formatted}` : `${currency} ${formatted}`;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  idleScreen: { backgroundColor: colors.ink },
  searchRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  searchBoxFlex: { flex: 1, minWidth: 0 },
  searchBoxDark: { backgroundColor: colors.secondaryInk, borderColor: colors.secondaryInk },
  headerBack: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", marginLeft: -spacing.md },
  submitSearch: { minHeight: touchTargets.minimum, minWidth: 56, backgroundColor: colors.secondaryInk, borderRadius: radii.sm, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xs },
  lightText: { color: colors.inverse }, lightLabel: { ...typography.label, color: colors.inverse }, lightBody: { ...typography.body, color: colors.inverse },
  idleHeading: { ...typography.heading, color: colors.inverse }, idleMeta: { ...typography.small, color: colors.inverseMuted },
  historyCard: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.inverseControl, paddingBottom: spacing.sm },
  suggestionGrid: { flexDirection: "row", flexWrap: "wrap", marginTop: spacing.sm },
  suggestionChip: { width: "50%", minHeight: touchTargets.minimum, padding: spacing.xs, justifyContent: "center" },
  content: { padding: spacing.md, paddingBottom: spacing.xxl },
  pressed: { opacity: 0.68 },
  searchBox: { minHeight: 52, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: radii.md, backgroundColor: colors.surface, paddingHorizontal: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  searchInput: { flex: 1, minWidth: 0, paddingVertical: 0, ...typography.body, color: colors.ink },
  clearButton: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  filters: { gap: spacing.xs, paddingVertical: spacing.sm },
  filter: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  filterActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  filterText: { ...typography.small, color: colors.muted, fontWeight: "700" },
  filterTextActive: { color: colors.inverse },
  suggestionSection: { marginTop: spacing.xs },
  stateCard: { minHeight: 230, marginTop: spacing.md, padding: spacing.xl, borderRadius: radii.lg, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadows.card },
  stateMark: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  stateTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.md },
  stateBody: { ...typography.body, color: colors.muted, textAlign: "center", marginTop: spacing.xs },
  stateMeta: { ...typography.utility, color: colors.muted, textAlign: "center", marginTop: spacing.xs },
  stateAction: { minHeight: touchTargets.minimum, marginTop: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  stateActionText: { ...typography.label, color: colors.inverse },
  loadedScope: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  queryScope: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: spacing.sm },
  relatedSuggestions: { gap: spacing.xs, paddingBottom: spacing.xs },
  relatedSuggestion: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  relatedSuggestionText: { ...typography.small, color: colors.secondaryInk },
  resultCard: { minHeight: 112, marginBottom: spacing.sm, padding: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.md },
  resultImage: { width: 92, height: 92, borderRadius: radii.md, backgroundColor: colors.softFill },
  resultPlaceholder: { width: 92, height: 92, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  resultPlaceholderText: { ...typography.label, color: colors.quiet },
  resultCopy: { flex: 1, minWidth: 0 },
  resultType: { ...typography.utility, color: colors.muted },
  resultTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.xxs },
  resultMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  productPrice: { ...typography.label, color: colors.ink, marginTop: spacing.xxs },
  pagination: { paddingVertical: spacing.sm, alignItems:"center" },
  pageFailure: { marginTop:spacing.sm,borderRadius:radii.md,backgroundColor:colors.roseSoft,padding:spacing.md },
  pageFailureTitle: { ...typography.label,color:colors.rose,fontWeight:"900" },
  pageFailureBody: { ...typography.small,color:colors.secondaryInk,marginTop:spacing.xxs },
  pageFailureMeta: { ...typography.utility,color:colors.muted,marginTop:spacing.xs },
  loadMore: { minHeight:touchTargets.minimum,marginTop:spacing.sm,borderRadius:radii.pill,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.line,backgroundColor:colors.surface,paddingHorizontal:spacing.lg,flexDirection:"row",gap:spacing.xs,alignItems:"center",justifyContent:"center" },
  loadMoreText: { ...typography.label,color:colors.ink,fontWeight:"900" },
  historyHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  historyRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  historySearch: { flex: 1, minWidth: 0, minHeight: touchTargets.minimum, justifyContent: "center" },
  historyClear: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  historyEmpty: { ...typography.small, color: colors.inverseMuted, paddingVertical: spacing.md },
  suggestionsHeading: { marginTop: spacing.lg },
  disabled: { opacity:0.48 },
});
