import { useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import type { DemoCatalogProduct } from "../../shared/catalog/demoCatalog";
import { demoOrders } from "../../shared/catalog/demoOrders";
import { useManagedTimeouts } from "../../shared/lifecycle/useManagedTimeouts";
import { colors, radii, shadows, spacing, typography } from "../../shared/theme/tokens";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { ShareSheet } from "../../shared/ui/ShareSheet";

const orderSteps = ["待支付", "订单确认", "材料准备", "制作中", "品质检测", "已发货", "已完成"] as const;

type OrderDetailScreenProps = {
  orderId: string;
  items: readonly DemoCatalogProduct[];
  quantities: Record<string, number>;
  total: number;
  onAfterSales: () => void;
  onBack: () => void;
  onBuyAgain: () => void;
};

export function OrderDetailScreen({ orderId, items, quantities, total, onAfterSales, onBack, onBuyAgain }: OrderDetailScreenProps) {
  const { scheduleTimeout } = useManagedTimeouts();
  const existingOrder = demoOrders.find((order) => order.number === orderId);
  const currentStep = existingOrder?.progress ?? 0;
  const orderTotal = existingOrder?.price ?? total;
  const [notice, setNotice] = useState("");
  const [shareVisible, setShareVisible] = useState(false);
  const showNotice = (message: string) => { setNotice(message); scheduleTimeout("notice", () => setNotice(""), 1600); };
  const productRows = existingOrder ? (
    <View style={styles.orderProduct}>
      <Image source={existingOrder.image} style={styles.orderProductImage} />
      <View style={styles.orderProductCopy}><Text style={styles.orderProductTitle}>{existingOrder.title}</Text><Text style={styles.orderProductMeta}>规格：{existingOrder.variant}</Text><Text style={styles.orderProductMeta}>¥{existingOrder.price.toLocaleString("zh-CN")} × 1</Text></View>
      <Text style={styles.orderProductPrice}>¥{existingOrder.price.toLocaleString("zh-CN")}</Text>
    </View>
  ) : items.map((item) => (
    <View key={item.id} style={styles.orderProduct}>
      <Image source={item.image} style={styles.orderProductImage} />
      <View style={styles.orderProductCopy}><Text style={styles.orderProductTitle}>{item.title}</Text><Text style={styles.orderProductMeta}>规格：{item.variant}</Text><Text style={styles.orderProductMeta}>¥{item.price.toLocaleString("zh-CN")} × {quantities[item.id] ?? 1}</Text></View>
      <Text style={styles.orderProductPrice}>¥{(item.price * (quantities[item.id] ?? 1)).toLocaleString("zh-CN")}</Text>
    </View>
  ));
  const actions = [
    { icon: "▱", label: "联系客服", onPress: () => showNotice("客服能力尚未接入 Development Build") },
    { icon: "↗", label: "分享订单", onPress: () => setShareVisible(true) },
    { icon: "↺", label: "申请售后", onPress: onAfterSales },
    { icon: "↻", label: "再次购买", onPress: onBuyAgain },
  ] as const;

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="我的订单" title="订单详情" subtitle={orderId} onBack={onBack} />
      {notice ? <View accessibilityLiveRegion="polite" style={styles.orderNotice}><Text style={styles.orderNoticeText}>{notice}</Text></View> : null}
      <ScrollView contentContainerStyle={styles.orderDetailContent} showsVerticalScrollIndicator={false}>
        <View style={styles.pendingPayment}><Text style={styles.pendingPaymentTitle}>本地演示订单</Text><Text style={styles.pendingPaymentBody}>未连接真实订单、库存、支付或物流服务。</Text></View>
        <View style={styles.orderHero}><View style={styles.orderHeroIcon}><Text style={styles.orderHeroIconText}>✦</Text></View><View style={styles.orderHeroCopy}><Text style={styles.orderHeroTitle}>{existingOrder?.state ?? "待支付"}</Text><Text style={styles.orderHeroBody}>{existingOrder?.arrival ?? "本地待支付演示单，未提交真实订单服务"}</Text></View></View>
        {!existingOrder ? <View style={styles.pendingPayment}><Text style={styles.pendingPaymentTitle}>pending_payment / unpaid</Text><Text style={styles.pendingPaymentBody}>微信或支付宝当前只记录支付偏好；未接通真实渠道前，订单不会标记为已支付，也不会进入制作。</Text></View> : null}
        <View style={styles.orderSection}>
          <Text style={styles.orderSectionTitle}>制作进度</Text>
          {orderSteps.map((step, index) => {
            const done = index < currentStep;
            const current = index === currentStep;
            return <View key={step} style={styles.timelineRow}><View style={styles.timelineRail}><View style={[styles.timelineDot, (done || current) && styles.timelineDotDone]}><Text style={[styles.timelineDotText, (done || current) && styles.timelineDotTextDone]}>{done ? "✓" : index + 1}</Text></View>{index < orderSteps.length - 1 ? <View style={[styles.timelineLine, done && styles.timelineLineDone]} /> : null}</View><View style={styles.timelineCopy}><Text style={[styles.timelineTitle, !(done || current) && styles.timelineTitleMuted]}>{step}</Text>{current ? <Text style={styles.timelineCurrent}>{!existingOrder && index === 0 ? "等待支付" : "进行中"}</Text> : null}{done && index === currentStep - 1 ? <Text style={styles.timelineDone}>已完成</Text> : null}</View></View>;
          })}
        </View>
        <View style={styles.orderSection}><Text style={styles.orderSectionTitle}>商品明细</Text>{productRows}<MetaRow label="订单合计" value={`¥${orderTotal.toLocaleString("zh-CN")}`} /><MetaRow label="下单时间" value={existingOrder?.date ?? "2026-08-20"} /><MetaRow label="快递单号" value={existingOrder?.progress === 6 ? "SF1234567890" : "制作完成后更新"} /><MetaRow label="预计到达" value={existingOrder?.arrival.replace(/^预计\s*/, "") ?? "支付确认后计算"} /></View>
        <View style={styles.orderActions}>{actions.map((action) => <Pressable key={action.label} accessibilityRole="button" onPress={action.onPress} style={({ pressed }) => [styles.orderAction, pressed && styles.pressed]}><Text style={styles.orderActionIcon}>{action.icon}</Text><Text style={styles.orderActionText}>{action.label}</Text></Pressable>)}</View>
      </ScrollView>
      <ShareSheet onClose={() => setShareVisible(false)} title={`订单 ${orderId}`} visible={shareVisible} />
    </View>
  );
}

