import { useMemo, useState, type ReactNode } from "react";
import { Image, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import type { OwnedContentPublication, OwnedPublicationStatus } from "../../shared/content/ownedContentTypes.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import type { OwnedContentPageFailure } from "./useOwnedContentPublications.ts";

import { publicOwnedCover } from "../../shared/content/publicOwnedCover";

const filters = ["all", "draft", "pending_review", "published", "rejected", "deleted"] as const;
type Filter = (typeof filters)[number];

const labels: Record<Filter, string> = { all: "全部", draft: "草稿", pending_review: "待审核", published: "已发布", rejected: "未通过", deleted: "已撤回" };

function statusLabel(status: OwnedPublicationStatus): string { return labels[status]; }
function kindLabel(kind: OwnedContentPublication["kind"]): string { return kind === "scene" ? "场景" : kind === "video" ? "视频" : "作品"; }

type Props = {
  readonly header: ReactNode;
  readonly ready: boolean;
  readonly items: readonly OwnedContentPublication[];
  readonly nextCursor: string | null;
  readonly capped:boolean;
  readonly maxLoaded:number;
  readonly selectedId: string | null;
  readonly busy: boolean;
  readonly loadingMore: boolean;
  readonly pageFailure: OwnedContentPageFailure | null;
  readonly onLoadMore: () => void;
  readonly onRestart: () => void;
  readonly onSelect: (publication: OwnedContentPublication) => void;
  readonly onWithdraw: (publication: OwnedContentPublication, reason: string) => void;
};

export function OwnedPublicationList({ header, ready, items, nextCursor,capped,maxLoaded, selectedId, busy, loadingMore, pageFailure, onLoadMore, onRestart, onSelect, onWithdraw }: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const visible = useMemo(() => filter === "all" ? items : items.filter((item) => item.publicationStatus === filter), [filter, items]);
  const loadedCopy = capped?`为控制移动端内存，本页最多保留 ${maxLoaded} 件；重新进入可从最新作品开始读取。`:nextCursor ? `已加载 ${items.length} 件，服务端仍有更多记录。` : `已读取全部 ${items.length} 件服务端记录。`;

  return (
    <FlatList
      contentContainerStyle={styles.content}
      data={ready ? visible : []}
      extraData={`${selectedId}:${busy}:${withdrawingId}:${reason}:${reasonTouched}:${loadingMore}:${pageFailure?.code ?? "none"}`}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      keyExtractor={(item) => item.id}
      ListEmptyComponent={ready ? <View style={styles.empty}><Text accessibilityRole="header" style={styles.emptyTitle}>当前已加载记录中暂无{labels[filter]}作品</Text><Text style={styles.emptyBody}>{nextCursor ? "服务端仍有更多记录，可以继续加载；也可以切换状态或保存新的真实草稿。" : "可以切换状态，或使用上方表单保存新的真实草稿。"}</Text></View> : null}
      ListFooterComponent={ready ? <View style={styles.footer}>
        <Text accessibilityLiveRegion="polite" style={styles.loadedCopy}>{loadedCopy}</Text>
        {pageFailure ? <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.pageFailure}><Text accessibilityRole="header" style={styles.reviewTitle}>更多记录读取失败</Text><Text style={styles.reviewBody}>{pageFailure.message}</Text><Text selectable style={styles.pageMeta}>错误代码：{pageFailure.code}{pageFailure.traceId ? ` · Trace ID：${pageFailure.traceId}` : ""}</Text></View> : null}
        {nextCursor ? <Pressable accessibilityHint={pageFailure ? pageFailure.retryable ? "使用同一个服务端游标重新读取下一页" : "丢弃无法解析的续页并从服务端重新读取列表" : "继续读取当前账号的下一页服务端记录"} accessibilityLabel={loadingMore ? "正在读取更多个人作品" : pageFailure ? pageFailure.retryable ? "重试读取更多个人作品" : "重新读取个人作品列表" : "读取更多个人作品"} accessibilityRole="button" accessibilityState={{ busy: loadingMore, disabled: busy || loadingMore }} disabled={busy || loadingMore} onPress={pageFailure && !pageFailure.retryable ? onRestart : onLoadMore} style={({ pressed }) => [styles.loadMore, (busy || loadingMore) && styles.disabled, pressed && !busy && !loadingMore && styles.pressed]}><Text style={styles.loadMoreText}>{loadingMore ? "正在读取更多…" : pageFailure ? pageFailure.retryable ? "重试读取更多" : "重新读取列表" : "读取更多"}</Text></Pressable> : null}
      </View> : null}
      ListHeaderComponent={<View style={styles.headerStack}>
        {header}
        {ready ? <View style={styles.sectionHeader}>
          <Text accessibilityRole="header" style={styles.heading}>个人作品与发布记录</Text>
          <Text style={styles.subtitle}>已加载 {items.length} 件作品</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
            {filters.map((value) => <Pressable key={value} accessibilityLabel={`筛选${labels[value]}作品`} accessibilityRole="tab" accessibilityState={{ selected: filter === value }} onPress={() => setFilter(value)} style={({ pressed }) => [styles.filter, filter === value && styles.filterActive, pressed && styles.pressed]}><Text style={[styles.filterText, filter === value && styles.filterTextActive]}>{labels[value]}</Text></Pressable>)}
          </ScrollView>
        </View> : null}
      </View>}
      renderItem={({ item }) => <PublicationCard
        busy={busy}
        editing={selectedId === item.id}
        onSelect={() => onSelect(item)}
        onToggleWithdraw={() => { const opening = withdrawingId !== item.id; setWithdrawingId(opening ? item.id : null); setReason(""); setReasonTouched(false); }}
        onWithdraw={() => { if (reason.trim().length >= 4) onWithdraw(item, reason); }}
        publication={item}
        reason={reason}
        reasonTouched={reasonTouched}
        setReason={setReason}
        setReasonTouched={setReasonTouched}
        withdrawing={withdrawingId === item.id}
      />}
      showsVerticalScrollIndicator={false}
      style={styles.list}
    />
  );
}

