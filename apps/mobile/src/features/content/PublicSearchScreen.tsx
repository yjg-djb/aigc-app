import { useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import type { PublicCatalogSearchType, PublicSearchResult } from "../../shared/catalog/publicCatalogTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { SearchGlyph, SectionHeading } from "../../shared/ui/Primitives.tsx";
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

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="首页" title="搜索" subtitle="预发布真实数据 · 公开只读" onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.searchBox}>
          <SearchGlyph />
          <TextInput
            accessibilityLabel="搜索作品、商品、店铺或创作者"
            autoCapitalize="none"
            autoFocus
            maxLength={80}
            onChangeText={(value) => {
              setQuery(value);
              if (value.normalize("NFKC").replace(/\s+/gu, " ").trim() !== submittedQuery) setSubmittedQuery("");
            }}
            onSubmitEditing={() => submit()}
            placeholder="搜索作品、商品、店铺或创作者"
            placeholderTextColor={colors.quiet}
            returnKeyType="search"
            style={styles.searchInput}
            value={query}
          />
          <Text style={styles.counter}>{query.length}/80</Text>
          {query ? <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" hitSlop={touchTargets.compactIconHitSlop} onPress={clear} style={({ pressed }) => [styles.clearButton, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={16} /></Pressable> : null}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
          {filters.map((filter) => (
            <Pressable key={filter.type} accessibilityRole="button" accessibilityState={{ selected: filter.type === type }} onPress={() => setType(filter.type)} style={[styles.filter, filter.type === type && styles.filterActive]}>
              <Text style={[styles.filterText, filter.type === type && styles.filterTextActive]}>{filter.label}</Text>
            </Pressable>
          ))}
        </ScrollView>

        {search.state.status === "idle" ? (
          <View style={styles.suggestionSection}>
            <SectionHeading title="搜索建议" action="公开目录" />
            <View style={styles.suggestionCard}>
              {initialSuggestions.map((suggestion) => <Suggestion key={suggestion} value={suggestion} onSelect={submit} />)}
            </View>
          </View>
        ) : null}

        {search.state.status === "loading" ? <SearchState busy title="正在搜索真实目录" body="正在读取公开作品、商品、店铺和创作者。" /> : null}
        {search.state.status === "error" ? <SearchState title="搜索暂时不可用" body={search.state.error.message} action="重新搜索" onAction={search.retry} /> : null}
        {search.state.status === "empty" ? <SearchState title="没有找到相关结果" body="换一个关键词，或切换为“全部”后再试。" action="清空搜索" onAction={clear} /> : null}
        {search.state.status === "content" ? (
          <View accessibilityLiveRegion="polite" style={styles.results}>
            <View style={styles.resultHeading}>
              <Text style={styles.resultCount}>找到 {search.state.data.meta.resultCount} 条真实结果</Text>
              <Text style={styles.resultMode}>公开只读</Text>
            </View>
            {search.state.data.suggestions.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.relatedSuggestions}>{search.state.data.suggestions.map((suggestion) => <Pressable key={suggestion} accessibilityRole="button" onPress={() => submit(suggestion)} style={styles.relatedSuggestion}><Text style={styles.relatedSuggestionText}>{suggestion}</Text></Pressable>)}</ScrollView> : null}
            {search.state.data.items.map((item) => <PublicSearchResultCard key={`${item.type}-${item.id}`} item={item} onOpenContent={onOpenContent} onOpenProduct={onOpenProduct} />)}
            <Text style={styles.resultEnd}>{search.state.data.nextCursor ? "更多结果将在下一轮接入分页" : "已展示当前全部结果"}</Text>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Suggestion({ value, onSelect }: { readonly value: string; readonly onSelect: (value: string) => void }) {
  return <Pressable accessibilityHint={`搜索${value}`} accessibilityRole="button" onPress={() => onSelect(value)} style={({ pressed }) => [styles.suggestion, pressed && styles.pressed]}><Text style={styles.suggestionText}>{value}</Text><AppIcon color={colors.muted} name="chevron-right" size={16} /></Pressable>;
}

function SearchState({ title, body, action, busy = false, onAction }: {
  readonly title: string;
  readonly body: string;
  readonly action?: string;
  readonly busy?: boolean;
  readonly onAction?: () => void;
}) {
  return (
    <View accessibilityLiveRegion="polite" accessibilityState={{ busy }} style={styles.stateCard}>
      <View style={styles.stateMark}>{busy ? <ActivityIndicator color={colors.inverse} /> : <Text style={styles.stateMarkText}>⌕</Text>}</View>
      <Text style={styles.stateTitle}>{title}</Text>
      <Text style={styles.stateBody}>{body}</Text>
      {action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.stateAction, pressed && styles.pressed]}><Text style={styles.stateActionText}>{action}</Text></Pressable> : null}
    </View>
  );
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
        <Text numberOfLines={2} style={styles.resultTitle}>{item.title}</Text>
        <Text numberOfLines={2} style={styles.resultMeta}>{item.subtitle || resultFallback(item)}</Text>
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
  clearText: { color: colors.muted, fontSize: 18, lineHeight: 20 },
  filters: { gap: spacing.xs, paddingVertical: spacing.md },
  filter: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  filterActive: { backgroundColor: colors.ink },
  filterText: { ...typography.small, color: colors.muted, fontWeight: "700" },
  filterTextActive: { color: colors.inverse },
  suggestionSection: { marginTop: spacing.xs },
  suggestionCard: { marginTop: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, ...shadows.card },
  suggestion: { minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  suggestionText: { ...typography.body, color: colors.secondaryInk },
  suggestionArrow: { color: colors.muted, fontSize: 20, lineHeight: 24 },
  stateCard: { minHeight: 230, marginTop: spacing.md, padding: spacing.xl, borderRadius: radii.lg, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadows.card },
  stateMark: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  stateMarkText: { color: colors.inverse, fontSize: 22, lineHeight: 26 },
  stateTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.md },
  stateBody: { ...typography.body, color: colors.muted, textAlign: "center", marginTop: spacing.xs },
  stateAction: { minHeight: touchTargets.minimum, marginTop: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  stateActionText: { ...typography.label, color: colors.inverse },
  results: { gap: spacing.sm },
  resultHeading: { minHeight: 30, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  resultCount: { ...typography.small, color: colors.muted },
  resultMode: { ...typography.label, color: colors.success },
  relatedSuggestions: { gap: spacing.xs, paddingBottom: spacing.xs },
  relatedSuggestion: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  relatedSuggestionText: { ...typography.small, color: colors.secondaryInk },
  resultCard: { minHeight: 108, padding: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.sm, ...shadows.card },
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
  resultEnd: { ...typography.small, color: colors.muted, textAlign: "center", paddingVertical: spacing.md },
});
