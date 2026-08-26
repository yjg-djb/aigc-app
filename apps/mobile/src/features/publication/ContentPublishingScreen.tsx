import { useMemo, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { useManagedTimeouts } from "../../shared/lifecycle/useManagedTimeouts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { DetailHeader } from "../../shared/ui/DetailHeader";

const works = [
  { id: "lava", title: "熔岩雪脊滑雪服", meta: "服装 · 雪山系列", image: require("../../../assets/ski-lava-ridge.webp") },
  { id: "shell", title: "夜航几何机能外套", meta: "服装 · 三层防水机能尼龙", image: require("../../../assets/technical-shell-black.webp") },
  { id: "bag", title: "烟雾新月手袋", meta: "配饰 · 柔雾皮革", image: require("../../../assets/crescent-bag-smoke.webp") },
] as const;
const contentTypes = ["作品", "场景", "视频"] as const;
const statusFilters = ["全部", "未发布", "待审核", "已发布", "审核未通过", "已撤回"] as const;
const publicationRecords = [
  { id: "pub-1", title: "夜航几何机能外套", type: "作品", status: "已发布", note: "2026-08-18 公开发布" },
  { id: "pub-2", title: "雪场落日穿搭", type: "场景", status: "待审核", note: "2026-08-19 提交审核" },
  { id: "pub-3", title: "暮色渐变制作记录", type: "视频", status: "审核未通过", note: "原因：封面中的品牌标识需补充授权说明" },
  { id: "pub-4", title: "城市夜行造型", type: "场景", status: "已撤回", note: "2026-08-16 主动撤回" },
] as const;

export function ContentPublishingScreen({ onBack }: { onBack: () => void }) {
  const { cancelTimeout, scheduleTimeout } = useManagedTimeouts();
  const [selectedWork, setSelectedWork] = useState<(typeof works)[number]["id"]>("lava");
  const [contentType, setContentType] = useState<(typeof contentTypes)[number]>("作品");
  const [title, setTitle] = useState("熔岩雪脊滑雪服 · 我的雪场版本");
  const [body, setBody] = useState("以熔岩红、雪脊线条和银灰反光细节完成的专属滑雪服设计。");
  const [statusFilter, setStatusFilter] = useState<(typeof statusFilters)[number]>("全部");
  const [notice, setNotice] = useState("");
  const selected = works.find((work) => work.id === selectedWork) ?? works[0];
  const records = useMemo(() => statusFilter === "全部" ? publicationRecords : publicationRecords.filter((record) => record.status === statusFilter), [statusFilter]);
  const canSubmit = title.trim().length >= 4 && body.trim().length >= 10;
  const flash = (message: string) => {
    setNotice(message);
    scheduleTimeout("notice", () => setNotice(""), 2400);
  };
  const dismissNotice = () => { cancelTimeout("notice"); setNotice(""); };

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="我的" title="内容发布" subtitle="作品、场景与视频的审核状态" onBack={onBack} />
      {notice ? <Pressable accessibilityHint="关闭提示" accessibilityLiveRegion="polite" accessibilityRole="button" onPress={dismissNotice} style={styles.notice}><Text style={styles.noticeText}>{notice}</Text></Pressable> : null}
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.guard}><Text style={styles.guardLabel}>发布服务边界</Text><Text style={styles.guardTitle}>当前只验证内容发布 UI</Text><Text style={styles.guardBody}>提交、撤回与申诉不会伪造服务端成功；接入内容服务后以审核记录为准。</Text></View>

        <Section title="选择要发布的创作" subtitle="从“我的创作”选择一个可公开版本">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.workList}>
            {works.map((work) => <Pressable key={work.id} accessibilityRole="button" accessibilityState={{ selected: work.id === selectedWork }} onPress={() => setSelectedWork(work.id)} style={({ pressed }) => [styles.workCard, work.id === selectedWork && styles.workCardActive, pressed && styles.pressed]}><Image source={work.image} style={styles.workImage} /><View style={styles.workCopy}><Text numberOfLines={1} style={styles.workTitle}>{work.title}</Text><Text numberOfLines={1} style={styles.workMeta}>{work.meta}</Text></View>{work.id === selectedWork ? <View style={styles.selectedBadge}><AppIcon color={colors.inverse} name="check" size={13} /></View> : null}</Pressable>)}
          </ScrollView>
        </Section>

        <Section title="公开内容" subtitle={`将发布：${selected.title}`}>
          <View accessibilityRole="tablist" style={styles.typeRow}>{contentTypes.map((type) => <Pressable key={type} accessibilityRole="tab" accessibilityState={{ selected: type === contentType }} onPress={() => setContentType(type)} style={[styles.typeButton, type === contentType && styles.typeButtonActive]}><Text style={[styles.typeText, type === contentType && styles.typeTextActive]}>{type}</Text></Pressable>)}</View>
          <Text style={styles.fieldLabel}>公开标题 <Text style={styles.counter}>{title.length}/80</Text></Text>
          <TextInput accessibilityLabel="公开标题" maxLength={80} value={title} onChangeText={setTitle} placeholder="输入对所有人可见的标题" placeholderTextColor={colors.quiet} style={styles.input} />
          <Text style={styles.fieldLabel}>内容说明 <Text style={styles.counter}>{body.length}/500</Text></Text>
          <TextInput accessibilityLabel="内容说明" maxLength={500} multiline value={body} onChangeText={setBody} placeholder="介绍设计灵感、材质或场景" placeholderTextColor={colors.quiet} style={[styles.input, styles.textarea]} />
          <View style={styles.reviewNote}><Text style={styles.reviewNoteTitle}>提交前检查</Text><Text style={styles.reviewNoteBody}>不得包含未授权品牌、隐私信息或误导性的生产与价格说明；审核不通过时可修改后重提或申请复核。</Text></View>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: !canSubmit }} disabled={!canSubmit} onPress={() => flash(`“${title.trim()}”的提交界面已验证；当前未发送到审核服务`)} style={[styles.primaryButton, !canSubmit && styles.buttonDisabled]}><Text style={styles.primaryButtonText}>提交审核</Text></Pressable>
        </Section>

        <Section title="发布记录" subtitle="按审核状态查看、撤回或复核">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>{statusFilters.map((filter) => <Pressable key={filter} accessibilityRole="button" accessibilityState={{ selected: filter === statusFilter }} onPress={() => setStatusFilter(filter)} style={[styles.filter, filter === statusFilter && styles.filterActive]}><Text style={[styles.filterText, filter === statusFilter && styles.filterTextActive]}>{filter}</Text></Pressable>)}</ScrollView>
          {records.length ? records.map((record) => <View key={record.id} style={styles.record}><View style={styles.recordTop}><View style={styles.recordCopy}><Text style={styles.recordTitle}>{record.title}</Text><Text style={styles.recordMeta}>{record.type} · {record.note}</Text></View><StatusPill status={record.status} /></View>{record.status === "审核未通过" ? <Pressable accessibilityRole="button" onPress={() => flash("复核申请界面已验证；当前未提交到平台审核队列")} style={styles.recordAction}><Text style={styles.recordActionText}>申请平台复核</Text></Pressable> : record.status === "已发布" || record.status === "待审核" ? <Pressable accessibilityRole="button" onPress={() => flash("撤回确认界面已验证；当前未改变服务端状态")} style={styles.recordAction}><Text style={styles.recordActionText}>撤回内容</Text></Pressable> : null}</View>) : <View style={styles.empty}><Text style={styles.emptyTitle}>暂无{statusFilter}内容</Text><Text style={styles.emptyBody}>切换其他状态，或完成上方表单后提交审核。</Text></View>}
        </Section>
      </ScrollView>
    </View>
  );
}