function MetaRow({ label, value }: { label: string; value: string }) {
  return <View style={styles.metaRow}><Text style={styles.metaLabel}>{label}</Text><Text style={styles.metaValue}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  orderDetailContent: { padding: spacing.lg, paddingBottom: 24 },
  orderNotice: { position: "absolute", top: 72, alignSelf: "center", zIndex: 20, borderRadius: radii.pill, backgroundColor: colors.darkGlass, paddingHorizontal: 13, paddingVertical: 8 },
  orderNoticeText: { ...typography.label, color: colors.inverse },
  orderHero: { minHeight: 82, borderRadius: 18, backgroundColor: colors.ink, padding: 15, flexDirection: "row", alignItems: "center" },
  orderHeroIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: "rgba(255,255,255,0.18)", alignItems: "center", justifyContent: "center", marginRight: 11 },
  orderHeroIconText: { color: colors.inverse, fontSize: 17, lineHeight: 20 },
  orderHeroCopy: { flex: 1, minWidth: 0 },
  orderHeroTitle: { ...typography.heading, color: colors.inverse },
  orderHeroBody: { ...typography.small, color: colors.inverseMuted, marginTop: 2 },
  orderSection: { borderRadius: 18, backgroundColor: colors.surface, padding: 15, marginTop: 13, ...shadows.card },
  orderSectionTitle: { ...typography.heading, color: colors.ink, marginBottom: 14 },
  timelineRow: { minHeight: 48, flexDirection: "row" },
  timelineRail: { width: 28, alignItems: "center" },
  timelineDot: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  timelineDotDone: { backgroundColor: colors.ink },
  timelineDotText: { ...typography.utility, color: colors.muted },
  timelineDotTextDone: { color: colors.inverse },
  timelineLine: { flex: 1, width: 2, backgroundColor: colors.softFill, marginVertical: 2 },
  timelineLineDone: { backgroundColor: colors.ink },
  timelineCopy: { flex: 1, paddingLeft: 8, paddingBottom: 10 },
  timelineTitle: { ...typography.small, color: colors.ink, fontWeight: "800" },
  timelineTitleMuted: { color: colors.muted },
  timelineCurrent: { ...typography.utility, color: colors.info, marginTop: 2 },
  timelineDone: { ...typography.utility, color: colors.muted, marginTop: 2 },
  pendingPayment: { borderRadius: 16, borderWidth: 1, borderColor: "#FDE68A", backgroundColor: "#FFFBEB", padding: 13, marginBottom: 13 },
  pendingPaymentTitle: { ...typography.label, color: colors.warning, fontWeight: "900" },
  pendingPaymentBody: { ...typography.small, color: colors.warning, marginTop: 4 },
  orderProduct: { minHeight: 78, borderRadius: 14, backgroundColor: colors.softFill, padding: 9, flexDirection: "row", alignItems: "center", marginBottom: 8 },
  orderProductImage: { width: 56, height: 58, borderRadius: 11 },
  orderProductCopy: { flex: 1, minWidth: 0, marginLeft: 9 },
  orderProductTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  orderProductMeta: { ...typography.utility, color: colors.muted, marginTop: 3 },
  orderProductPrice: { ...typography.small, color: colors.ink, fontWeight: "900" },
  metaRow: { minHeight: 40, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  metaLabel: { ...typography.small, color: colors.muted },
  metaValue: { ...typography.small, color: colors.ink, fontWeight: "800", flexShrink: 1, textAlign: "right" },
  orderActions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 8, marginTop: 13 },
  orderAction: { width: "48.7%", minHeight: 68, borderRadius: 15, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadows.card },
  orderActionIcon: { color: colors.info, fontSize: 17, lineHeight: 20 },
  orderActionText: { ...typography.label, color: colors.secondaryInk, marginTop: 5 },
  pressed: { opacity: 0.62 },
});
