import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import type { PublicSearchResult } from "../../shared/catalog/publicCatalogTypes.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { searchPages as copy } from "../../shared/messages/searchPages.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { FigmaIcon } from "../../shared/ui/FigmaIcon.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { usePublicContentFeed } from "./usePublicContentFeed.ts";

export type SearchVisit = {
  readonly type: PublicSearchResult["type"];
  readonly id: string;
  readonly title: string;
  readonly imageUrl: string | null;
  readonly entity?: PublicSearchResult;
};

/** The screen owns these histories; no sample entries or cross-account history are inserted. */
export function SearchLandingPanel({ history, visits, onSubmit, onClearHistory, onRemoveHistory, onClearVisits, onOpenVisit, onOpenRecommendation }: {
  readonly history: readonly string[];
  readonly visits: readonly SearchVisit[];
  readonly onSubmit: (query: string) => void;
  readonly onClearHistory: () => void;
  readonly onRemoveHistory: (query: string) => void;
  readonly onClearVisits: () => void;
  readonly onOpenVisit: (visit: SearchVisit) => void;
  readonly onOpenRecommendation: (content: PublicContent) => void;
}) {
  const [historyTab, setHistoryTab] = useState<"input" | "browsing">("input");
  const [expanded, setExpanded] = useState(false);
  const [offset, setOffset] = useState(0);
  const [notice, setNotice] = useState<{ id: number; message: string } | null>(null);
  const feed = usePublicContentFeed("recommend");
  const items = feed.state.status === "content" ? feed.state.data.items : [];
  const suggestions = [...copy.suggestionsList.slice(offset), ...copy.suggestionsList.slice(0, offset)];
  const recommendationOffset = items.length ? offset % items.length : 0;
  const recommendations = [...items.slice(recommendationOffset), ...items.slice(0, recommendationOffset)].slice(0, 4);
  const activeHistory = historyTab === "input" ? history : visits;
  const notify = (message: string) => setNotice(current => ({ id: (current?.id ?? 0) + 1, message }));
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 2400);
    return () => clearTimeout(timer);
  }, [notice]);
  const clear = () => {
    if (historyTab === "input") { onClearHistory(); notify(copy.searchHistoryCleared); }
    else { onClearVisits(); notify(copy.browsingHistoryCleared); }
    setExpanded(false);
  };
  return <View style={styles.panel}>
    <View style={styles.headingRow}>
      <View accessibilityRole="tablist" style={styles.tabs}>
        {([{ key: "input", label: copy.inputHistory }, { key: "browsing", label: copy.browsingHistory }] as const).map(tab => <Pressable key={tab.key} accessibilityRole="tab" accessibilityLabel={tab.label} accessibilityState={{ selected: historyTab === tab.key }} onPress={() => { setHistoryTab(tab.key); setExpanded(false); }} style={styles.tab}><Text style={[styles.tabText, historyTab === tab.key && styles.activeTab]}>{tab.label}</Text></Pressable>)}
      </View>
      {activeHistory.length ? <Pressable accessibilityRole="button" accessibilityLabel={historyTab === "input" ? copy.clearSearchHistory : copy.clearBrowsingHistory} onPress={clear} style={styles.action}><Text style={styles.muted}>{copy.clear}</Text></Pressable> : null}
    </View>
    <View style={styles.history}>
      {historyTab === "input" ? (history.length ? history.slice(0, expanded ? 10 : 3).map(value => <View key={value} style={styles.historyRow}>
        <FigmaIcon name="history" size={20} color={colors.muted} />
        <Pressable accessibilityRole="button" accessibilityLabel={`再次搜索${value}`} onPress={() => onSubmit(value)} style={styles.historyAction}><Text numberOfLines={1} style={styles.body}>{value}</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`删除搜索历史${value}`} onPress={() => onRemoveHistory(value)} style={styles.action}><AppIcon name="close" size={16} color={colors.muted} /></Pressable>
      </View>) : <Text style={styles.empty}>{copy.emptySearchHistory}</Text>) : (visits.length ? visits.slice(0, expanded ? 20 : 3).map(visit => <Pressable key={`${visit.type}:${visit.id}`} accessibilityRole="button" accessibilityLabel={`重新查看${visit.title}`} onPress={() => onOpenVisit(visit)} style={styles.historyRow}>
        {visit.imageUrl ? <RemoteImage uri={visit.imageUrl} label={`${visit.title}浏览记录图片`} usage="thumbnail" resizeMode="cover" style={styles.historyImage} /> : <FigmaIcon name="history" size={20} color={colors.muted} />}
        <Text numberOfLines={1} style={[styles.body, styles.flex]}>{visit.title}</Text><AppIcon name="chevron-right" size={16} color={colors.muted} />
      </Pressable>) : <Text style={styles.empty}>{copy.emptyBrowsingHistory}</Text>)}
      {activeHistory.length > 3 ? <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)} style={styles.more}><Text style={styles.muted}>{expanded ? copy.collapseHistory : copy.moreHistory}</Text></Pressable> : null}
    </View>
    <View style={styles.headingRow}><Text accessibilityRole="header" style={styles.heading}>{copy.suggestions}</Text><Pressable accessibilityRole="button" accessibilityLabel={copy.refresh} onPress={() => { setOffset(value => (value + 2) % copy.suggestionsList.length); notify(copy.refreshed); }} style={styles.action}><Text style={styles.muted}>↻</Text><Text style={styles.muted}>{copy.refresh}</Text></Pressable></View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestions}>{suggestions.map((suggestion, index) => <Pressable key={suggestion} accessibilityRole="button" accessibilityLabel={`搜索推荐词${suggestion}`} onPress={() => onSubmit(suggestion)} style={styles.suggestion}><Text style={[styles.body, index === 0 && styles.accent]}>{suggestion}</Text></Pressable>)}</ScrollView>
    <Text accessibilityRole="header" style={[styles.heading, styles.contentTitle]}>{copy.recommended}</Text>
    {feed.state.status === "loading" ? <View style={styles.loading}><ActivityIndicator color={colors.muted} accessibilityLabel={copy.loading} /><Text style={styles.muted}>{copy.loading}</Text></View> : null}
    {feed.state.status === "empty" ? <Text style={styles.empty}>{copy.empty}</Text> : null}
    {feed.state.status === "error" ? <View accessibilityRole="alert" accessibilityLiveRegion="polite"><Text style={styles.empty}>{copy.unavailable}</Text><Pressable accessibilityRole="button" onPress={feed.retry} style={styles.more}><Text style={styles.body}>{copy.retry}</Text></Pressable></View> : null}
    <View style={styles.cards}>{recommendations.map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`查看推荐作品${item.title}`} onPress={() => onOpenRecommendation(item)} style={styles.card}>
      {item.coverUrl ? <RemoteImage uri={item.coverUrl} label={`${item.title}推荐图片`} usage="thumbnail" resizeMode="cover" style={styles.cover} /> : <View style={[styles.cover, styles.placeholder]}><Text style={styles.muted}>IDO</Text></View>}
      <Text numberOfLines={2} style={styles.cardTitle}>{item.title}</Text><Text numberOfLines={1} style={styles.muted}>{item.author.name}</Text>
    </Pressable>)}</View>
    {notice ? <View key={notice.id} accessibilityLiveRegion="polite" style={styles.toast}><Text style={styles.toastText}>{notice.message}</Text></View> : null}
  </View>;
}

