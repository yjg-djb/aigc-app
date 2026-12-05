import { RowsSkeleton } from "../../shared/ui/Skeleton.tsx";
import { touchProduct } from "../market/usePublicProductDetail.ts";
import { useEffect, useState } from "react";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { SearchLandingPanel, type SearchVisit } from "./SearchLandingPanel.tsx";
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import type { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicCatalogSearchType, PublicSearchResult } from "../../shared/catalog/publicCatalogTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { CompactChip } from "../../shared/ui/CompactChip";
import { PublicEntityDetailScreen } from "./PublicEntityDetailScreen.tsx";
import { SearchGlyph } from "../../shared/ui/Primitives.tsx";
import type { PublicSearchViewPage } from "./publicSearchPagination.ts";
import { usePublicSearch } from "./usePublicSearch.ts";
import {
  clearSearchHistoryScope,
  loadSearchHistory,
  readCachedSearchHistory,
  recordSearchHistoryTerm,
  removeSearchHistoryTerm,
  resolveSearchHistoryScope,
} from "./searchHistoryStore.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";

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
  const session = useMobileSession();
  const historyScope = resolveSearchHistoryScope(session);
  const [entity, setEntity] = useState<PublicSearchResult | null>(null);
  const [visits, setVisits] = useState<readonly SearchVisit[]>([]);
  const [historyState, setHistoryState] = useState<{ readonly scope: string; readonly items: readonly string[] }>(() => ({
    scope: historyScope,
    items: readCachedSearchHistory(historyScope),
  }));
  const history = historyState.scope === historyScope ? historyState.items : readCachedSearchHistory(historyScope);
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [type, setType] = useState<PublicCatalogSearchType>("all");
  const search = usePublicSearch(submittedQuery, type);

  useEffect(() => {
    let active = true;
    void loadSearchHistory(historyScope).then((loaded) => {
      if (!active) return;
      setHistoryState({ scope: historyScope, items: loaded });
    });
    return () => { active = false; };
  }, [historyScope]);

  const onSubmit = (value = query) => {
    const normalized = value.normalize("NFKC").replace(/\s+/gu, " ").trim();
    setQuery(normalized);
    setSubmittedQuery(normalized);
    if (normalized) {
      const optimistic = [normalized, ...history.filter((item) => item !== normalized)].slice(0, 10);
      setHistoryState({ scope: historyScope, items: optimistic });
      void recordSearchHistoryTerm(historyScope, normalized).then((merged) => {
        setHistoryState((current) => (current.scope === historyScope ? { scope: historyScope, items: merged } : current));
      });
    }
  };

  const handleClearHistory = () => {
    setHistoryState({ scope: historyScope, items: [] });
    void clearSearchHistoryScope(historyScope);
  };

  const handleRemoveHistory = (value: string) => {
    setHistoryState((current) => {
      const base = current.scope === historyScope ? current.items : readCachedSearchHistory(historyScope);
      return { scope: historyScope, items: base.filter((item) => item !== value) };
    });
    void removeSearchHistoryTerm(historyScope, value).then((merged) => {
      setHistoryState((current) => (current.scope === historyScope ? { scope: historyScope, items: merged } : current));
    });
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
      <View style={styles.pinnedHeader}>
        <View style={styles.searchRow}>
          <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={onBack} style={styles.headerBack}><AppIcon name="back" size={24} color={colors.ink} /></Pressable>
          <View style={[styles.searchBox, styles.searchBoxFlex, styles.searchBoxDark]}>
            <SearchGlyph color={colors.muted} />
            <TextInput
              accessibilityHint="输入完成后使用键盘搜索按钮提交"
              accessibilityLabel="搜索作品、商品、店铺或创作者"
              autoCapitalize="none"
              autoFocus
              maxLength={80}
              onChangeText={(value) => {
                setQuery(value);
                if (value.normalize("NFKC").replace(/\s+/gu, " ").trim() !== submittedQuery) setSubmittedQuery("");
              }}
              onSubmitEditing={() => onSubmit()}
              placeholder="搜索作品、商品、店铺或创作者"
              placeholderTextColor={colors.quiet}
              returnKeyType="search"
              style={[styles.searchInput, styles.lightText]}
              value={query}
            />
            {query ? <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" hitSlop={touchTargets.compactIconHitSlop} onPress={clear} style={({ pressed }) => [styles.clearButton, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={16} /></Pressable> : null}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="搜索" onPress={() => onSubmit()} style={styles.submitSearch}><Text style={styles.lightLabel}>搜索</Text></Pressable>
        </View>
        {search.state.status !== "idle" ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
          {filters.map((filter) => <CompactChip key={filter.type} label={filter.label} selected={filter.type === type} onPress={() => setType(filter.type)} />)}
        </ScrollView> : null}
      </View>
      <FlatList<PublicSearchResult>
        contentContainerStyle={styles.content}
        data={page?.items ?? []}
        extraData={`${search.state.status}:${search.loadingMore}:${search.pageFailure?.code ?? "none"}`}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item) => `${item.type}:${item.id}`}
        ListEmptyComponent={search.state.status === "loading"
          ? <RowsSkeleton label="正在搜索…" count={5} avatar={64} style={{ paddingHorizontal: spacing.md }} />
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
          history={history}
          visits={visits}
          onClearVisits={() => setVisits([])}
          onOpenVisit={openVisit}
          onOpenRecommendation={openRecommendation}
          onClearHistory={handleClearHistory}
          onRemoveHistory={handleRemoveHistory}
          page={page}
          state={search.state.status}
          submittedQuery={submittedQuery}
          onSubmit={onSubmit}
        />}
        renderItem={({ item }) => <PublicSearchResultCard item={item} onOpenContent={onOpenContent} onOpenProduct={onOpenProduct} onOpenEntity={setEntity} onOpenResult={() => recordResult(item)} />}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

