import { AppModal as Modal } from "../../shared/ui/AppModal";
import { CardsSkeleton } from "../../shared/ui/Skeleton.tsx";
import { useEffect, useMemo, useState } from "react";
import {
  BackHandler,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";

import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { rememberContentPreview } from "../../shared/content/contentPreviews.ts";
import type { ViewingHistoryEntry } from "../../shared/history/viewingHistoryRepository.ts";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { useViewingHistory } from "./useViewingHistory.ts";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
import { PublicContentDetailScreen } from "../content/PublicContentDetailScreen.tsx";
import { matchesViewingQuery, viewingDayGroups, viewingTimeLabel } from "./viewingHistoryPresentation.ts";
import { formatMoney } from "../../shared/commerce/money.ts";

const copy = zhCN.entries.history;

type HistoryPrimary = keyof typeof copy.primary;

/** Approved UI item C (2026-10-20): the same layout over the account's server-owned history.
 * The completion chips and the creator tab were removed with the user's approval (no real data). */
export type ViewingHistoryState = {
  primary: HistoryPrimary;
  query: string;
  searchVisible: boolean;
};

export const initialViewingHistoryState: ViewingHistoryState = {
  primary: "all",
  query: "",
  searchVisible: false,
};

type ViewingHistoryScreenProps = {
  state: ViewingHistoryState;
  onBack: () => void;
  onChangeState: (next: ViewingHistoryState) => void;
  onOpenContent?: (contentId: string) => void;
  onOpenProduct: (productId: string) => void;
};

export function ViewingHistoryScreen({ state, onBack, onChangeState, onOpenContent, onOpenProduct }: ViewingHistoryScreenProps) {
  const requestLogin = useLoginRedirect();
  const [openContentId, setOpenContentId] = useState<string | null>(null);
  useEffect(() => {
    if (!openContentId) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setOpenContentId(null);
      return true;
    });
    return () => subscription.remove();
  }, [openContentId]);
  const { height, width } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const [clearVisible, setClearVisible] = useState(false);
  const [managing, setManaging] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set());
  const history = useViewingHistory(state.primary === "all" ? null : state.primary === "work" ? "content" : "product");
  const horizontalPadding = width >= 430 ? spacing.lg : spacing.md;
  const columnCount = width > height ? 4 : 3;
  const cardWidth = (width - horizontalPadding * 2 - spacing.xs * (columnCount - 1)) / columnCount;
  const updateState = (patch: Partial<ViewingHistoryState>) => onChangeState({ ...state, ...patch });
  const loaded = history.view.status === "ready" ? history.view.items : [];
  const now = Date.now();
  const visibleEntries = useMemo(() => loaded.filter((entry) => matchesViewingQuery(entry, state.query)), [loaded, state.query]);
  const groups = viewingDayGroups(visibleEntries, now);
  const entryKey = (entry: ViewingHistoryEntry) => `${entry.type}:${entry.id}`;
  const selectedEntries = visibleEntries.filter(entry => chosen.has(entryKey(entry)));
  const toggleChosen = (entry: ViewingHistoryEntry) => setChosen(current => {
    const next = new Set(current), key = entryKey(entry);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const finishManaging = () => { setManaging(false); setChosen(new Set()); };
  const deleteChosen = async () => { if (await history.remove(selectedEntries)) finishManaging(); else setChosen(new Set()); };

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
  const openEntry = (entry: ViewingHistoryEntry) => {
    if (managing) { toggleChosen(entry); return; }
    if (entry.type === "product") { onOpenProduct(entry.id); return; }
    rememberContentPreview({
      id: entry.id,
      title: entry.title,
      coverUrl: entry.imageUrl,
      kind: "scene",
      author: { name: entry.authorName ?? "" },
    });
    if (onOpenContent) onOpenContent(entry.id);
    else setOpenContentId(entry.id);
  };
  const selectPrimary = (primary: HistoryPrimary) => {
    updateState({ primary });
    Keyboard.dismiss();
  };
  const confirmClear = async () => {
    Keyboard.dismiss();
    if (await history.clear()) {
      setClearVisible(false);
      onChangeState(initialViewingHistoryState);
    }
  };
  const ready = history.view.status === "ready";
  const empty = ready && !loaded.length;
  const noResults = ready && loaded.length > 0 && !visibleEntries.length;
  const canClear = ready && loaded.length > 0;

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable accessibilityLabel={state.searchVisible || state.query ? "关闭搜索" : "返回我的"} accessibilityRole="button" hitSlop={touchTargets.compactHeaderHitSlop} onPress={handleBack} style={({ pressed }) => [styles.headerAction, styles.backAction, pressed && styles.pressed]}>
          <OutlineIcon name="back" />
        </Pressable>
        <Text accessibilityRole="header" style={styles.headerTitle}>{copy.title}</Text>
        {/* Approved 2026-11-04: search and 管理 only; clearing all moved into the manage bar. */}
        <View style={styles.headerActions}>
          <Pressable accessibilityLabel={state.searchVisible ? "关闭浏览记录搜索" : "搜索浏览记录"} accessibilityRole="button" accessibilityState={{ expanded: state.searchVisible }} onPress={() => state.searchVisible ? closeSearch() : updateState({ searchVisible: true })} style={({ pressed }) => [styles.headerAction, pressed && styles.pressed]}>
            <OutlineIcon name="search" />
          </Pressable>
          {canClear || managing ? <Pressable accessibilityRole="button" accessibilityState={{ selected: managing }} disabled={history.busy !== null} onPress={() => managing ? finishManaging() : setManaging(true)} style={({ pressed }) => [styles.manageAction, pressed && styles.pressed]}>
            <Text style={styles.manageText}>{managing ? copy.done : copy.manage}</Text>
          </Pressable> : null}
        </View>
      </View>

      {state.searchVisible ? (
        <View style={styles.searchRow}>
          <View style={styles.searchBox}>
            <OutlineIcon name="search" size={18} color={colors.muted} />
            <TextInput
              accessibilityLabel={copy.searchPlaceholder}
              autoFocus
              maxLength={80}
              onChangeText={(query) => updateState({ query })}
              onSubmitEditing={() => Keyboard.dismiss()}
              placeholder={copy.searchPlaceholder}
              placeholderTextColor={colors.muted}
              returnKeyType="search"
              style={styles.searchInput}
              value={state.query}
            />
            {state.query ? (
              <Pressable accessibilityLabel="清空搜索关键词" accessibilityRole="button" hitSlop={touchTargets.compactIconHitSlop}
                onPress={() => updateState({ query: "" })} style={({ pressed }) => [styles.clearSearchButton, pressed && styles.pressed]}>
                <OutlineIcon name="close" size={16} color={colors.muted} />
              </Pressable>
            ) : null}
          </View>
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

      <ScrollView contentContainerStyle={[styles.content, { paddingHorizontal: horizontalPadding }]} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {groups.map(group => <HistorySectionView key={group.key} cardWidth={cardWidth} entries={group.entries} now={now} onOpen={openEntry} title={group.title}
          showBadge={state.primary === "all"} managing={managing} chosen={chosen} />)}
        {history.view.status === "loading" ? <CardsSkeleton label={copy.loading} count={4} imageHeight={120} style={{ padding: spacing.sm }} /> : null}
        {history.view.status === "signed-out" ? <HistoryStateCard title={copy.empty.signInTitle} body={copy.empty.signInBody} action={requestLogin ? copy.empty.signInAction : undefined} onAction={requestLogin ?? undefined} />
          : history.view.status === "error" ? <HistoryStateCard alert title={copy.empty.errorTitle} body={copy.empty.errorBody} action={copy.empty.retry} onAction={history.retry} />
            : empty ? <HistoryStateCard title={copy.empty.emptyTitle} body={copy.empty.emptyBody} />
              : noResults ? <HistoryStateCard title={copy.empty.noResultsTitle} body={copy.empty.noResultsBody} action="重置筛选" onAction={() => onChangeState({ ...state, primary: "all", query: "" })} /> : null}
        {history.view.status === "ready" && history.view.nextCursor && !history.capped && !state.query ? <Pressable accessibilityRole="button" accessibilityState={{ busy: history.busy === "more", disabled: history.busy !== null }} disabled={history.busy !== null} onPress={history.loadMore} style={({ pressed }) => [styles.resetButton, styles.loadMore, pressed && styles.pressed]}>
          <Text style={styles.resetButtonText}>{history.busy === "more" ? copy.loadingMore : history.actionFailure ? copy.loadMoreRetry : copy.loadMore}</Text>
        </Pressable> : null}
      </ScrollView>
      {managing ? <View style={styles.manageBar}>
        {history.actionFailure && history.busy === null ? <Text accessibilityLiveRegion="polite" style={styles.manageError}>{copy.deleteFailed}</Text> : null}
        <View style={styles.manageRow}>
          <Pressable accessibilityRole="button" disabled={history.busy !== null || !visibleEntries.length} onPress={() => setChosen(selectedEntries.length === visibleEntries.length ? new Set() : new Set(visibleEntries.map(entryKey)))} style={({ pressed }) => [styles.manageSecondary, pressed && styles.pressed]}>
            <Text style={styles.cancelButtonText}>{selectedEntries.length === visibleEntries.length && visibleEntries.length ? copy.unselectAll : copy.selectAll}</Text>
          </Pressable>
          <Pressable accessibilityHint="打开确认后清空这个账号的浏览记录" accessibilityLabel={copy.clearAction} accessibilityRole="button" accessibilityState={{ disabled: !canClear || history.busy !== null }} disabled={!canClear || history.busy !== null} onPress={() => setClearVisible(true)} style={({ pressed }) => [styles.manageSecondary, (!canClear || history.busy !== null) && styles.disabled, pressed && styles.pressed]}>
            <Text style={styles.cancelButtonText}>{copy.clearAll}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ busy: history.busy === "remove", disabled: history.busy !== null || !selectedEntries.length }} disabled={history.busy !== null || !selectedEntries.length} onPress={() => { void deleteChosen(); }} style={({ pressed }) => [styles.managePrimary, (!selectedEntries.length || history.busy !== null) && styles.manageDisabled, pressed && styles.pressed]}>
            <Text style={styles.clearButtonText}>{history.busy === "remove" ? copy.deleting : copy.deleteSelected(selectedEntries.length)}</Text>
          </Pressable>
        </View>
      </View> : null}

      <Modal animationType={reducedMotion ? "none" : "fade"} onRequestClose={() => setClearVisible(false)} transparent visible={clearVisible}>
        <View style={styles.modalRoot}>
          <Pressable accessibilityLabel="取消清空" accessibilityRole="button" onPress={() => setClearVisible(false)} style={styles.scrim} />
          <View accessibilityViewIsModal style={styles.confirmSheet}>
            <View style={styles.sheetHandle} />
            <Text accessibilityRole="header" style={styles.confirmTitle}>{copy.clearDialog.title}</Text>
            <Text style={styles.confirmBody}>{history.actionFailure && history.busy === null ? copy.clearDialog.failed : copy.clearDialog.body}</Text>
            <View style={styles.confirmActions}>
              <Pressable accessibilityRole="button" onPress={() => setClearVisible(false)} style={({ pressed }) => [styles.confirmButton, styles.cancelButton, pressed && styles.pressed]}><Text style={styles.cancelButtonText}>{copy.clearDialog.cancel}</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityState={{ busy: history.busy === "clear", disabled: history.busy !== null }} disabled={history.busy !== null} onPress={() => { void confirmClear(); }} style={({ pressed }) => [styles.confirmButton, styles.clearButton, pressed && styles.pressed]}><Text style={styles.clearButtonText}>{history.busy === "clear" ? copy.clearDialog.clearing : copy.clearDialog.confirm}</Text></Pressable>
            </View>
          </View>
        </View>
      </Modal>
      {openContentId ? (
        <View style={styles.contentOverlay} testID="viewing-history-content-overlay">
          <PublicContentDetailScreen
            contentId={openContentId}
            onBack={() => setOpenContentId(null)}
            onContentChange={history.retry}
            onOpenContent={setOpenContentId}
            onOpenProduct={(productId) => { setOpenContentId(null); onOpenProduct(productId); }}
          />
        </View>
      ) : null}
    </View>
  );
}

