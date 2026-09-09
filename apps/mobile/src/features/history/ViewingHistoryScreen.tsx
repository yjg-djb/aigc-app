import { AppModal as Modal } from "../../shared/ui/AppModal";
import { useMemo, useState } from "react";
import {
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";

import type { DemoProductId } from "../../shared/catalog/demoCatalog";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";

const copy = zhCN.entries.history;
const backIcon = require("../../../assets/history-back.png");
const searchIcon = require("../../../assets/history-search.png");
const clearIcon = require("../../../assets/history-clear.png");

type HistoryPrimary = keyof typeof copy.primary;
type HistoryCompletion = keyof typeof copy.completion;
type HistorySection = keyof typeof copy.sections;

type HistoryEntry = {
  id: string;
  title: string;
  meta: string;
  primary: Exclude<HistoryPrimary, "all">;
  completed: boolean;
  section: HistorySection;
  image: number;
  target: { kind: "content" } | { kind: "product"; productId: DemoProductId };
};

const historyEntries: readonly HistoryEntry[] = [
  { id: "twilight", title: "暮色渐变夹克", meta: "刚刚看过", primary: "work", completed: false, section: "today", image: require("../../../assets/history-twilight.png"), target: { kind: "content" } },
  { id: "lava", title: "熔岩雪脊滑雪服", meta: "已看 16%", primary: "product", completed: false, section: "today", image: require("../../../assets/history-lava.png"), target: { kind: "product", productId: "lava" } },
  { id: "shell", title: "黑色机能外壳", meta: "今天 09:42", primary: "product", completed: true, section: "today", image: require("../../../assets/history-shell.png"), target: { kind: "product", productId: "shell" } },
  { id: "trousers", title: "银线阔腿机能裤", meta: "昨天", primary: "product", completed: true, section: "earlier", image: require("../../../assets/history-trousers.png"), target: { kind: "product", productId: "frost" } },
  { id: "night-coat", title: "夜航几何外套", meta: "3 天前", primary: "work", completed: true, section: "earlier", image: require("../../../assets/history-night-coat.png"), target: { kind: "content" } },
  { id: "blue-coat", title: "蓝线建筑外套", meta: "7 天前", primary: "product", completed: true, section: "earlier", image: require("../../../assets/history-blue-coat.png"), target: { kind: "product", productId: "coat" } },
] as const;

export type ViewingHistoryState = {
  primary: HistoryPrimary;
  completion: HistoryCompletion;
  query: string;
  searchVisible: boolean;
  cleared: boolean;
};

export const initialViewingHistoryState: ViewingHistoryState = {
  primary: "all",
  completion: "all",
  query: "",
  searchVisible: false,
  cleared: false,
};

type ViewingHistoryScreenProps = {
  state: ViewingHistoryState;
  onBack: () => void;
  onChangeState: (next: ViewingHistoryState) => void;
  onOpenContent: () => void;
  onOpenProduct: (productId: DemoProductId) => void;
};

export function ViewingHistoryScreen({ state, onBack, onChangeState, onOpenContent, onOpenProduct }: ViewingHistoryScreenProps) {
  const { height, width } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const [clearVisible, setClearVisible] = useState(false);
  const horizontalPadding = width >= 430 ? spacing.lg : spacing.md;
  const columnCount = width > height ? 4 : 3;
  const cardWidth = (width - horizontalPadding * 2 - spacing.xs * (columnCount - 1)) / columnCount;
  const normalizedQuery = state.query.trim().toLocaleLowerCase("zh-CN");
  const updateState = (patch: Partial<ViewingHistoryState>) => onChangeState({ ...state, ...patch });
  const visibleEntries = useMemo(() => {
    if (state.cleared) return [];
    return historyEntries.filter((entry) => {
      const matchesPrimary = state.primary === "all" || entry.primary === state.primary;
      const matchesCompletion = state.completion === "all" || (state.completion === "finished" ? entry.completed : !entry.completed);
      const matchesQuery = !normalizedQuery || `${entry.title} ${entry.meta}`.toLocaleLowerCase("zh-CN").includes(normalizedQuery);
      return matchesPrimary && matchesCompletion && matchesQuery;
    });
  }, [normalizedQuery, state.cleared, state.completion, state.primary]);
  const todayEntries = visibleEntries.filter((entry) => entry.section === "today");
  const earlierEntries = visibleEntries.filter((entry) => entry.section === "earlier");

  const closeSearch = () => {
    updateState({ query: "", searchVisible: false });
    Keyboard.dismiss();
  };
  const handleBack = () => {
    if (state.searchVisible || state.query) {
      closeSearch();
      return;
    }
    onBack();
  };
  const openEntry = (entry: HistoryEntry) => {
    if (entry.target.kind === "product") onOpenProduct(entry.target.productId);
    else onOpenContent();
  };
  const selectPrimary = (primary: HistoryPrimary) => {
    updateState({ primary });
    Keyboard.dismiss();
  };
  const selectCompletion = (completion: HistoryCompletion) => {
    updateState({ completion });
    Keyboard.dismiss();
  };
  const confirmClear = () => {
    setClearVisible(false);
    onChangeState({ ...initialViewingHistoryState, cleared: true });
    Keyboard.dismiss();
  };
  const cleared = state.cleared;
  const noResults = !cleared && !visibleEntries.length;

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable accessibilityLabel={state.searchVisible || state.query ? "关闭搜索" : "返回我的"} accessibilityRole="button" hitSlop={touchTargets.compactHeaderHitSlop} onPress={handleBack} style={({ pressed }) => [styles.headerAction, styles.backAction, pressed && styles.pressed]}>
          <Image accessible={false} source={backIcon} style={styles.headerIcon} />
        </Pressable>
        <Text accessibilityRole="header" style={styles.headerTitle}>{copy.title}</Text>
        <View style={styles.headerActions}>
          <Pressable accessibilityLabel={state.searchVisible ? "关闭观看历史搜索" : "搜索观看历史"} accessibilityRole="button" accessibilityState={{ expanded: state.searchVisible }} onPress={() => state.searchVisible ? closeSearch() : updateState({ searchVisible: true })} style={({ pressed }) => [styles.headerAction, pressed && styles.pressed]}>
            <Image accessible={false} source={searchIcon} style={styles.headerIcon} />
          </Pressable>
          <Pressable accessibilityHint="打开确认后清空当前设备上的记录" accessibilityLabel={copy.clearAction} accessibilityRole="button" accessibilityState={{ disabled: cleared }} disabled={cleared} onPress={() => setClearVisible(true)} style={({ pressed }) => [styles.headerAction, cleared && styles.disabled, pressed && styles.pressed]}>
            <Image accessible={false} source={clearIcon} style={styles.headerIcon} />
          </Pressable>
        </View>
      </View>

      {state.searchVisible ? (
        <View style={styles.searchRow}>
          <TextInput
            accessibilityLabel={copy.searchPlaceholder}
            autoFocus
            clearButtonMode="while-editing"
            maxLength={80}
            onChangeText={(query) => updateState({ query })}
            onSubmitEditing={() => Keyboard.dismiss()}
            placeholder={copy.searchPlaceholder}
            placeholderTextColor={colors.muted}
            returnKeyType="search"
            style={styles.searchInput}
            value={state.query}
          />
          <Pressable accessibilityRole="button" onPress={closeSearch} style={({ pressed }) => [styles.cancelSearch, pressed && styles.pressed]}>
            <Text style={styles.cancelSearchText}>{copy.cancelSearch}</Text>
          </Pressable>
        </View>
      ) : null}

      <View accessibilityRole="tablist" style={styles.primaryTabs}>
        {(Object.keys(copy.primary) as HistoryPrimary[]).map((primary) => {
          const selected = state.primary === primary;
          return (
            <Pressable key={primary} accessibilityRole="tab" accessibilityState={{ selected }} onPress={() => selectPrimary(primary)} style={({ pressed }) => [styles.primaryTab, pressed && styles.pressed]}>
              <Text style={[styles.primaryTabText, selected && styles.primaryTabTextSelected]}>{copy.primary[primary]}</Text>
              {selected ? <View style={styles.primaryIndicator} /> : null}
            </Pressable>
          );
        })}
      </View>

      <View style={styles.completionRow}>
        {(Object.keys(copy.completion) as HistoryCompletion[]).map((completion) => {
          const selected = state.completion === completion;
          return (
            <Pressable key={completion} accessibilityLabel={`${copy.completion[completion]}观看记录`} accessibilityRole="button" accessibilityState={{ selected }} onPress={() => selectCompletion(completion)} style={({ pressed }) => [styles.completionTarget, pressed && styles.pressed]}>
              <View style={[styles.completionChip, selected && styles.completionChipSelected]}>
                <Text style={[styles.completionText, selected && styles.completionTextSelected]}>{copy.completion[completion]}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>

      <ScrollView contentContainerStyle={[styles.content, { paddingHorizontal: horizontalPadding }]} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {todayEntries.length ? <HistorySection cardWidth={cardWidth} entries={todayEntries} onOpen={openEntry} section="today" /> : null}
        {earlierEntries.length ? <HistorySection cardWidth={cardWidth} entries={earlierEntries} onOpen={openEntry} section="earlier" /> : null}
        {!visibleEntries.length ? (
          <View accessibilityRole="summary" style={styles.emptyState}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.emptyMark}><AppIcon color={colors.muted} name="check" size={24} /></View>
            <Text accessibilityLiveRegion="polite" style={styles.emptyTitle}>{cleared ? copy.empty.clearedTitle : copy.empty.noResultsTitle}</Text>
            <Text style={styles.emptyBody}>{cleared ? copy.empty.clearedBody : copy.empty.noResultsBody}</Text>
            {noResults ? <Pressable accessibilityRole="button" onPress={() => onChangeState({ ...state, primary: "all", completion: "all", query: "" })} style={({ pressed }) => [styles.resetButton, pressed && styles.pressed]}><Text style={styles.resetButtonText}>重置筛选</Text></Pressable> : null}
          </View>
        ) : null}
      </ScrollView>

      <Modal animationType={reducedMotion ? "none" : "fade"} onRequestClose={() => setClearVisible(false)} transparent visible={clearVisible}>
        <View style={styles.modalRoot}>
          <Pressable accessibilityLabel="取消清空" accessibilityRole="button" onPress={() => setClearVisible(false)} style={styles.scrim} />
          <View accessibilityViewIsModal style={styles.confirmSheet}>
            <View style={styles.sheetHandle} />
            <Text accessibilityRole="header" style={styles.confirmTitle}>{copy.clearDialog.title}</Text>
            <Text style={styles.confirmBody}>{copy.clearDialog.body}</Text>
            <View style={styles.confirmActions}>
              <Pressable accessibilityRole="button" onPress={() => setClearVisible(false)} style={({ pressed }) => [styles.confirmButton, styles.cancelButton, pressed && styles.pressed]}><Text style={styles.cancelButtonText}>{copy.clearDialog.cancel}</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={confirmClear} style={({ pressed }) => [styles.confirmButton, styles.clearButton, pressed && styles.pressed]}><Text style={styles.clearButtonText}>{copy.clearDialog.confirm}</Text></Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function HistorySection({ entries, section, cardWidth, onOpen }: { entries: readonly HistoryEntry[]; section: HistorySection; cardWidth: number; onOpen: (entry: HistoryEntry) => void }) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{copy.sections[section]}</Text>
      <View style={styles.grid}>
        {entries.map((entry) => (
          <Pressable key={entry.id} accessibilityHint="打开对应详情" accessibilityLabel={`${entry.title}，${entry.meta}`} accessibilityRole="button" onPress={() => onOpen(entry)} style={({ pressed }) => [styles.card, { width: cardWidth }, pressed && styles.pressed]}>
            <Image accessible={false} source={entry.image} style={[styles.cardImage, { height: cardWidth * 150 / 114 }]} />
            <View style={styles.cardCopy}>
              <Text numberOfLines={2} style={styles.cardTitle}>{entry.title}</Text>
              <Text style={styles.cardMeta}>{entry.meta}</Text>
            </View>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  header: { minHeight: 56, padding: spacing.xs, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center" },
  headerTitle: { fontSize: 18, lineHeight: 26, color: colors.ink, fontWeight: "800", flex: 1, minWidth: 0, textAlign: "center" },
  headerActions: { flexDirection: "row", alignItems: "center" },
  headerAction: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  backAction: { marginRight: spacing.xs },
  headerIcon: { width: 24, height: 24, resizeMode: "contain" },
  searchRow: { minHeight: 56, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  searchInput: { flex: 1, minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, paddingHorizontal: spacing.md, ...typography.body, color: colors.ink },
  cancelSearch: { minWidth: 52, minHeight: touchTargets.minimum, marginLeft: spacing.xs, alignItems: "center", justifyContent: "center" },
  cancelSearchText: { ...typography.body, color: colors.ink, fontWeight: "700" },
  primaryTabs: { minHeight: 56, backgroundColor: colors.surface, flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  primaryTab: { flex: 1, minWidth: 0, minHeight: 56, paddingVertical: spacing.xs, alignItems: "center", justifyContent: "center" },
  primaryTabText: { ...typography.body, color: colors.muted },
  primaryTabTextSelected: { color: colors.ink, fontWeight: "800" },
  primaryIndicator: { position: "absolute", left: 20, right: 20, bottom: 0, height: 3, borderRadius: 2, backgroundColor: colors.ink },
  completionRow: { minHeight: 52, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  completionTarget: { width: 92, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  completionChip: { width: 92, minHeight: 34, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.strongLine, paddingVertical: spacing.xxs, alignItems: "center", justifyContent: "center" },
  completionChipSelected: { backgroundColor: colors.ink, borderColor: colors.ink },
  completionText: { ...typography.small, color: colors.ink },
  completionTextSelected: { color: colors.inverse },
  content: { flexGrow: 1, paddingTop: 12, paddingBottom: 24 },
  section: { marginBottom: 24 },
  sectionTitle: { minHeight: 24, ...typography.heading, color: colors.ink, marginBottom: 12 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  card: { overflow: "hidden", borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  cardImage: { width: "100%", backgroundColor: colors.softFill, resizeMode: "cover" },
  cardCopy: { minHeight: 58, paddingHorizontal: 7, paddingVertical: spacing.xs, justifyContent: "center" },
  cardTitle: { ...typography.label, color: colors.ink },
  cardMeta: { ...typography.small, color: colors.muted, marginTop: 2 },
  emptyState: { flex: 1, minHeight: 320, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xl },
  emptyMark: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  emptyTitle: { ...typography.heading, color: colors.ink, marginTop: 14 },
  emptyBody: { ...typography.body, color: colors.muted, textAlign: "center", marginTop: spacing.xxs },
  resetButton: { minWidth: 108, minHeight: 44, marginTop: spacing.md, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  resetButtonText: { ...typography.label, color: colors.inverse },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  confirmSheet: { backgroundColor: colors.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: 34 },
  sheetHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill, alignSelf: "center" },
  confirmTitle: { ...typography.title, color: colors.ink, marginTop: spacing.lg },
  confirmBody: { ...typography.body, color: colors.muted, marginTop: spacing.xs },
  confirmActions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.lg },
  confirmButton: { flex: 1, minHeight: 48, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  cancelButton: { backgroundColor: colors.softFill },
  clearButton: { backgroundColor: colors.ink },
  cancelButtonText: { ...typography.body, color: colors.ink, fontWeight: "800" },
  clearButtonText: { ...typography.body, color: colors.inverse, fontWeight: "800" },
  disabled: { opacity: 0.32 },
  pressed: { opacity: 0.62 },
});