const styles = StyleSheet.create({
  panel: { paddingTop: spacing.xs }, flex: { flex: 1 },
  headingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.xs },
  tabs: { flexDirection: "row", flex: 1, minWidth: 0 }, tab: { minHeight: touchTargets.minimum, justifyContent: "center", marginRight: spacing.md },
  tabText: { ...typography.body, color: colors.muted }, activeTab: { color: colors.ink, fontWeight: "700" },
  action: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: spacing.xs },
  history: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, paddingBottom: spacing.sm },
  historyRow: { minHeight: 50, flexDirection: "row", alignItems: "center", gap: spacing.sm }, historyAction: { flex: 1, minHeight: touchTargets.minimum, justifyContent: "center" },
  historyImage: { width: 36, height: 40, borderRadius: radii.xs, backgroundColor: colors.line },
  body: { ...typography.body, color: colors.ink }, muted: { ...typography.small, color: colors.muted },
  empty: { ...typography.body, color: colors.muted, paddingVertical: spacing.lg, textAlign: "center" },
  more: { minHeight: touchTargets.minimum, justifyContent: "center", alignItems: "center", marginTop: spacing.xs },
  heading: { ...typography.heading, color: colors.ink }, suggestions: { gap: spacing.sm, paddingBottom: spacing.sm },
  suggestion: { minHeight: touchTargets.minimum, justifyContent: "center", alignItems: "center", paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface }, accent: { color: colors.ink, fontWeight: "700" },
  contentTitle: { paddingTop: spacing.md, paddingBottom: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  loading: { minHeight: 80, justifyContent: "center", alignItems: "center", gap: spacing.xs },
  cards: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }, card: { width: "48%", paddingBottom: spacing.md },
  cover: { width: "100%", aspectRatio: 1.12, borderRadius: radii.md, backgroundColor: colors.softFill }, placeholder: { alignItems: "center", justifyContent: "center" },
  cardTitle: { ...typography.label, color: colors.ink, marginTop: spacing.xs, marginBottom: spacing.xxs },
  toast: { position: "absolute", bottom: spacing.lg, alignSelf: "center", maxWidth: "90%", paddingVertical: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.lg, backgroundColor: colors.ink },
  toastText: { ...typography.label, color: colors.inverse, textAlign: "center" },
});
