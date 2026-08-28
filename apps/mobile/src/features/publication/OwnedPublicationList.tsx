import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import type { OwnedContentPublication, OwnedPublicationStatus } from "../../shared/content/ownedContentTypes.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";

const filters = ["all", "draft", "pending_review", "published", "rejected", "deleted"] as const;
type Filter = (typeof filters)[number];

const labels: Record<Filter, string> = { all: "全部", draft: "草稿", pending_review: "待审核", published: "已发布", rejected: "未通过", deleted: "已撤回" };

function statusLabel(status: OwnedPublicationStatus): string { return labels[status]; }
function kindLabel(kind: OwnedContentPublication["kind"]): string { return kind === "scene" ? "场景" : kind === "video" ? "视频" : "作品"; }

export function OwnedPublicationList({ items, selectedId, busy, onSelect, onWithdraw }: {
  readonly items: readonly OwnedContentPublication[];
  readonly selectedId: string | null;
  readonly busy: boolean;
  readonly onSelect: (publication: OwnedContentPublication) => void;
  readonly onWithdraw: (publication: OwnedContentPublication, reason: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const visible = useMemo(() => filter === "all" ? items : items.filter((item) => item.publicationStatus === filter), [filter, items]);
  const confirmWithdraw = (publication: OwnedContentPublication) => {
    if (reason.trim().length < 4) return;
    onWithdraw(publication, reason);
  };

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>个人作品与发布记录</Text>
      <Text style={styles.subtitle}>以下均为当前账号的服务端权威状态；共读取 {items.length} 件。</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
        {filters.map((value) => <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: filter === value }} onPress={() => setFilter(value)} style={({ pressed }) => [styles.filter, filter === value && styles.filterActive, pressed && styles.pressed]}><Text style={[styles.filterText, filter === value && styles.filterTextActive]}>{labels[value]}</Text></Pressable>)}
      </ScrollView>
      {visible.length ? visible.map((publication) => {
        const canWithdraw = publication.publicationStatus === "published" || publication.publicationStatus === "pending_review";
        const editing = selectedId === publication.id;
        const withdrawing = withdrawingId === publication.id;
        return (
          <View key={publication.id} accessibilityLabel={`${publication.title || "未命名草稿"}，${statusLabel(publication.publicationStatus)}，版本 ${publication.publicationVersion}`} style={[styles.card, editing && styles.cardSelected]}>
            <View style={styles.cardTop}>
              <View style={styles.cardCopy}><Text style={styles.cardTitle}>{publication.title || "未命名草稿"}</Text><Text style={styles.cardMeta}>{kindLabel(publication.kind)} · 版本 {publication.publicationVersion} · {new Date(publication.updatedAt).toLocaleString("zh-CN")}</Text></View>
              <View style={[styles.status, publication.publicationStatus === "published" && styles.statusPublished, (publication.publicationStatus === "rejected" || publication.moderationStatus === "hidden") && styles.statusError]}><Text style={styles.statusText}>{publication.moderationStatus === "hidden" ? "平台已隐藏" : statusLabel(publication.publicationStatus)}</Text></View>
            </View>
            {publication.body ? <Text numberOfLines={3} style={styles.cardBody}>{publication.body}</Text> : null}
            {publication.reviewNote ? <View style={styles.reviewNote}><Text style={styles.reviewTitle}>审核说明</Text><Text style={styles.reviewBody}>{publication.reviewNote}</Text></View> : null}
            <View style={styles.actions}>
              <Pressable accessibilityHint="把服务端当前版本加载到上方发布表单" accessibilityRole="button" accessibilityState={{ disabled: busy || publication.moderationStatus === "hidden" }} disabled={busy || publication.moderationStatus === "hidden"} onPress={() => onSelect(publication)} style={({ pressed }) => [styles.editAction, (busy || publication.moderationStatus === "hidden") && styles.disabled, pressed && !busy && publication.moderationStatus !== "hidden" && styles.pressed]}><Text style={styles.editActionText}>{editing ? "正在编辑" : publication.publicationStatus === "published" ? "编辑公开内容" : "编辑并发布"}</Text></Pressable>
              {canWithdraw ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, expanded: withdrawing }} disabled={busy} onPress={() => { setWithdrawingId(withdrawing ? null : publication.id); setReason(""); setReasonTouched(false); }} style={({ pressed }) => [styles.withdrawAction, busy && styles.disabled, pressed && !busy && styles.pressed]}><Text style={styles.withdrawActionText}>{withdrawing ? "取消撤回" : "撤回"}</Text></Pressable> : null}
            </View>
            {withdrawing ? <View style={styles.withdrawPanel}><Text style={styles.reviewTitle}>确认撤回公开内容</Text><Text style={styles.reviewBody}>撤回后公开内容将不可见；以后可以基于新版本重新提交。</Text><View style={styles.labelRow}><Text style={styles.fieldLabel}>撤回原因</Text><Text style={styles.counter}>{reason.length}/500</Text></View><TextInput accessibilityLabel={`撤回${publication.title}的原因`} accessibilityState={{ disabled: busy }} editable={!busy} maxLength={500} multiline onBlur={() => setReasonTouched(true)} onChangeText={setReason} placeholder="请填写至少 4 个字符的撤回原因" placeholderTextColor={colors.quiet} style={[styles.reasonInput, reasonTouched && reason.trim().length < 4 && styles.reasonInputError]} value={reason} />{reasonTouched && reason.trim().length < 4 ? <Text accessibilityLiveRegion="polite" style={styles.errorText}>撤回原因至少需要 4 个字符。</Text> : null}<Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || reason.trim().length < 4 }} disabled={busy || reason.trim().length < 4} onPress={() => confirmWithdraw(publication)} style={({ pressed }) => [styles.confirmWithdraw, (busy || reason.trim().length < 4) && styles.disabled, pressed && !busy && reason.trim().length >= 4 && styles.pressed]}><Text style={styles.confirmWithdrawText}>确认撤回当前版本</Text></Pressable></View> : null}
          </View>
        );
      }) : <View style={styles.empty}><Text style={styles.emptyTitle}>暂无{labels[filter]}作品</Text><Text style={styles.emptyBody}>可以切换状态，或使用上方表单保存新的真实草稿。</Text></View>}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md },
  heading: { ...typography.heading, color: colors.ink },
  subtitle: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  filters: { gap: spacing.xs, paddingVertical: spacing.md, paddingRight: spacing.xs },
  filter: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  filterActive: { backgroundColor: colors.ink },
  filterText: { ...typography.label, color: colors.muted },
  filterTextActive: { color: colors.inverse },
  card: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingVertical: spacing.md },
  cardSelected: { borderLeftWidth: 3, borderLeftColor: colors.teal, paddingLeft: spacing.sm },
  cardTop: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: spacing.sm },
  cardCopy: { flex: 1, minWidth: 190 },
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
  disabled: { opacity: 0.38 },
  pressed: { opacity: 0.72 },
  empty: { minHeight: 160, alignItems: "center", justifyContent: "center", padding: spacing.lg },
  emptyTitle: { ...typography.heading, color: colors.ink },
  emptyBody: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: spacing.xs },
});
