import { useMemo, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { demoOrders } from "../../shared/catalog/demoOrders";
import { useManagedTimeouts } from "../../shared/lifecycle/useManagedTimeouts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { DetailHeader } from "../../shared/ui/DetailHeader";

const serviceTypes = ["仅退款", "取消并退款", "退货退款", "换货", "补发"] as const;
const reasons = ["商品或定制内容不符", "制作进度异常", "物流破损或缺件", "尺寸或规格问题", "其他"] as const;
const serviceRecords = [
  { id: "as-1", number: "AS20260709001", title: "极简耳饰套装", type: "换货", status: "商家处理中", note: "预计 48 小时内响应" },
  { id: "as-2", number: "AS20260630008", title: "星月项链 · 45cm", type: "补发", status: "已完成", note: "补发物流 SF1234567890" },
  { id: "as-3", number: "AS20260618003", title: "猫爪银戒 · 12号", type: "仅退款", status: "商家已拒绝", note: "定制商品已进入制作，需补充问题凭证" },
] as const;

export function AfterSalesScreen({ orderId, onBack }: { orderId: string; onBack: () => void }) {
  const { cancelTimeout, scheduleTimeout } = useManagedTimeouts();
  const order = demoOrders.find((item) => item.number === orderId) ?? demoOrders[0]!;
  const [activeTab, setActiveTab] = useState<"申请售后" | "处理记录">("申请售后");
  const [serviceType, setServiceType] = useState<(typeof serviceTypes)[number]>("仅退款");
  const [reason, setReason] = useState<(typeof reasons)[number]>("商品或定制内容不符");
  const [detail, setDetail] = useState("");
  const [notice, setNotice] = useState("");
  const eligible = order.progress > 0;
  const canSubmit = eligible && detail.trim().length >= 4;
  const refundAmount = useMemo(() => `¥${order.price.toLocaleString("zh-CN")}`, [order.price]);
  const flash = (message: string) => {
    setNotice(message);
    scheduleTimeout("notice", () => setNotice(""), 2400);
  };
  const dismissNotice = () => { cancelTimeout("notice"); setNotice(""); };

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="订单详情" title="售后服务" subtitle={`${order.number} · 按履约单申请`} onBack={onBack} />
      {notice ? <Pressable accessibilityHint="关闭提示" accessibilityLiveRegion="polite" accessibilityRole="button" onPress={dismissNotice} style={styles.notice}><Text style={styles.noticeText}>{notice}</Text></Pressable> : null}
      <View accessibilityRole="tablist" style={styles.tabs}>{(["申请售后", "处理记录"] as const).map((tab) => <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected: activeTab === tab }} onPress={() => setActiveTab(tab)} style={[styles.tab, activeTab === tab && styles.tabActive]}><Text style={[styles.tabText, activeTab === tab && styles.tabTextActive]}>{tab}</Text></Pressable>)}</View>

      {activeTab === "申请售后" ? (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={styles.guard}><Text style={styles.guardLabel}>售后服务边界</Text><Text style={styles.guardTitle}>当前只验证申请与状态 UI</Text><Text style={styles.guardBody}>金额、责任和退款结果必须由订单与支付服务确认。本页不会模拟退款成功。</Text></View>
          <View style={styles.orderCard}><Image source={order.image} style={styles.orderImage} /><View style={styles.orderCopy}><Text style={styles.orderStore}>Z.D.Y LAB 履约单</Text><Text numberOfLines={1} style={styles.orderTitle}>{order.title}</Text><Text style={styles.orderMeta}>{order.variant} · {order.state}</Text></View><Text style={styles.orderPrice}>{refundAmount}</Text></View>

          {!eligible ? <View style={styles.blocked}><Text style={styles.blockedTitle}>当前订单不可申请售后</Text><Text style={styles.blockedBody}>待支付订单请先在订单详情取消；支付与订单状态更新后再判断可申请范围。</Text></View> : null}

          <Section title="选择服务类型" subtitle="不同履约阶段可用类型由服务端最终判断">
            <View style={styles.optionGrid}>{serviceTypes.map((type) => <Pressable key={type} accessibilityRole="button" accessibilityState={{ selected: type === serviceType }} onPress={() => setServiceType(type)} style={[styles.option, type === serviceType && styles.optionActive]}><Text style={[styles.optionText, type === serviceType && styles.optionTextActive]}>{type}</Text></Pressable>)}</View>
          </Section>

          <Section title="问题说明" subtitle="请描述具体问题，并避免填写账号密码等敏感信息">
            <Text style={styles.fieldLabel}>申请原因</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.reasonRow}>{reasons.map((item) => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: item === reason }} onPress={() => setReason(item)} style={[styles.reason, item === reason && styles.reasonActive]}><Text style={[styles.reasonText, item === reason && styles.reasonTextActive]}>{item}</Text></Pressable>)}</ScrollView>
            <View style={styles.fieldTop}><Text style={styles.fieldLabel}>详细说明</Text><Text style={styles.counter}>{detail.length}/500</Text></View>
            <TextInput accessibilityLabel="售后详细说明" maxLength={500} multiline value={detail} onChangeText={setDetail} placeholder="至少 4 个字，例如：收到后发现右侧反光条断开" placeholderTextColor={colors.quiet} style={styles.textarea} />
            <Pressable accessibilityHint="媒体适配器尚未接入，当前不会上传文件" accessibilityRole="button" onPress={() => flash("图片与视频需通过媒体适配器上传；当前开发构建尚未接入，不会伪造附件成功")} style={({ pressed }) => [styles.upload, pressed && styles.pressed]}><AppIcon color={colors.muted} name="plus" size={24} /><View><Text style={styles.uploadTitle}>添加图片或视频凭证</Text><Text style={styles.uploadBody}>最多 9 张图片或 1 段视频 · 当前不可用</Text></View></Pressable>
          </Section>

          <Section title="退款与处理范围" subtitle="最终以平台审核和原支付渠道状态为准">
            <Meta label="申请金额上限" value={refundAmount} /><Meta label="服务范围" value="Z.D.Y LAB 履约单" /><Meta label="预计商家响应" value="48 小时" /><Meta label="平台介入" value="商家拒绝后可申请" />
          </Section>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: !canSubmit }} disabled={!canSubmit} onPress={() => flash(`${serviceType}申请界面已验证；当前未向售后服务提交`)} style={[styles.primaryButton, !canSubmit && styles.buttonDisabled]}><Text style={styles.primaryButtonText}>提交售后申请</Text></Pressable>
          <Text style={styles.submitHint}>{detail.trim().length < 4 ? "请填写至少 4 个字的问题说明" : "提交后以服务端生成的售后单号为准"}</Text>
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.timelineInfo}><Text style={styles.timelineInfoTitle}>售后处理记录</Text><Text style={styles.timelineInfoBody}>展示商家处理、物流、退款和平台复核状态；本地操作不改变真实订单。</Text></View>
          {serviceRecords.map((record) => <View key={record.id} style={styles.record}><View style={styles.recordHeader}><View style={styles.recordCopy}><Text style={styles.recordNumber}>{record.number}</Text><Text style={styles.recordTitle}>{record.title}</Text></View><StatusPill status={record.status} /></View><Text style={styles.recordMeta}>{record.type} · {record.note}</Text><View style={styles.recordActions}>{record.status === "商家已拒绝" ? <Pressable accessibilityRole="button" onPress={() => flash("平台复核界面已验证；当前未进入真实审核队列")} style={styles.recordButton}><Text style={styles.recordButtonText}>申请平台复核</Text></Pressable> : null}{record.status === "商家处理中" ? <Pressable accessibilityRole="button" onPress={() => flash("撤回确认界面已验证；当前未撤回服务端申请")} style={styles.recordButton}><Text style={styles.recordButtonText}>撤回申请</Text></Pressable> : null}<Pressable accessibilityRole="button" onPress={() => flash("售后详情时间线已展开（演示数据）")} style={styles.recordButton}><Text style={styles.recordButtonText}>查看详情</Text></Pressable></View></View>)}
        </ScrollView>
      )}
    </View>
  );
}

