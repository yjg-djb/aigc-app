import { useState } from "react";
import { ActivityIndicator, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import type { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicCatalogSearchType, PublicSearchResult } from "../../shared/catalog/publicCatalogTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { SearchGlyph, SectionHeading } from "../../shared/ui/Primitives.tsx";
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

const initialSuggestions = ["滑雪服", "极昼机能", "Z.D.Y LAB", "可定制外套"] as const;

export function PublicSearchScreen({ onBack, onOpenContent, onOpenProduct }: Props) {
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [type, setType] = useState<PublicCatalogSearchType>("all");
  const search = usePublicSearch(submittedQuery, type);

  const submit = (value = query) => {
    const normalized = value.normalize("NFKC").replace(/\s+/gu, " ").trim();
    setQuery(normalized);
    setSubmittedQuery(normalized);
  };

  const clear = () => {
    setQuery("");
    setSubmittedQuery("");
  };
  const page = search.state.status === "content" ? search.state.data : null;

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="首页" title="搜索" subtitle="预发布真实数据 · 公开只读" onBack={onBack} />
      <FlatList<PublicSearchResult>
        contentContainerStyle={styles.content}
        data={page?.items ?? []}
        extraData={`${search.state.status}:${search.loadingMore}:${search.pageFailure?.code ?? "none"}`}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item) => `${item.type}:${item.id}`}
        ListEmptyComponent={search.state.status === "loading"
          ? <SearchState busy title="正在搜索真实目录" body="正在读取公开作品、商品、店铺和创作者。" />
          : search.state.status === "error"
            ? <SearchState alert title="搜索暂时不可用" body={search.state.error.message} meta={errorMeta(search.state.error)} action="重新搜索" onAction={search.retry} />
            : search.state.status === "empty"
              ? <SearchState title="没有找到相关结果" body="换一个关键词，或切换为“全部”后再试。" action="清空搜索" onAction={clear} />
              : null}
        ListFooterComponent={page ? <SearchPagination
          failure={search.pageFailure}
          loading={search.loadingMore}
          nextCursor={page.nextCursor}
          resultCount={page.items.length}
          capped={page.capped}
          maxLoaded={search.maxLoaded}
          onLoadMore={search.loadMore}
          onRestart={search.retry}
        /> : null}
        ListHeaderComponent={<SearchHeader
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
        renderItem={({ item }) => <PublicSearchResultCard item={item} onOpenContent={onOpenContent} onOpenProduct={onOpenProduct} />}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

function SearchHeader({ page, query, submittedQuery, type, state, onClear, onQueryChange, onSubmit, onTypeChange }: {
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
  return <>
    <View style={styles.searchBox}>
      <SearchGlyph />
      <TextInput
        accessibilityHint="输入完成后使用键盘搜索按钮提交"
        accessibilityLabel="搜索作品、商品、店铺或创作者"
        autoCapitalize="none"
        autoFocus
        maxLength={80}
        onChangeText={onQueryChange}
        onSubmitEditing={() => onSubmit()}
        placeholder="搜索作品、商品、店铺或创作者"
        placeholderTextColor={colors.quiet}
        returnKeyType="search"
        style={styles.searchInput}
        value={query}
      />
      <Text style={styles.counter}>{query.length}/80</Text>
      {query ? <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" hitSlop={touchTargets.compactIconHitSlop} onPress={onClear} style={({ pressed }) => [styles.clearButton, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={16} /></Pressable> : null}
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
      {filters.map((filter) => <Pressable
        key={filter.type}
        accessibilityRole="button"
        accessibilityState={{ selected:filter.type === type }}
        onPress={() => onTypeChange(filter.type)}
        style={({ pressed }) => [styles.filter,filter.type === type && styles.filterActive,pressed && styles.pressed]}
      ><Text style={[styles.filterText,filter.type === type && styles.filterTextActive]}>{filter.label}</Text></Pressable>)}
    </ScrollView>
    {state === "idle" ? <View style={styles.suggestionSection}>
      <SectionHeading title="搜索建议" action="公开目录" />
      <View style={styles.suggestionCard}>{initialSuggestions.map((suggestion) => <Suggestion key={suggestion} value={suggestion} onSelect={onSubmit} />)}</View>
    </View> : null}
    {page ? <View accessibilityLiveRegion="polite" style={styles.resultsHeader}>
      <View style={styles.resultHeading}><Text style={styles.resultCount}>已加载 {page.items.length} 条真实结果</Text><Text style={styles.resultMode}>公开只读</Text></View>
      <Text style={styles.loadedScope}>当前数量和搜索建议只基于已加载结果；{page.capped ? "设备已达到本次保留上限。" : page.nextCursor ? "服务端仍有更多记录。" : "已到达本次搜索末尾。"}</Text>
      <Text selectable style={styles.presentationMeta}>可选身份搜索 GET Request ID：{page.presentationEvidence.requestId}{page.presentationEvidence.traceId ? ` · Trace ID：${page.presentationEvidence.traceId}` : ""}</Text>
      {page.suggestions.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.relatedSuggestions}>{page.suggestions.map((suggestion) => <Pressable key={suggestion} accessibilityRole="button" accessibilityLabel={`搜索建议${suggestion}`} onPress={() => onSubmit(suggestion)} style={({ pressed }) => [styles.relatedSuggestion,pressed && styles.pressed]}><Text style={styles.relatedSuggestionText}>{suggestion}</Text></Pressable>)}</ScrollView> : null}
    </View> : null}
    {!page && submittedQuery && state === "loading" ? <Text accessibilityLiveRegion="polite" style={styles.queryScope}>正在搜索“{submittedQuery}”</Text> : null}
  </>;
}

function SearchPagination({ resultCount, nextCursor, capped, maxLoaded, loading, failure, onLoadMore, onRestart }: {
  readonly resultCount: number;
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
    <Text accessibilityLiveRegion="polite" style={styles.loadedScope}>{capped ? `当前最多保留前 ${maxLoaded} 条搜索结果；重新搜索可获取最新排序。` : nextCursor ? `已加载 ${resultCount} 条结果，服务端仍有更多记录。` : `已读取全部 ${resultCount} 条服务端结果。`}</Text>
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
    >{loading ? <ActivityIndicator color={colors.inverse} /> : null}<Text style={styles.loadMoreText}>{loading ? "正在读取更多…" : restart ? "重新执行搜索" : failure ? "重试读取更多" : "读取更多"}</Text></Pressable> : null}
  </View>;
}

function Suggestion({ value, onSelect }: { readonly value: string; readonly onSelect: (value: string) => void }) {
  return <Pressable accessibilityHint={`搜索${value}`} accessibilityRole="button" onPress={() => onSelect(value)} style={({ pressed }) => [styles.suggestion, pressed && styles.pressed]}><Text style={styles.suggestionText}>{value}</Text><AppIcon color={colors.muted} name="chevron-right" size={16} /></Pressable>;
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

function errorMeta(error: MobileApiError): string {
  return `错误代码：${error.code}${error.traceId ? ` · Trace ID：${error.traceId}` : ""}`;
}

function PublicSearchResultCard({ item, onOpenContent, onOpenProduct }: {
  readonly item: PublicSearchResult;
  readonly onOpenContent: (id: string) => void;
  readonly onOpenProduct: (id: string) => void;
}) {
  const content = (
    <>
      {item.imageUrl ? <Image accessibilityLabel={`${item.title}图片`} source={{ uri: item.imageUrl }} style={styles.resultImage} /> : <View style={styles.resultPlaceholder}><Text style={styles.resultPlaceholderText}>IDO</Text></View>}
      <View style={styles.resultCopy}>
        <Text style={styles.resultType}>{typeLabel(item.type)}{item.badge ? ` · ${item.badge}` : ""}</Text>
        <Text style={styles.resultTitle}>{item.title}</Text>
        <Text style={styles.resultMeta}>{item.subtitle || resultFallback(item)}</Text>
        {item.product ? <Text style={styles.productPrice}>{formatPrice(item.product.basePrice, item.product.currency)}</Text> : null}
      </View>
      <View style={[styles.resultStatus, (item.type === "product" || item.type === "content") && styles.resultStatusActive]}><Text style={[styles.resultStatusText, (item.type === "product" || item.type === "content") && styles.resultStatusTextActive]}>{item.type === "product" || item.type === "content" ? "查看详情" : "只读"}</Text></View>
    </>
  );

  if (item.type === "content") {
    return <Pressable accessibilityRole="button" accessibilityLabel={`查看作品${item.title}`} onPress={() => onOpenContent(item.contentId ?? item.target.resourceId)} style={({ pressed }) => [styles.resultCard, pressed && styles.pressed]}>{content}</Pressable>;
  }
  return item.type === "product"
    ? <Pressable accessibilityRole="button" accessibilityLabel={`查看商品${item.title}`} onPress={() => onOpenProduct(item.target.resourceId)} style={({ pressed }) => [styles.resultCard, pressed && styles.pressed]}>{content}</Pressable>
    : <View accessibilityLabel={`${typeLabel(item.type)}${item.title}，公开只读`} style={styles.resultCard}>{content}</View>;
}

function typeLabel(type: PublicSearchResult["type"]): string {
  return ({ content: "作品", product: "商品", store: "店铺", creator: "创作者" } as const)[type];
}

function resultFallback(item: PublicSearchResult): string {
  return item.type === "product" ? "公开商品" : "公开详情将在后续接入";
}

function formatPrice(amount: number, currency: string): string {
  const formatted = amount.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  return currency === "CNY" ? `¥${formatted}` : `${currency} ${formatted}`;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  pressed: { opacity: 0.68 },
  searchBox: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.surface, paddingHorizontal: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.xs, ...shadows.card },
  searchInput: { flex: 1, minWidth: 0, paddingVertical: 0, ...typography.body, color: colors.ink },
  counter: { ...typography.utility, color: colors.muted },
  clearButton: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  filters: { gap: spacing.xs, paddingVertical: spacing.md },
  filter: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  filterActive: { backgroundColor: colors.ink },
  filterText: { ...typography.small, color: colors.muted, fontWeight: "700" },
  filterTextActive: { color: colors.inverse },
  suggestionSection: { marginTop: spacing.xs },
  suggestionCard: { marginTop: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, ...shadows.card },
  suggestion: { minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  suggestionText: { ...typography.body, color: colors.secondaryInk },
  stateCard: { minHeight: 230, marginTop: spacing.md, padding: spacing.xl, borderRadius: radii.lg, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadows.card },
  stateMark: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  stateTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.md },
  stateBody: { ...typography.body, color: colors.muted, textAlign: "center", marginTop: spacing.xs },
  stateMeta: { ...typography.utility, color: colors.muted, textAlign: "center", marginTop: spacing.xs },
  stateAction: { minHeight: touchTargets.minimum, marginTop: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  stateActionText: { ...typography.label, color: colors.inverse },
  resultsHeader: { marginBottom: spacing.sm },
  resultHeading: { minHeight: 30, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  resultCount: { ...typography.small, color: colors.muted },
  resultMode: { ...typography.label, color: colors.success },
  loadedScope: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  presentationMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xs },
  queryScope: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: spacing.sm },
  relatedSuggestions: { gap: spacing.xs, paddingBottom: spacing.xs },
  relatedSuggestion: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  relatedSuggestionText: { ...typography.small, color: colors.secondaryInk },
  resultCard: { minHeight: 108, marginBottom: spacing.sm, padding: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.sm, ...shadows.card },
  resultImage: { width: 82, height: 86, borderRadius: radii.md, backgroundColor: colors.softFill },
  resultPlaceholder: { width: 82, height: 86, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  resultPlaceholderText: { ...typography.label, color: colors.quiet },
  resultCopy: { flex: 1, minWidth: 0 },
  resultType: { ...typography.utility, color: colors.muted },
  resultTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.xxs },
  resultMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  productPrice: { ...typography.label, color: colors.ink, marginTop: spacing.xxs },
  resultStatus: { minHeight: touchTargets.minimum, minWidth: 52, paddingHorizontal: spacing.xs, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  resultStatusActive: { backgroundColor: colors.ink },
  resultStatusText: { ...typography.label, color: colors.muted },
  resultStatusTextActive: { color: colors.inverse },
  pagination: { paddingVertical: spacing.md, alignItems:"stretch" },
  pageFailure: { marginTop:spacing.sm,borderRadius:radii.md,backgroundColor:colors.roseSoft,padding:spacing.md },
  pageFailureTitle: { ...typography.label,color:colors.rose,fontWeight:"900" },
  pageFailureBody: { ...typography.small,color:colors.secondaryInk,marginTop:spacing.xxs },
  pageFailureMeta: { ...typography.utility,color:colors.muted,marginTop:spacing.xs },
  loadMore: { minHeight:touchTargets.minimum,marginTop:spacing.sm,borderRadius:radii.pill,backgroundColor:colors.ink,paddingHorizontal:spacing.lg,flexDirection:"row",gap:spacing.xs,alignItems:"center",justifyContent:"center" },
  loadMoreText: { ...typography.label,color:colors.inverse,fontWeight:"900" },
  disabled: { opacity:0.48 },
});