function SearchHeader({ visits, onClearVisits, onOpenVisit, onOpenRecommendation, page, submittedQuery, state, history, onClearHistory, onRemoveHistory, onSubmit }: {
  readonly history: readonly string[];
  readonly visits: readonly SearchVisit[];
  readonly onClearVisits: () => void;
  readonly onOpenVisit: (visit: SearchVisit) => void;
  readonly onOpenRecommendation: (content: PublicContent) => void;
  readonly onClearHistory: () => void;
  readonly onRemoveHistory: (value: string) => void;
  readonly page: PublicSearchViewPage | null;
  readonly submittedQuery: string;
  readonly state: ReturnType<typeof usePublicSearch>["state"]["status"];
  readonly onSubmit: (value?: string) => void;
}) {
  return <>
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
      accessibilityHint={restart ? "重新搜索" : failure ? "重试加载更多结果" : "读取当前搜索的下一页"}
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
      <View style={styles.stateMark}>{busy ? <ActivityIndicator color={colors.inverse} /> : <SearchGlyph color={colors.inverse} size={22} />}</View>
      <Text style={styles.stateTitle}>{title}</Text>
      {body ? <Text style={styles.stateBody}>{body}</Text> : null}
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
      {item.imageUrl ? <RemoteImage uri={item.imageUrl} label={`${item.title}图片`} usage="thumbnail" resizeMode="cover" style={styles.resultImage} /> : <View style={styles.resultPlaceholder}><OutlineIcon name={item.type === "product" ? "package" : item.type === "creator" ? "user" : "image"} size={24} color={colors.muted} /></View>}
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
    ? <Pressable accessibilityRole="button" accessibilityLabel={`查看商品${item.title}`} onPress={() => { onOpenResult(); onOpenProduct(item.target.resourceId); }}
      onPressIn={() => touchProduct({ id: item.target.resourceId, name: item.title, coverUrl: item.imageUrl ?? null })} style={({ pressed }) => [styles.resultCard, pressed && styles.pressed]}>{content}</Pressable>
    : <Pressable accessibilityRole="button" accessibilityLabel={`查看${typeLabel(item.type)}${item.title}`} onPress={() => { onOpenResult(); onOpenEntity(item); }} style={({ pressed }) => [styles.resultCard, pressed && styles.pressed]}>{content}</Pressable>;
}

function typeLabel(type: PublicSearchResult["type"]): string {
  return ({ content: "作品", product: "商品", store: "店铺", creator: "创作者" } as const)[type];
}

function formatPrice(amount: number, currency: string): string {
  return formatMoney(amount, currency);
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  // The idle landing is light like every other page (2026-10-27 D3); "dark" now only selects the idle layout.
  idleScreen: { backgroundColor: colors.canvas },
  pinnedHeader: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.xs, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  searchRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  searchBoxFlex: { flex: 1, minWidth: 0 },
  searchBoxDark: { backgroundColor: colors.raisedSurface, borderColor: colors.line },
  headerBack: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", marginLeft: -spacing.sm },
  submitSearch: { minHeight: touchTargets.minimum, minWidth: 56, backgroundColor: colors.ink, borderRadius: radii.sm, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xs },
  lightText: { color: colors.ink }, lightLabel: { ...typography.label, color: colors.inverse }, lightBody: { ...typography.body, color: colors.ink },
  idleHeading: { ...typography.heading, color: colors.ink }, idleMeta: { ...typography.small, color: colors.muted },
  historyCard: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, paddingBottom: spacing.sm },
  suggestionGrid: { flexDirection: "row", flexWrap: "wrap", marginTop: spacing.sm },
  suggestionChip: { width: "50%", minHeight: touchTargets.minimum, padding: spacing.xs, justifyContent: "center" },
  content: { padding: spacing.md, paddingBottom: spacing.xxl },
  pressed: { opacity: 0.68 },
  searchBox: { minHeight: 52, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: radii.md, backgroundColor: colors.surface, paddingHorizontal: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  searchInput: { flex: 1, minWidth: 0, alignSelf: "stretch", paddingVertical: 0, ...typography.body, color: colors.ink, includeFontPadding: false, textAlignVertical: "center" },
  clearButton: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  filters: { gap: spacing.xs, paddingVertical: spacing.sm },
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
  historyEmpty: { ...typography.small, color: colors.muted, paddingVertical: spacing.md },
  suggestionsHeading: { marginTop: spacing.lg },
  disabled: { opacity:0.48 },
});