function Section({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return <View style={styles.section}><Text style={styles.sectionTitle}>{title}</Text><Text style={styles.sectionSubtitle}>{subtitle}</Text><View style={styles.sectionBody}>{children}</View></View>;
}
function Meta({ label, value }: { label: string; value: string }) { return <View style={styles.meta}><Text style={styles.metaLabel}>{label}</Text><Text style={styles.metaValue}>{value}</Text></View>; }
function StatusPill({ status }: { status: string }) {
  const danger = status === "商家已拒绝";
  const success = status === "已完成";
  return <View style={[styles.status, danger && styles.statusDanger, success && styles.statusSuccess]}><Text style={[styles.statusText, danger && styles.statusTextDanger, success && styles.statusTextSuccess]}>{status}</Text></View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  tabs: { flexDirection: "row", marginHorizontal: spacing.lg, marginTop: 8, padding: 4, borderRadius: radii.md, backgroundColor: colors.softFill },
  tab: { flex: 1, minHeight: touchTargets.minimum, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  tabActive: { backgroundColor: colors.surface, ...shadows.card },
  tabText: { ...typography.small, color: colors.muted, fontWeight: "800" },
  tabTextActive: { color: colors.ink },
  notice: { marginHorizontal: spacing.lg, marginTop: 8, borderRadius: radii.md, backgroundColor: colors.ink, paddingHorizontal: 14, paddingVertical: 11 },
  noticeText: { ...typography.small, color: colors.inverse, fontWeight: "800" },
  content: { padding: spacing.lg, paddingBottom: 36 },
  guard: { borderRadius: 22, backgroundColor: colors.ink, padding: 18, marginBottom: 13 },
  guardLabel: { ...typography.utility, color: "#6EE7B7", fontWeight: "900", letterSpacing: 1 },
  guardTitle: { ...typography.heading, color: colors.inverse, marginTop: 6 },
  guardBody: { ...typography.small, color: colors.inverseMuted, marginTop: 6 },
  orderCard: { minHeight: 88, borderRadius: 20, backgroundColor: colors.surface, padding: 11, flexDirection: "row", alignItems: "center", ...shadows.card },
  orderImage: { width: 65, height: 66, borderRadius: 14 },
  orderCopy: { flex: 1, minWidth: 0, marginLeft: 10 },
  orderStore: { ...typography.utility, color: colors.teal, fontWeight: "900" },
  orderTitle: { ...typography.small, color: colors.ink, fontWeight: "900", marginTop: 3 },
  orderMeta: { ...typography.utility, color: colors.muted, marginTop: 3 },
  orderPrice: { ...typography.small, color: colors.ink, fontWeight: "900" },
  blocked: { borderRadius: radii.md, backgroundColor: colors.roseSoft, borderWidth: 1, borderColor: "#FECDD3", padding: 13, marginTop: 13 },
  blockedTitle: { ...typography.small, color: colors.rose, fontWeight: "900" },
  blockedBody: { ...typography.small, color: colors.rose, marginTop: 4 },
  section: { borderRadius: 20, backgroundColor: colors.surface, padding: 15, marginTop: 13, ...shadows.card },
  sectionTitle: { ...typography.heading, color: colors.ink },
  sectionSubtitle: { ...typography.small, color: colors.muted, marginTop: 4 },
  sectionBody: { marginTop: 13 },
  optionGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  option: { minWidth: "30%", flexGrow: 1, minHeight: touchTargets.minimum, borderRadius: 13, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  optionActive: { backgroundColor: colors.ink },
  optionText: { ...typography.label, color: colors.secondaryInk },
  optionTextActive: { color: colors.inverse },
  fieldLabel: { ...typography.label, color: colors.secondaryInk },
  fieldTop: { flexDirection: "row", justifyContent: "space-between", marginTop: 15, marginBottom: 6 },
  counter: { ...typography.label, color: colors.muted },
  reasonRow: { gap: 8, paddingTop: 7 },
  reason: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  reasonActive: { backgroundColor: colors.infoSoft },
  reasonText: { ...typography.label, color: colors.muted },
  reasonTextActive: { color: colors.info },
  textarea: { minHeight: 116, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.raisedSurface, color: colors.ink, padding: 12, textAlignVertical: "top", ...typography.small },
  upload: { minHeight: 67, borderRadius: radii.md, borderWidth: 1, borderStyle: "dashed", borderColor: colors.strongLine, paddingHorizontal: 13, marginTop: 10, flexDirection: "row", alignItems: "center", gap: 11 },
  pressed: { opacity: 0.68 },
  uploadTitle: { ...typography.small, color: colors.secondaryInk, fontWeight: "800" },
  uploadBody: { ...typography.utility, color: colors.muted, marginTop: 2 },
  meta: { minHeight: 41, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  metaLabel: { ...typography.small, color: colors.muted },
  metaValue: { ...typography.small, color: colors.ink, fontWeight: "800", textAlign: "right", flexShrink: 1 },
  primaryButton: { minHeight: 52, borderRadius: 17, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginTop: 15 },
  primaryButtonText: { ...typography.body, color: colors.inverse, fontWeight: "900" },
  buttonDisabled: { opacity: 0.38 },
  submitHint: { ...typography.utility, color: colors.muted, textAlign: "center", marginTop: 7 },
  timelineInfo: { borderRadius: 20, backgroundColor: colors.infoSoft, padding: 15, marginBottom: 2 },
  timelineInfoTitle: { ...typography.heading, color: colors.info },
  timelineInfoBody: { ...typography.small, color: colors.info, marginTop: 4 },
  record: { borderRadius: 20, backgroundColor: colors.surface, padding: 15, marginTop: 12, ...shadows.card },
  recordHeader: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  recordCopy: { flex: 1 },
  recordNumber: { ...typography.utility, color: colors.muted },
  recordTitle: { ...typography.small, color: colors.ink, fontWeight: "900", marginTop: 3 },
  recordMeta: { ...typography.small, color: colors.muted, marginTop: 9 },
  status: { borderRadius: radii.pill, backgroundColor: colors.infoSoft, paddingHorizontal: 9, paddingVertical: 5 },
  statusDanger: { backgroundColor: colors.roseSoft },
  statusSuccess: { backgroundColor: "#ECFDF5" },
  statusText: { ...typography.utility, color: colors.info, fontWeight: "900" },
  statusTextDanger: { color: colors.rose },
  statusTextSuccess: { color: colors.success },
  recordActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 11 },
  recordButton: { minHeight: touchTargets.minimum, borderRadius: 12, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 11, alignItems: "center", justifyContent: "center" },
  recordButtonText: { ...typography.label, color: colors.secondaryInk, fontWeight: "800" },
});