function Section({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return <View style={styles.section}><Text style={styles.sectionTitle}>{title}</Text><Text style={styles.sectionSubtitle}>{subtitle}</Text><View style={styles.sectionBody}>{children}</View></View>;
}
function StatusPill({ status }: { status: string }) {
  const warning = status === "待审核" || status === "审核未通过";
  const success = status === "已发布";
  return <View style={[styles.status, warning && styles.statusWarning, success && styles.statusSuccess]}><Text style={[styles.statusText, warning && styles.statusTextWarning, success && styles.statusTextSuccess]}>{status}</Text></View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.lg, paddingBottom: 36 },
  notice: { marginHorizontal: spacing.lg, marginTop: 8, borderRadius: radii.md, backgroundColor: colors.ink, paddingHorizontal: 14, paddingVertical: 11 },
  noticeText: { ...typography.small, color: colors.inverse, fontWeight: "800" },
  guard: { borderRadius: 22, backgroundColor: colors.ink, padding: 18, marginBottom: 14 },
  guardLabel: { ...typography.utility, color: "#6EE7B7", fontWeight: "900", letterSpacing: 1 },
  guardTitle: { ...typography.heading, color: colors.inverse, marginTop: 6 },
  guardBody: { ...typography.small, color: colors.inverseMuted, marginTop: 6 },
  section: { borderRadius: 22, backgroundColor: colors.surface, padding: 15, marginBottom: 14, ...shadows.card },
  sectionTitle: { ...typography.heading, color: colors.ink },
  sectionSubtitle: { ...typography.small, color: colors.muted, marginTop: 4 },
  sectionBody: { marginTop: 14 },
  workList: { gap: 10, paddingRight: 2 },
  workCard: { width: 205, borderRadius: 16, borderWidth: 2, borderColor: colors.line, overflow: "hidden", backgroundColor: colors.surface },
  workCardActive: { borderColor: colors.teal },
  workImage: { width: "100%", height: 118 },
  workCopy: { padding: 10 },
  workTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  workMeta: { ...typography.utility, color: colors.muted, marginTop: 3 },
  selectedBadge: { position: "absolute", top: 8, right: 8, width: 26, height: 26, borderRadius: 13, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.68 },
  typeRow: { flexDirection: "row", backgroundColor: colors.softFill, borderRadius: radii.md, padding: 4, marginBottom: 14 },
  typeButton: { flex: 1, minHeight: touchTargets.minimum, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  typeButtonActive: { backgroundColor: colors.surface, ...shadows.card },
  typeText: { ...typography.small, color: colors.muted, fontWeight: "800" },
  typeTextActive: { color: colors.ink },
  fieldLabel: { ...typography.label, color: colors.secondaryInk, marginBottom: 6, marginTop: 4 },
  counter: { color: colors.muted, fontWeight: "500" },
  input: { minHeight: 48, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.raisedSurface, color: colors.ink, paddingHorizontal: 12, ...typography.small, marginBottom: 12 },
  textarea: { minHeight: 112, paddingTop: 12, textAlignVertical: "top" },
  reviewNote: { borderRadius: radii.md, backgroundColor: colors.softFill, padding: 12, marginBottom: 12 },
  reviewNoteTitle: { ...typography.label, color: colors.ink, fontWeight: "900" },
  reviewNoteBody: { ...typography.small, color: colors.muted, marginTop: 4 },
  primaryButton: { minHeight: 50, borderRadius: 16, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  primaryButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  buttonDisabled: { opacity: 0.38 },
  filterRow: { gap: 8, paddingBottom: 12 },
  filter: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  filterActive: { backgroundColor: colors.ink },
  filterText: { ...typography.label, color: colors.muted },
  filterTextActive: { color: colors.inverse },
  record: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingVertical: 13 },
  recordTop: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  recordCopy: { flex: 1 },
  recordTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  recordMeta: { ...typography.utility, color: colors.muted, marginTop: 4 },
  status: { borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: 9, paddingVertical: 5 },
  statusWarning: { backgroundColor: "#FFFBEB" },
  statusSuccess: { backgroundColor: "#ECFDF5" },
  statusText: { ...typography.utility, color: colors.muted, fontWeight: "900" },
  statusTextWarning: { color: colors.warning },
  statusTextSuccess: { color: colors.success },
  recordAction: { alignSelf: "flex-start", minHeight: touchTargets.minimum, borderRadius: 11, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 11, marginTop: 9, alignItems: "center", justifyContent: "center" },
  recordActionText: { ...typography.label, color: colors.secondaryInk, fontWeight: "800" },
  empty: { alignItems: "center", paddingVertical: 28 },
  emptyTitle: { ...typography.heading, color: colors.ink },
  emptyBody: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: 5 },
});