function PublicationCard({ publication, editing, withdrawing, reason, reasonTouched, busy, setReason, setReasonTouched, onSelect, onToggleWithdraw, onWithdraw }: {
  readonly publication: OwnedContentPublication;
  readonly editing: boolean;
  readonly withdrawing: boolean;
  readonly reason: string;
  readonly reasonTouched: boolean;
  readonly busy: boolean;
  readonly setReason: (value: string) => void;
  readonly setReasonTouched: (value: boolean) => void;
  readonly onSelect: () => void;
  readonly onToggleWithdraw: () => void;
  readonly onWithdraw: () => void;
}) {
  const cover = publicOwnedCover(publication);
  const canWithdraw = publication.publicationStatus === "published" || publication.publicationStatus === "pending_review";
  const cannotEdit = busy || publication.moderationStatus === "hidden";
  return (
    <View accessibilityLabel={`${publication.title || "未命名草稿"}，${statusLabel(publication.publicationStatus)}，版本 ${publication.publicationVersion}`} style={[styles.card, editing && styles.cardSelected]}>
      <View style={styles.cardTop}>
        {cover ? <Image source={{ uri: cover }} accessibilityLabel={publication.title} style={styles.cover} /> : null}
        <View style={styles.cardCopy}><Text style={styles.cardTitle}>{publication.title || "未命名草稿"}</Text><Text style={styles.cardMeta}>{kindLabel(publication.kind)} · {new Date(publication.updatedAt).toLocaleString("zh-CN")}</Text></View>
        <View style={[styles.status, publication.publicationStatus === "published" && styles.statusPublished, (publication.publicationStatus === "rejected" || publication.moderationStatus === "hidden") && styles.statusError]}><Text style={styles.statusText}>{publication.moderationStatus === "hidden" ? "平台已隐藏" : statusLabel(publication.publicationStatus)}</Text></View>
      </View>
      {publication.body ? <Text numberOfLines={3} style={styles.cardBody}>{publication.body}</Text> : null}
      {publication.reviewNote ? <View style={styles.reviewNote}><Text style={styles.reviewTitle}>审核说明</Text><Text style={styles.reviewBody}>{publication.reviewNote}</Text></View> : null}
      <View style={styles.actions}>
        <Pressable accessibilityHint="把服务端当前版本加载到上方发布表单" accessibilityLabel={editing ? `正在编辑${publication.title}` : `编辑${publication.title}`} accessibilityRole="button" accessibilityState={{ disabled: cannotEdit }} disabled={cannotEdit} onPress={onSelect} style={({ pressed }) => [styles.editAction, cannotEdit && styles.disabled, pressed && !cannotEdit && styles.pressed]}><Text style={styles.editActionText}>{editing ? "正在编辑" : publication.publicationStatus === "published" ? "编辑公开内容" : "编辑并发布"}</Text></Pressable>
        {canWithdraw ? <Pressable accessibilityHint="展开后需要填写撤回原因并再次确认" accessibilityLabel={`${withdrawing ? "取消撤回" : "撤回"}${publication.title}`} accessibilityRole="button" accessibilityState={{ disabled: busy, expanded: withdrawing }} disabled={busy} onPress={onToggleWithdraw} style={({ pressed }) => [styles.withdrawAction, busy && styles.disabled, pressed && !busy && styles.pressed]}><Text style={styles.withdrawActionText}>{withdrawing ? "取消撤回" : "撤回"}</Text></Pressable> : null}
      </View>
      {withdrawing ? <View style={styles.withdrawPanel}><Text style={styles.reviewTitle}>确认撤回公开内容</Text><Text style={styles.reviewBody}>撤回后公开内容将不可见；以后可以基于新版本重新提交。</Text><View style={styles.labelRow}><Text style={styles.fieldLabel}>撤回原因</Text><Text style={styles.counter}>{reason.length}/500</Text></View><TextInput accessibilityLabel={`撤回${publication.title}的原因`} accessibilityState={{ disabled: busy }} editable={!busy} maxLength={500} multiline onBlur={() => setReasonTouched(true)} onChangeText={setReason} placeholder="请填写至少 4 个字符的撤回原因" placeholderTextColor={colors.quiet} style={[styles.reasonInput, reasonTouched && reason.trim().length < 4 && styles.reasonInputError]} value={reason} />{reasonTouched && reason.trim().length < 4 ? <Text accessibilityLiveRegion="polite" style={styles.errorText}>撤回原因至少需要 4 个字符。</Text> : null}<Pressable accessibilityHint="撤回服务端当前版本，操作结果会再次权威读取" accessibilityRole="button" accessibilityState={{ disabled: busy || reason.trim().length < 4, busy }} disabled={busy || reason.trim().length < 4} onPress={onWithdraw} style={({ pressed }) => [styles.confirmWithdraw, (busy || reason.trim().length < 4) && styles.disabled, pressed && !busy && reason.trim().length >= 4 && styles.pressed]}><Text style={styles.confirmWithdrawText}>确认撤回当前版本</Text></Pressable></View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { width: 76, height: 92, borderRadius: radii.sm, backgroundColor: colors.softFill },
  list: { flex: 1 },
  content: { padding: spacing.md, paddingBottom: spacing.xxl, gap: spacing.md },
  headerStack: { gap: spacing.md },
  sectionHeader: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, paddingBottom: 0 },
  heading: { ...typography.heading, color: colors.ink },
  subtitle: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  filters: { gap: spacing.xs, paddingVertical: spacing.md, paddingRight: spacing.xs },
  filter: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  filterActive: { backgroundColor: colors.ink },
  filterText: { ...typography.label, color: colors.muted },
  filterTextActive: { color: colors.inverse },
  card: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md },
  cardSelected: { borderLeftWidth: 3, borderLeftColor: colors.teal },
  cardTop: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: spacing.sm },
  cardCopy: { flex: 1, minWidth: 100 },
  cardTitle: { ...typography.heading, color: colors.ink },
  cardMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xxs },
  cardBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.sm },
  status: { minHeight: 28, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  statusPublished: { backgroundColor: colors.successSoft },
  statusError: { backgroundColor: colors.roseSoft },
  statusText: { ...typography.utility, color: colors.secondaryInk, fontWeight: "800" },
  reviewNote: { borderRadius: radii.md, backgroundColor: colors.roseSoft, padding: spacing.sm, marginTop: spacing.sm },
  reviewTitle: { ...typography.label, color: colors.ink },
  reviewBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.sm },
  editAction: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  editActionText: { ...typography.label, color: colors.inverse },
  withdrawAction: { minHeight: touchTargets.minimum, borderRadius: radii.md, borderWidth: 1, borderColor: colors.rose, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  withdrawActionText: { ...typography.label, color: colors.rose },
  withdrawPanel: { borderRadius: radii.md, backgroundColor: colors.raisedSurface, padding: spacing.sm, gap: spacing.sm, marginTop: spacing.sm },
  reasonInput: { minHeight: 90, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, color: colors.ink, padding: spacing.sm, ...typography.body, textAlignVertical: "top" },
  reasonInputError: { borderColor: colors.rose },
  labelRow: { flexDirection: "row", justifyContent: "space-between", gap: spacing.sm },
  fieldLabel: { ...typography.label, color: colors.secondaryInk },
  counter: { ...typography.utility, color: colors.muted },
  errorText: { ...typography.small, color: colors.rose },
  confirmWithdraw: { minHeight: 48, borderRadius: radii.md, backgroundColor: colors.rose, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  confirmWithdrawText: { ...typography.label, color: colors.inverse },
  footer: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.sm },
  loadedCopy: { ...typography.small, color: colors.secondaryInk, textAlign: "center" },
  pageFailure: { borderRadius: radii.md, backgroundColor: colors.roseSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.rose, padding: spacing.sm },
  pageMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xs },
  loadMore: { minHeight: 48, borderRadius: radii.md, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  loadMoreText: { ...typography.label, color: colors.inverse },
  disabled: { opacity: 0.38 },
  pressed: { opacity: 0.72 },
  empty: { minHeight: 160, borderRadius: radii.lg, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", padding: spacing.lg },
  emptyTitle: { ...typography.heading, color: colors.ink, textAlign: "center" },
  emptyBody: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: spacing.xs },
});
