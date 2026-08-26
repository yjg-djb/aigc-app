import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";

export function AfterSalesScreen({ orderId, onBack }: { readonly orderId: string; readonly onBack: () => void }) {
  const hasOrder = Boolean(orderId);
  return (
    <View style={styles.screen}>
      <DetailHeader backLabel={hasOrder ? "订单详情" : "我的订单"} title="退款/售后" subtitle="真实服务尚未开放" onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View accessibilityLiveRegion="polite" accessibilityRole="summary" style={styles.guard}>
          <Text style={styles.eyebrow}>AUTHORITATIVE SERVICE REQUIRED</Text>
          <Text accessibilityRole="header" style={styles.title}>当前不能提交售后申请</Text>
          <Text style={styles.body}>本页不会模拟退款成功，也不会根据客户端订单状态推断退款资格、金额或处理结果。</Text>
        </View>

        <View style={styles.referenceCard}>
          <Text style={styles.referenceLabel}>订单引用</Text>
          <Text selectable style={styles.referenceValue}>{hasOrder ? orderId : "尚未选择真实订单"}</Text>
          <Text style={styles.referenceBody}>{hasOrder ? "该标识仅用于页面上下文；当前未向售后服务提交。" : "请返回订单中心并打开一笔真实订单。"}</Text>
        </View>

        <View style={styles.boundaryCard}>
          <Text accessibilityRole="header" style={styles.boundaryTitle}>后续开放条件</Text>
          <BoundaryRow label="申请资格" value="订单服务权威判断" />
          <BoundaryRow label="可退金额" value="订单与支付服务共同确认" />
          <BoundaryRow label="处理状态" value="售后服务重新读取" />
          <BoundaryRow label="退款结果" value="最终以平台审核和原支付渠道状态为准" />
        </View>

        <Pressable accessibilityRole="button" accessibilityState={{ disabled: true }} disabled style={styles.disabledAction}><Text style={styles.disabledActionText}>真实售后提交未开放</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={onBack} style={({ pressed }) => [styles.backAction, pressed && styles.pressed]}><Text style={styles.backActionText}>返回订单</Text></Pressable>
      </ScrollView>
    </View>
  );
}

function BoundaryRow({ label, value }: { readonly label: string; readonly value: string }) {
  return <View style={styles.row}><Text style={styles.rowLabel}>{label}</Text><Text style={styles.rowValue}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { flexGrow: 1, padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md },
  guard: { borderRadius: radii.lg, backgroundColor: colors.ink, padding: spacing.md },
  eyebrow: { ...typography.utility, color: colors.inverseQuiet, letterSpacing: 0.8 },
  title: { ...typography.title, color: colors.inverse, marginTop: spacing.xs },
  body: { ...typography.body, color: colors.inverseMuted, marginTop: spacing.xs },
  referenceCard: { borderRadius: radii.lg, backgroundColor: colors.infoSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.info, padding: spacing.md },
  referenceLabel: { ...typography.small, color: colors.info },
  referenceValue: { ...typography.heading, color: colors.ink, marginTop: spacing.xxs },
  referenceBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  boundaryCard: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md },
  boundaryTitle: { ...typography.heading, color: colors.ink, marginBottom: spacing.xs },
  row: { minHeight: touchTargets.minimum, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", gap: spacing.md },
  rowLabel: { ...typography.small, color: colors.muted, width: 72 },
  rowValue: { ...typography.body, color: colors.secondaryInk, flex: 1, textAlign: "right" },
  disabledAction: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.subduedFill, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  disabledActionText: { ...typography.label, color: colors.quiet },
  backAction: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  backActionText: { ...typography.label, color: colors.inverse },
  pressed: { opacity: 0.68 },
});