function HistoryStateCard({ title, body, action, alert = false, onAction }: { title: string; body: string; action?: string; alert?: boolean; onAction?: () => void }) {
  return (
    <View accessibilityRole={alert ? "alert" : "summary"} style={styles.emptyState}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.emptyMark}><AppIcon color={colors.muted} name="check" size={24} /></View>
      <Text accessibilityLiveRegion="polite" style={styles.emptyTitle}>{title}</Text>
      {body ? <Text style={styles.emptyBody}>{body}</Text> : null}
      {action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.resetButton, pressed && styles.pressed]}><Text style={styles.resetButtonText}>{action}</Text></Pressable> : null}
    </View>
  );
}

function HistorySectionView({ entries, title, cardWidth, now, onOpen, showBadge, managing, chosen }: {
  entries: readonly ViewingHistoryEntry[]; title: string; cardWidth: number; now: number; onOpen: (entry: ViewingHistoryEntry) => void;
  showBadge: boolean; managing: boolean; chosen: ReadonlySet<string>;
}) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
      <View style={styles.grid}>
        {entries.map((entry) => {
          const time = viewingTimeLabel(entry.viewedAt, now), selected = chosen.has(`${entry.type}:${entry.id}`);
          const meta = entry.type === "product" && entry.price !== null && entry.currency ? formatMoney(entry.price, entry.currency)
            : entry.type === "content" && entry.authorName ? entry.authorName : time;
          return (
            <Pressable key={`${entry.type}:${entry.id}`} accessibilityHint={managing ? "选择或取消这条记录" : "打开对应详情"} accessibilityLabel={`${entry.title}，${meta}，${time}`} accessibilityRole={managing ? "checkbox" : "button"} accessibilityState={managing ? { checked: selected } : undefined} onPress={() => onOpen(entry)} style={({ pressed }) => [styles.card, { width: cardWidth }, pressed && styles.pressed]}>
              {entry.imageUrl
                ? <RemoteImage uri={entry.imageUrl} label={entry.title} usage="thumbnail" resizeMode="cover" style={[styles.cardImage, { height: cardWidth }]} />
                : <View style={[styles.cardImage, styles.cardPlaceholder, { height: cardWidth }]}><OutlineIcon name={entry.type === "product" ? "package" : "image"} size={22} color={colors.muted} /></View>}
              {showBadge ? <View style={styles.badge}><Text style={styles.badgeText}>{copy.badge[entry.type]}</Text></View> : null}
              {managing ? <View style={[styles.checkMark, selected && styles.checkMarkSelected]}>{selected ? <AppIcon color={colors.inverse} name="check" size={14} /> : null}</View> : null}
              <View style={styles.cardCopy}>
                <Text numberOfLines={1} style={styles.cardTitle}>{entry.title}</Text>
                <Text numberOfLines={1} style={[styles.cardMeta, entry.type === "product" && entry.price !== null && styles.cardPrice]}>{meta}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  header: { minHeight: 56, padding: spacing.xs, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center" },
  headerTitle: { fontSize: 18, lineHeight: 26, color: colors.ink, fontWeight: "800", flex: 1, minWidth: 0, textAlign: "left" },
  headerActions: { flexDirection: "row", alignItems: "center" },
  headerAction: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  backAction: { marginRight: spacing.xs },
  searchRow: { minHeight: 56, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  searchBox: { flex: 1, minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, paddingHorizontal: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  searchInput: { flex: 1, minWidth: 0, minHeight: touchTargets.minimum, paddingVertical: 0, ...typography.body, color: colors.ink },
  clearSearchButton: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  cancelSearch: { minWidth: 52, minHeight: touchTargets.minimum, marginLeft: spacing.xs, alignItems: "center", justifyContent: "center" },
  cancelSearchText: { ...typography.body, color: colors.ink, fontWeight: "700" },
  primaryTabs: { minHeight: 56, backgroundColor: colors.surface, flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  primaryTab: { flex: 1, minWidth: 0, minHeight: 56, paddingVertical: spacing.xs, alignItems: "center", justifyContent: "center" },
  primaryTabText: { ...typography.body, color: colors.muted },
  primaryTabTextSelected: { color: colors.ink, fontWeight: "800" },
  primaryIndicator: { position: "absolute", left: 20, right: 20, bottom: 0, height: 3, borderRadius: 2, backgroundColor: colors.ink },
  content: { flexGrow: 1, paddingTop: 12, paddingBottom: 24 },
  section: { marginBottom: 24 },
  sectionTitle: { minHeight: 24, ...typography.heading, color: colors.ink, marginBottom: 12 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  card: { overflow: "hidden", borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  cardImage: { width: "100%", backgroundColor: colors.softFill, resizeMode: "cover" },
  cardCopy: { minHeight: 50, paddingHorizontal: 7, paddingVertical: spacing.xs, justifyContent: "center" },
  cardPrice: { color: colors.ink, fontWeight: "800" },
  badge: { position: "absolute", left: 6, top: 6, borderRadius: radii.xs, backgroundColor: "rgba(17, 24, 39, 0.68)", paddingHorizontal: 6, paddingVertical: 2 },
  badgeText: { ...typography.utility, color: colors.inverse },
  checkMark: { position: "absolute", right: 6, top: 6, width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: colors.inverse, backgroundColor: colors.scrim, alignItems: "center", justifyContent: "center" },
  checkMarkSelected: { backgroundColor: colors.ink, borderColor: colors.ink },
  manageAction: { minWidth: touchTargets.minimum, height: touchTargets.minimum, paddingHorizontal: spacing.xs, alignItems: "center", justifyContent: "center" },
  manageText: { ...typography.label, color: colors.ink },
  manageBar: { padding: spacing.md, gap: spacing.xs, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  manageRow: { flexDirection: "row", gap: spacing.sm },
  manageError: { ...typography.small, color: colors.rose },
  manageSecondary: { minHeight: touchTargets.minimum, flex: 1, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  managePrimary: { minHeight: touchTargets.minimum, flex: 2, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  manageDisabled: { opacity: 0.4 },
  cardTitle: { ...typography.label, color: colors.ink },
  cardMeta: { ...typography.small, color: colors.muted, marginTop: 2 },
  cardPlaceholder: { alignItems: "center", justifyContent: "center" },
  emptyState: { flex: 1, minHeight: 320, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xl },
  emptyMark: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  emptyTitle: { ...typography.heading, color: colors.ink, marginTop: 14 },
  emptyBody: { ...typography.body, color: colors.muted, textAlign: "center", marginTop: spacing.xxs },
  resetButton: { minWidth: 108, minHeight: 44, marginTop: spacing.md, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  resetButtonText: { ...typography.label, color: colors.inverse },
  loadMore: { alignSelf: "center" },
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
  contentOverlay: { ...StyleSheet.absoluteFill, zIndex: 20, backgroundColor: colors.ink },
  disabled: { opacity: 0.32 },
  pressed: { opacity: 0.62 },
});
