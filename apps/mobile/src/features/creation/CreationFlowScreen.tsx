import { useEffect, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import type { ProductEntryKey } from "../../platform/navigation/contract";
import type { ConsumerRoute } from "../../shared/navigation/routes";
import { useManagedTimeouts } from "../../shared/lifecycle/useManagedTimeouts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { DetailHeader } from "../../shared/ui/DetailHeader";

const options = [
  { id: 0, label: "方案 A", style: "雪场主视觉", score: 96, image: require("../../../assets/ski-lava-ridge.webp"), description: "保留现有版型和运动性能，用清晰主色建立雪场识别度，适合动态拍摄。" },
  { id: 1, label: "方案 B", style: "高对比拼色", score: 92, image: require("../../../assets/ski-polar-glacier.webp"), description: "使用更醒目的拼色与编号系统，强化团队感和远距离辨识度。" },
  { id: 2, label: "方案 C", style: "极简机能", score: 88, image: require("../../../assets/technical-shell-black.webp"), description: "减少装饰元素，以材质、结构线和小面积标识呈现机能感。" },
] as const;

const checks = [
  { label: "结构完整度", score: 98, note: "版型结构完整，主要受力区域符合制作要求。", ok: true },
  { label: "图案清晰度", score: 94, note: "高速运动场景下仍保留清晰识别。", ok: true },
  { label: "拼接耐用性", score: 78, note: "肩部连接处建议加宽 1.2mm。", ok: false },
  { label: "生产适配（未验证）", score: 0, note: "未连接供应链与检测服务，不能判定可以进入生产。", ok: false },
] as const;

type Props = {
  cartIds: readonly string[];
  route: ConsumerRoute;
  onAddToCart: (id: string) => void;
  onBack: () => void;
  onCheckout: () => void;
  onPush: (route: ConsumerRoute) => void;
  onNavigate: (entry: ProductEntryKey) => void;
};

export function CreationFlowScreen({ cartIds, route, onAddToCart, onBack, onCheckout, onPush, onNavigate }: Props) {
  const { cancelTimeout, scheduleTimeout } = useManagedTimeouts();
  const [selected, setSelected] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [optimized, setOptimized] = useState(false);

  useEffect(() => {
    if (route === "production-check") return;
    cancelTimeout("optimize");
    setOptimizing(false);
  }, [cancelTimeout, route]);

  if (route === "ai-results") {
    return <AIResults selected={selected} expanded={expanded} setSelected={setSelected} setExpanded={setExpanded} onBack={onBack} onContinue={() => onPush("created-product")} />;
  }
  if (route === "created-product") {
    return <CreatedProduct inCart={cartIds.includes("lava")} onAddCart={() => onAddToCart("lava")} onBack={onBack} onBuy={onCheckout} onCart={() => onPush("cart")} onStudio={() => onNavigate("studio")} />;
  }

  const runOptimize = () => {
    if (optimizing) return;
    setOptimizing(true);
    scheduleTimeout("optimize", () => { setOptimizing(false); setOptimized(true); setManualOpen(false); }, 900);
  };
  return <ProductionCheck manualOpen={manualOpen} optimized={optimized} optimizing={optimizing} onBack={onBack} onContinue={() => onNavigate("studio")} onOptimize={runOptimize} onToggleManual={() => setManualOpen((value) => !value)} />;
}

function AIResults({ selected, expanded, setSelected, setExpanded, onBack, onContinue }: { selected: number | null; expanded: number | null; setSelected: (value: number) => void; setExpanded: (value: number | null) => void; onBack: () => void; onContinue: () => void }) {
  return <View style={styles.screen}><DetailHeader backLabel="重新生成" title="AI 设计方案（演示）" subtitle="3 个本地视觉样例，用于验证选择流程" onBack={onBack} /><ScrollView contentContainerStyle={styles.resultsContent} showsVerticalScrollIndicator={false}><View style={styles.checkGuard}><Text style={styles.checkGuardTitle}>本地交互样例 · 未连接真实 Agent</Text><Text style={styles.checkGuardBody}>以下图片、匹配度、费用和周期不是服务端生成或评估结果。</Text></View><View style={styles.statsRow}>{[["3", "演示方案"], ["96%", "样例匹配"], ["7–14天", "样例周期"]].map(([value, label]) => <View key={label} style={styles.statCard}><Text style={styles.statValue}>{value}</Text><Text style={styles.statLabel}>{label}</Text></View>)}</View><View style={styles.recommendCard}><Text style={styles.recommendIcon}>✦</Text><View style={styles.recommendCopy}><Text style={styles.recommendTitle}>推荐先看方案 A</Text><Text style={styles.recommendBody}>它与当前模板和你的创作方向最匹配，也保留了继续调整的空间。</Text></View></View>{options.map((option) => <Pressable key={option.id} accessibilityRole="button" accessibilityState={{ selected: selected === option.id }} onPress={() => setSelected(option.id)} style={[styles.optionCard, selected === option.id && styles.optionCardSelected]}><View style={styles.optionImageWrap}><Image source={option.image} style={styles.optionImage} /><View style={styles.optionShade} /><View style={styles.optionBadges}><Tag label={option.label} inverse /><Tag label={option.style} inverse /></View>{selected === option.id ? <View style={styles.optionCheck}><Text style={styles.optionCheckText}>✓</Text></View> : null}<View style={styles.optionFooter}><View><Text style={styles.optionMaterial}>防水机能面料</Text><Text style={styles.optionPrice}>¥1,280</Text></View><View><Text style={styles.optionMatchLabel}>演示匹配</Text><Text style={styles.optionScore}>{option.score}<Text style={styles.optionScoreUnit}>%</Text></Text></View></View></View><View style={styles.optionCopy}><Text style={styles.optionDescription}>{option.description}</Text><View style={styles.optionMetaGrid}>{[["材质", "三层防水"], ["风格", option.style], ["可调整", "配色 / 图案"]].map(([label, value]) => <View key={label} style={styles.optionMeta}><Text style={styles.optionMetaLabel}>{label}</Text><Text numberOfLines={1} style={styles.optionMetaValue}>{value}</Text></View>)}</View><Pressable accessibilityRole="button" onPress={() => setExpanded(expanded === option.id ? null : option.id)} style={styles.detailToggle}><Text style={styles.detailToggleText}>查看详情 {expanded === option.id ? "⌃" : "⌄"}</Text></Pressable>{expanded === option.id ? <View style={styles.expandedDetails}><Meta label="基础模板" value="熔岩雪脊滑雪服" /><Meta label="建议风格" value={option.style} /><Meta label="可调整内容" value="配色 / 图案 / 标识" /><Meta label="样例周期" value="10–18 个工作日" /></View> : null}</View></Pressable>)}</ScrollView><View style={styles.footer}><Pressable accessibilityRole="button" accessibilityState={{ disabled: selected === null }} disabled={selected === null} onPress={onContinue} style={[styles.primaryButton, selected === null && styles.primaryDisabled]}><Text style={styles.primaryButtonText}>✦ 使用{selected === null ? "方案" : options[selected]?.label}查看演示作品</Text></Pressable><Text style={styles.footerHint}>仅验证结果页、试穿和购买入口，不会创建真实作品</Text></View></View>;
}

function CreatedProduct({ inCart, onBack, onBuy, onAddCart, onCart, onStudio }: { inCart: boolean; onBack: () => void; onBuy: () => void; onAddCart: () => void; onCart: () => void; onStudio: () => void }) {
  return <View style={styles.screen}>
    <ScrollView contentContainerStyle={styles.createdContent} showsVerticalScrollIndicator={false}>
      <View style={styles.createdHeroCard}>
        <Image accessibilityLabel="熔岩雪脊滑雪服" source={options[0].image} resizeMode="cover" style={styles.createdHeroImage} />
        <Pressable accessibilityRole="button" accessibilityLabel="返回创作" onPress={onBack} style={[styles.backCircle, styles.createdBack]}><AppIcon name="back" size={20} color={colors.ink} /></Pressable>
      </View>
      <View style={styles.createdHeroCopy}><Text style={styles.createdEyebrow}>滑雪服 · Z.D.Y LAB</Text><Text style={styles.createdTitle}>熔岩雪脊滑雪服 · 专属版</Text><Text style={styles.createdDescription}>雪场上的热爱，成为我的专属设计。</Text></View>
      <View style={styles.createdInfo}>
        <View style={styles.createdInfoHeader}><Text style={styles.createdInfoTitle}>产品信息</Text><Text style={styles.createdPrice}>¥1,280</Text></View>
        <View style={styles.attributeGrid}>{[["设计方案", "雪场主视觉"], ["材质", "三层防水"], ["颜色", "熔岩红 / 黑"], ["点缀", "银灰反光"], ["尺寸", "M"], ["位置", "胸前 / 袖口"]].map(([label, value]) => <View key={label} style={styles.attributeCard}><Text style={styles.attributeLabel}>{label}</Text><Text style={styles.attributeValue}>{value}</Text></View>)}</View>
        <Text style={styles.createdInfoBody}>设计预览，未提交制作或订单。</Text>
      </View>
    </ScrollView>
    <View style={styles.createdFooter}>
      <Pressable accessibilityRole="button" onPress={onBuy} style={styles.createdActionPrimary}><Text style={styles.createdActionPrimaryText}>购买</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={inCart ? onCart : onAddCart} style={[styles.createdAction, inCart && styles.createdActionDone]}><Text style={[styles.createdActionText, inCart && styles.createdActionTextDone]}>{inCart ? "已加购" : "购物车"}</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={onStudio} style={styles.createdAction}><Text style={styles.createdActionText}>去试穿</Text></Pressable>
    </View>
  </View>;
}

function ProductionCheck({ manualOpen, optimized, optimizing, onBack, onContinue, onOptimize, onToggleManual }: { manualOpen: boolean; optimized: boolean; optimizing: boolean; onBack: () => void; onContinue: () => void; onOptimize: () => void; onToggleManual: () => void }) {
  const shownChecks = checks.map((item) => optimized && item.label === "拼接耐用性" ? { ...item, score: 95, ok: true, note: "演示优化：连接处加厚至 1.2mm；未写入生产检测结果。" } : item);
  const overall = Math.round(shownChecks.reduce((sum, item) => sum + item.score, 0) / shownChecks.length);
  return <View style={styles.screen}><DetailHeader backLabel="返回方案选择" title="AI 品质检测（演示）" subtitle="熔岩雪脊滑雪服 · 方案 A · 雪场主视觉" onBack={onBack} /><ScrollView contentContainerStyle={styles.checkContent} showsVerticalScrollIndicator={false}><View style={styles.checkGuard}><Text style={styles.checkGuardTitle}>受控演示 · 未连接真实检测服务</Text><Text style={styles.checkGuardBody}>以下评分、费用、周期与优化结果只用于界面验收，不代表作品已经通过可生产性检测。</Text></View><View style={styles.scoreCard}><Text style={styles.scoreLabel}>演示综合评分</Text><Text style={styles.scoreValue}>{overall}<Text style={styles.scoreUnit}> 分</Text></Text><Text style={styles.scoreHint}>{overall >= 90 ? "演示方案评分优秀" : "演示方案建议继续优化"}</Text></View><View style={styles.checkCard}><Text style={styles.checkHeading}>▥ 设计品质检测</Text>{shownChecks.map((item) => <View key={item.label} style={styles.checkItem}><View style={styles.checkItemHeader}><Text style={styles.checkItemTitle}>{item.ok ? "✓" : "!"} {item.label}</Text><Text style={[styles.checkItemScore, !item.ok && styles.checkItemScoreWarn]}>{item.score} 分</Text></View><View style={styles.scoreRail}><View style={[styles.scoreFill, { width: `${item.score}%` }, !item.ok && styles.scoreFillWarn]} /></View><Text style={styles.checkNote}>{item.note}</Text></View>)}</View>{!optimized ? <View style={styles.warningCard}><Text style={styles.warningTitle}>! 发现 1 个演示建议</Text><Text style={styles.warningBody}>肩部连接处细节可进一步优化，建议将连接处加宽至 1.2mm，提升耐用性。</Text><View style={styles.warningActions}><Pressable accessibilityRole="button" accessibilityState={{ disabled: optimizing }} disabled={optimizing} onPress={onOptimize} style={styles.optimizeButton}><Text style={styles.optimizeButtonText}>{optimizing ? "演示优化中…" : "✦ 演示一键优化"}</Text></Pressable><Pressable accessibilityRole="button" onPress={onToggleManual} style={styles.manualButton}><Text style={styles.manualButtonText}>{manualOpen ? "收起调整" : "手动调整"}</Text></Pressable></View></View> : <View style={styles.optimizedCard}><Text style={styles.optimizedText}>✓ 演示优化已完成，未写入生产检测结果</Text></View>}{manualOpen && !optimized ? <View style={styles.manualCard}><Text style={styles.checkHeading}>☷ 细节调整</Text>{[["连接处宽度", "0.7mm → 1.2mm"], ["反光条宽度", "轻微 → 清晰"], ["边缘圆角", "轻微 → 更圆润"]].map(([label, value]) => <View key={label} style={styles.adjustRow}><Text style={styles.adjustLabel}>{label}</Text><Text style={styles.adjustValue}>{value}</Text></View>)}<Pressable accessibilityRole="button" onPress={onOptimize} style={styles.applyButton}><Text style={styles.applyButtonText}>✓ 演示应用调整</Text></Pressable></View> : null}<View style={styles.checkCard}><Text style={styles.checkHeading}>◷ 制作费用与周期（样例）</Text>{[["材料费（三层防水面料）", "¥680"], ["打样与工艺", "¥360"], ["表面处理", "¥160"], ["包装 + 快递", "¥80"]].map(([label, value]) => <Meta key={label} label={label} value={value} />)}<Meta label="样例总成本" value="¥1,280" /><Meta label="样例制作周期" value="10–18 个工作日" /></View></ScrollView><View style={styles.footer}><Pressable accessibilityRole="button" onPress={onContinue} style={styles.primaryButton}><Text style={styles.primaryButtonText}>◇ 进入 AI 展示台</Text></Pressable><Text style={styles.footerHint}>正式生产前仍需真实检测服务确认</Text></View></View>;
}

function Tag({ label, inverse = false }: { label: string; inverse?: boolean }) { return <View style={[styles.tag, inverse && styles.tagInverse]}><Text style={[styles.tagText, inverse && styles.tagTextInverse]}>{label}</Text></View>; }
function Meta({ label = "", value = "" }: { label?: string; value?: string }) { return <View style={styles.metaRow}><Text style={styles.metaLabel}>{label}</Text><Text style={styles.metaValue}>{value}</Text></View>; }

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  resultsContent: { padding: spacing.lg, paddingBottom: 20 },
  statsRow: { flexDirection: "row", gap: 8 },
  statCard: { flex: 1, minHeight: 58, borderRadius: 13, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadows.card },
  statValue: { fontSize: 15, lineHeight: 18, fontWeight: "900", color: colors.ink },
  statLabel: { ...typography.utility, color: colors.muted, marginTop: 3 },
  recommendCard: { minHeight: 70, borderRadius: 15, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, padding: 12, flexDirection: "row", marginTop: 13 },
  recommendIcon: { color: colors.teal, fontSize: 15, lineHeight: 18, marginRight: 8 },
  recommendCopy: { flex: 1 },
  recommendTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  recommendBody: { ...typography.small, color: colors.muted, marginTop: 3 },
  optionCard: { borderRadius: 18, overflow: "hidden", backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.line, marginTop: 14, ...shadows.card },
  optionCardSelected: { borderColor: colors.teal },
  optionImageWrap: { height: 220, backgroundColor: colors.softFill },
  optionImage: { width: "100%", height: "100%" },
  optionShade: { ...StyleSheet.absoluteFill, backgroundColor: colors.imageShade },
  optionBadges: { position: "absolute", top: 12, left: 12, flexDirection: "row", gap: 7 },
  tag: { alignSelf: "flex-start", borderRadius: radii.pill, backgroundColor: colors.glass, paddingHorizontal: 10, paddingVertical: 5 },
  tagInverse: { backgroundColor: colors.darkGlass },
  tagText: { ...typography.label, color: colors.ink },
  tagTextInverse: { color: colors.inverse },
  optionCheck: { position: "absolute", top: 12, right: 12, width: 28, height: 28, borderRadius: 14, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  optionCheckText: { color: colors.inverse, fontSize: 12, lineHeight: 14, fontWeight: "900" },
  optionFooter: { position: "absolute", left: 12, right: 12, bottom: 12, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" },
  optionMaterial: { ...typography.label, color: colors.inverseMuted },
  optionPrice: { fontSize: 19, lineHeight: 23, fontWeight: "900", color: colors.inverse, marginTop: 2 },
  optionMatchLabel: { ...typography.utility, color: colors.inverseMuted, textAlign: "right" },
  optionScore: { fontSize: 22, lineHeight: 25, fontWeight: "900", color: "#6EE7B7", textAlign: "right" },
  optionScoreUnit: { fontSize: 11 },
  optionCopy: { padding: 14 },
  optionDescription: { ...typography.small, color: colors.muted },
  optionMetaGrid: { flexDirection: "row", gap: 7, marginTop: 11 },
  optionMeta: { flex: 1, borderRadius: 11, backgroundColor: colors.softFill, padding: 8 },
  optionMetaLabel: { ...typography.utility, color: colors.muted },
  optionMetaValue: { ...typography.label, color: colors.ink, marginTop: 2 },
  detailToggle: { alignSelf: "flex-start", minHeight: touchTargets.minimum, borderRadius: 11, borderWidth: 1, borderColor: colors.teal, paddingHorizontal: 10, marginTop: 11, alignItems: "center", justifyContent: "center" },
  detailToggleText: { ...typography.label, color: colors.success },
  expandedDetails: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, marginTop: 11, paddingTop: 5 },
  metaRow: { minHeight: 38, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  metaLabel: { ...typography.small, color: colors.muted },
  metaValue: { ...typography.small, color: colors.ink, fontWeight: "800", flexShrink: 1, textAlign: "right" },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: 10, paddingBottom: 12 },
  primaryButton: { minHeight: 50, borderRadius: 17, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  primaryDisabled: { opacity: 0.38 },
  primaryButtonText: { ...typography.body, color: colors.inverse, fontWeight: "900" },
  footerHint: { ...typography.utility, color: colors.muted, textAlign: "center", marginTop: 6 },
  createdHeader: { minHeight: 58, paddingHorizontal: spacing.lg, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  backCircle: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: touchTargets.minimum / 2, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadows.card },
  backCircleText: { color: colors.ink, fontSize: 27, lineHeight: 30 },
  donePill: { borderRadius: radii.pill, backgroundColor: "#ECFDF5", paddingHorizontal: 12, paddingVertical: 7 },
  donePillText: { ...typography.label, color: colors.success },
  createdBack: { position: "absolute", top: spacing.md, left: spacing.md },
  createdContent: { paddingBottom: spacing.md },
  createdHeroCard: { height: 340, overflow: "hidden", backgroundColor: colors.softFill },
  createdHeroImage: { width: "100%", height: "100%" },
  createdHeroShade: { ...StyleSheet.absoluteFill, backgroundColor: colors.imageShadeStrong },
  createdHeroCopy: { paddingHorizontal: spacing.md, paddingTop: spacing.md },
  createdEyebrow: { ...typography.small, color: colors.muted },
  createdTitle: { ...typography.title, color: colors.ink, marginTop: spacing.xs },
  createdDescription: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  createdInfo: { borderRadius: radii.xl, backgroundColor: colors.surface, padding: spacing.md, marginHorizontal: spacing.md, marginTop: spacing.md },
  createdInfoHeader: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  createdInfoCopy: { flex: 1 },
  createdInfoTitle: { ...typography.heading, color: colors.ink },
  createdInfoBody: { ...typography.small, color: colors.muted, marginTop: 4 },
  createdPrice: { ...typography.title, color: colors.ink },
  attributeGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 8, marginTop: 13 },
  attributeCard: { width: "48%", paddingVertical: spacing.xs },
  attributeLabel: { ...typography.utility, color: colors.muted },
  attributeValue: { ...typography.small, color: colors.ink, fontWeight: "900", marginTop: 3 },
  createdFooter: { minHeight: 72, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingVertical: 10, flexDirection: "row", gap: 8 },
  createdActionPrimary: { flex: 1, minHeight: 48, borderRadius: radii.sm, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  createdActionPrimaryText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  createdAction: { flex: 1, minHeight: 48, borderRadius: radii.sm, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  createdActionDone: { backgroundColor: "#ECFDF5" },
  createdActionText: { ...typography.small, color: colors.secondaryInk, fontWeight: "900" },
  createdActionTextDone: { color: colors.success },
  checkContent: { padding: spacing.lg, paddingBottom: 20 },
  checkGuard: { borderRadius: 16, borderWidth: 1, borderColor: "#FDE68A", backgroundColor: "#FFFBEB", padding: 13, marginBottom: 13 },
  checkGuardTitle: { ...typography.small, color: colors.warning, fontWeight: "900" },
  checkGuardBody: { ...typography.small, color: colors.warning, marginTop: 4 },
  scoreCard: { borderRadius: 20, backgroundColor: colors.ink, padding: 20, alignItems: "center" },
  scoreLabel: { ...typography.small, color: colors.inverseMuted, fontWeight: "700" },
  scoreValue: { color: colors.inverse, fontSize: 50, lineHeight: 56, fontWeight: "900", marginTop: 2 },
  scoreUnit: { fontSize: 20 },
  scoreHint: { ...typography.small, color: colors.inverseMuted, marginTop: 2 },
  checkCard: { borderRadius: 18, backgroundColor: colors.surface, padding: 15, marginTop: 13, ...shadows.card },
  checkHeading: { ...typography.heading, color: colors.ink, marginBottom: 12 },
  checkItem: { marginBottom: 14 },
  checkItemHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  checkItemTitle: { ...typography.small, color: colors.ink, fontWeight: "800" },
  checkItemScore: { ...typography.label, color: colors.success },
  checkItemScoreWarn: { color: colors.warning },
  scoreRail: { height: 6, borderRadius: 3, backgroundColor: colors.softFill, overflow: "hidden", marginTop: 6 },
  scoreFill: { height: "100%", borderRadius: 3, backgroundColor: colors.ink },
  scoreFillWarn: { backgroundColor: "#F59E0B" },
  checkNote: { ...typography.utility, color: colors.muted, marginTop: 5 },
  warningCard: { borderRadius: 18, backgroundColor: "#FFFBEB", borderWidth: 1, borderColor: "#FDE68A", padding: 15, marginTop: 13 },
  warningTitle: { ...typography.small, color: colors.warning, fontWeight: "900" },
  warningBody: { ...typography.small, color: colors.warning, marginTop: 5 },
  warningActions: { flexDirection: "row", gap: 8, marginTop: 12 },
  optimizeButton: { flex: 1, minHeight: touchTargets.minimum, borderRadius: 13, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  optimizeButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  manualButton: { flex: 1, minHeight: touchTargets.minimum, borderRadius: 13, borderWidth: 1, borderColor: "#F59E0B", alignItems: "center", justifyContent: "center" },
  manualButtonText: { ...typography.small, color: colors.warning, fontWeight: "900" },
  optimizedCard: { borderRadius: 18, backgroundColor: "#ECFDF5", borderWidth: 1, borderColor: "#A7F3D0", padding: 15, marginTop: 13 },
  optimizedText: { ...typography.small, color: colors.success, fontWeight: "900" },
  manualCard: { borderRadius: 18, backgroundColor: colors.surface, padding: 15, marginTop: 13, ...shadows.card },
  adjustRow: { minHeight: 42, borderRadius: 12, backgroundColor: colors.softFill, paddingHorizontal: 11, marginBottom: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  adjustLabel: { ...typography.small, color: colors.secondaryInk, fontWeight: "700" },
  adjustValue: { ...typography.label, color: colors.success },
  applyButton: { minHeight: touchTargets.minimum, borderRadius: 13, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginTop: 4 },
  applyButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
});
