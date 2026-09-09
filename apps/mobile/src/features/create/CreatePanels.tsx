import { useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";

import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { zhCN } from "../../shared/messages/zh-CN";
import { createStudioOverlays } from "../../shared/messages/createStudioOverlays.zh-CN";

export type TemplateCategory = "recommended" | "shop" | "mine" | "saved";

export type CreateTemplate = {
  id: string;
  category: TemplateCategory;
  title: string;
  productType: string;
  source: string;
  sourceType: string;
  image: number;
};

export const createTemplates: readonly CreateTemplate[] = [
  { id: "polar", category: "recommended", title: "极昼拼色短袖", productType: "服装模板", source: "Z.D.Y LAB 店铺", sourceType: "推荐", image: require("../../../assets/longsleeve-obsidian.webp") },
  { id: "lava", category: "recommended", title: "熔岩雪脊滑雪服", productType: "滑雪服", source: "Z.D.Y LAB 店铺", sourceType: "推荐", image: require("../../../assets/ski-lava-ridge.webp") },
  { id: "glacier", category: "shop", title: "极昼冰川滑雪服", productType: "滑雪服", source: "NORTHBOUND", sourceType: "店铺", image: require("../../../assets/ski-polar-glacier.webp") },
  { id: "night", category: "shop", title: "夜航几何机能外套", productType: "服装模板", source: "STRUCTURE LAB", sourceType: "店铺", image: require("../../../assets/technical-shell-black.webp") },
  { id: "coat", category: "mine", title: "蓝线建筑廓形长外套", productType: "我的作品", source: "演示用户", sourceType: "我的作品", image: require("../../../assets/architectural-coat-ivory.webp") },
  { id: "bag", category: "saved", title: "烟雾新月手袋", productType: "箱包", source: "MIST ATELIER", sourceType: "收藏", image: require("../../../assets/crescent-bag-smoke.webp") },
] as const;

export function TemplatePicker({ activeCategory, selectedId, onCategory, onSelect, onClose, referenceOnly = false }: {
  referenceOnly?: boolean;
  activeCategory: TemplateCategory;
  selectedId: string;
  onCategory: (category: TemplateCategory) => void;
  onSelect: (template: CreateTemplate) => void;
  onClose: () => void;
}) {
  const tabs: readonly [TemplateCategory, string][] = [["recommended", "推荐"], ["shop", "店铺"], ["mine", "我的作品"], ["saved", "我的收藏"]];
  const visible = referenceOnly ? createTemplates : createTemplates.filter((item) => item.category === activeCategory);
  return (
    <View accessibilityViewIsModal style={styles.fullPanel}>
      <View style={styles.pickerHeader}>
        <View style={styles.headerCopy}><Text style={styles.pickerTitle}>{referenceOnly ? zhCN.createCanvas.localReference : "选择其他模板"}</Text><Text style={styles.pickerSubtitle}>{referenceOnly ? zhCN.createCanvas.localReferenceBody : "当前已推荐默认商品模板，也可以切换其他来源"}</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭模板选择" onPress={onClose} style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}><AppIcon color={colors.ink} name="close" size={17} /></Pressable>
      </View>
      {!referenceOnly ? <View style={styles.tabs}>
        {tabs.map(([id, label]) => <Pressable key={id} accessibilityRole="tab" accessibilityState={{ selected: activeCategory === id }} onPress={() => onCategory(id)} style={[styles.tab, activeCategory === id && styles.tabActive]}><Text style={[styles.tabText, activeCategory === id && styles.tabTextActive]}>{label}</Text></Pressable>)}
      </View> : null}
      <ScrollView contentContainerStyle={styles.templateList} showsVerticalScrollIndicator={false}>
        {visible.length ? visible.map((item) => (
          <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: selectedId === item.id }} onPress={() => onSelect(item)} style={[styles.templateRow, selectedId === item.id && styles.templateRowSelected]}>
            <Image source={item.image} style={styles.templateImage} />
            <View style={styles.templateCopy}>
              <View style={styles.templateBadgeRow}><View style={styles.productIcon}><Text style={styles.productIconText}>✦</Text></View><Text style={styles.sourceBadge}>{referenceOnly ? zhCN.createCanvas.localReference : item.sourceType}</Text></View>
              <Text numberOfLines={1} style={styles.templateTitle}>{item.title}</Text>
              {!referenceOnly ? <Text style={styles.templateMeta}>{item.productType} · {item.source}</Text> : null}
              <View style={styles.templateFooter}>{!referenceOnly ? <Text style={styles.attributeCount}>可定制属性 5 组</Text> : null}<View style={styles.selectAction}><Text style={styles.selectLabel}>{selectedId === item.id ? "当前模板" : "选择"}</Text>{selectedId !== item.id ? <AppIcon color={colors.info} name="chevron-right" size={14} /> : null}</View></View>
            </View>
          </Pressable>
        )) : <View style={styles.emptyTemplates}><Text style={styles.emptyIcon}>▧</Text><Text style={styles.emptyTitle}>这里还没有模板</Text><Text style={styles.emptyBody}>可以先从推荐模板开始</Text></View>}
      </ScrollView>
    </View>
  );
}

export type AttributeState = { material: string; tone: string; accent: string; size: string; engraving: string; position: string };

export function AttributePanel({ value, title, onChange, onClose }: { value: AttributeState; title: string; onChange: (next: AttributeState) => void; onClose: () => void }) {
  const layoutPolicy = resolveMobileLayoutPolicy(useWindowDimensions());
  const set = <K extends keyof AttributeState>(key: K, next: AttributeState[K]) => onChange({ ...value, [key]: next });
  return (
    <View style={[styles.sheetPanel, { maxHeight: layoutPolicy.sheetMaxHeight }]}>
      <View style={styles.handle} />
      <View style={styles.sheetHeader}><View><Text style={styles.sheetTitle}>属性设置</Text><Text style={styles.sheetSubtitle}>{title}</Text><Text style={styles.attributeSummary}>{value.material} · {value.tone} · {value.size}</Text></View><Pressable accessibilityLabel="关闭属性设置" accessibilityRole="button" hitSlop={touchTargets.compactIconHitSlop} onPress={onClose} style={({ pressed }) => [styles.smallClose, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={16} /></Pressable></View>
      <ScrollView showsVerticalScrollIndicator={false} style={styles.attributeScroll}>
        <ChoiceSection label="材质" options={["防水尼龙", "再生聚酯", "轻量棉"]} selected={value.material} onSelect={(next) => set("material", next)} />
        <ColorSection label="主色" options={[["黑 / 白", "#111827"], ["熔岩红", "#B4232C"], ["冰川蓝", "#9ED8E5"], ["雾灰", "#9CA3AF"]]} selected={value.tone} onSelect={(next) => set("tone", next)} />
        <ColorSection label="辅色" options={[["冷白", "#F8FAFC"], ["银灰", "#CBD5E1"], ["冷青", "#22D3EE"], ["炭黑", "#1F2937"]]} selected={value.accent} onSelect={(next) => set("accent", next)} />
        <View style={styles.splitRow}>
          <View style={styles.splitBlock}><ChoiceSection compact label="尺码" options={["S", "M", "L", "XL"]} selected={value.size} onSelect={(next) => set("size", next)} /></View>
          <View style={styles.splitBlock}><Text style={styles.sectionLabel}>刻字 <Text style={styles.sectionValue}>{value.engraving.length}/16</Text></Text><TextInput accessibilityLabel="刻字内容" maxLength={16} value={value.engraving} onChangeText={(next) => set("engraving", next)} placeholder="名字 / 日期 / 暗号" placeholderTextColor={colors.quiet} style={styles.engravingInput} /></View>
        </View>
        <ChoiceSection label="图案位置" options={["胸前", "袖口", "后背", "侧缝"]} selected={value.position} onSelect={(next) => set("position", next)} />
        <Pressable accessibilityRole="button" onPress={onClose} style={styles.primaryButton}><Text style={styles.primaryButtonText}>应用属性</Text></Pressable>
      </ScrollView>
    </View>
  );
}

function ChoiceSection({ label, options, selected, onSelect, compact = false }: { label: string; options: readonly string[]; selected: string; onSelect: (value: string) => void; compact?: boolean }) {
  return <View style={[styles.choiceSection, compact && styles.choiceSectionCompact]}><Text style={styles.sectionLabel}>{label} <Text style={styles.sectionValue}>{selected}</Text></Text><View style={styles.choiceRow}>{options.map((item) => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: selected === item }} onPress={() => onSelect(item)} style={({ pressed }) => [styles.choice, selected === item && styles.choiceActive, pressed && styles.pressed]}>{selected === item ? <AppIcon color={colors.inverse} name="check" size={11} /> : null}<Text style={[styles.choiceText, selected === item && styles.choiceTextActive]}>{item}</Text></Pressable>)}</View></View>;
}

function ColorSection({ label, options, selected, onSelect }: { label: string; options: readonly (readonly [string, string])[]; selected: string; onSelect: (value: string) => void }) {
  return <View style={styles.choiceSection}><Text style={styles.sectionLabel}>{label} <Text style={styles.sectionValue}>{selected}</Text></Text><View style={styles.colorRow}>{options.map(([name, color]) => <Pressable key={name} accessibilityRole="button" accessibilityState={{ selected: selected === name }} onPress={() => onSelect(name)} style={({ pressed }) => [styles.colorChoice, selected === name && styles.colorChoiceActive, pressed && styles.pressed]}><View style={[styles.swatch, { backgroundColor: color }]} /><Text numberOfLines={1} style={styles.colorName}>{name}</Text>{selected === name ? <View style={styles.colorCheck}><AppIcon color={colors.inverse} name="check" size={8} /></View> : null}</Pressable>)}</View></View>;
}

export function ReferencePanel({ error, onError, onRetry, onUse }: { error: boolean; onError: () => void; onRetry: () => void; onUse: (name: string) => void }) {
  if (error) return <StatePanel icon="!" title="无法读取相册" body="请检查照片权限后重试。当前不会使用占位图冒充已选择素材。" action="重试" onPress={onRetry} />;
  return <View style={styles.utilityPanel}><Text style={styles.utilityTitle}>添加参考图</Text><Text style={styles.utilityBody}>参考图会参与生成；在自动读图能力完成验收前，请用文字补充希望保留的颜色、材质或氛围。</Text><View style={styles.referenceActions}><Pressable accessibilityRole="button" onPress={() => onUse("雪场色彩参考.jpg")} style={styles.referenceAction}><Text style={styles.referenceIcon}>▧</Text><Text style={styles.referenceLabel}>选择审阅参考</Text></Pressable><Pressable accessibilityRole="button" onPress={onError} style={styles.referenceAction}><Text style={styles.referenceIcon}>◎</Text><Text style={styles.referenceLabel}>拍摄参考图</Text></Pressable></View><Text style={styles.permissionNote}>真实相册与相机将在批准的平台适配器接入后启用。</Text></View>;
}

export function VoicePanel({ state, onAllow, onStop, onRetry }: { state: "permission" | "listening" | "error"; onAllow: () => void; onStop: () => void; onRetry: () => void }) {
  if (state === "error") return <StatePanel icon="!" title="没有识别到语音" body="请检查麦克风权限，或改用文字继续描述。" action="重新开始" onPress={onRetry} />;
  if (state === "listening") return <View style={styles.statePanel}><View style={styles.voicePulse}><Text style={styles.voicePulseText}>♩</Text></View><Text style={styles.stateTitle}>正在聆听…</Text><Text style={styles.stateBody}>说出这件作品背后的故事，以及希望它给人的感觉。</Text><Pressable accessibilityRole="button" onPress={onStop} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>结束并识别</Text></Pressable></View>;
  return <StatePanel icon="♩" title="允许使用麦克风" body="语音输入会在你主动使用时请求麦克风权限。" action="继续" onPress={onAllow} />;
}

export function DesignerPanel({ name, onSave, onClose }: { name: string; onSave: (value: string) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(name);
  const copy = createStudioOverlays.designer;
  const save = () => {
    const value = draft.trim();
    if (!value) return;
    onSave(value);
    onClose();
  };
  return (
    <View accessibilityViewIsModal style={styles.designerPanel}>
      <Text accessibilityRole="header" style={styles.designerTitle}>{copy.title}</Text>
      <Text style={styles.designerField}>{copy.field}</Text>
      <TextInput accessibilityLabel={copy.input} maxLength={32} value={draft} onChangeText={setDraft} onSubmitEditing={save} returnKeyType="done" style={styles.nameInput} />
      <Text style={styles.designerHint}>{copy.hint}</Text>
      <View style={styles.designerActions}>
        <Pressable accessibilityRole="button" onPress={onClose} style={styles.designerCancel}><Text style={styles.designerCancelText}>{copy.cancel}</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: !draft.trim() }} disabled={!draft.trim()} onPress={save} style={[styles.designerSave, !draft.trim() && styles.pressed]}><Text style={styles.designerSaveText}>{copy.save}</Text></Pressable>
      </View>
    </View>
  );
}

function StatePanel({ icon, title, body, action, onPress }: { icon: string; title: string; body: string; action: string; onPress: () => void }) {
  return <View style={styles.statePanel}><Text style={styles.stateIcon}>{icon}</Text><Text style={styles.stateTitle}>{title}</Text><Text style={styles.stateBody}>{body}</Text><Pressable accessibilityRole="button" onPress={onPress} style={styles.primaryCompact}><Text style={styles.primaryCompactText}>{action}</Text></Pressable></View>;
}

const styles = StyleSheet.create({
  fullPanel: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: 16, paddingTop: 16 },
  pickerHeader: { minHeight: 68, flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
  headerCopy: { flex: 1 },
  pickerTitle: { fontSize: 25, lineHeight: 30, fontWeight: "900", color: colors.ink },
  pickerSubtitle: { ...typography.small, color: colors.muted, marginTop: 3 },
  closeButton: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: touchTargets.minimum / 2, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadows.card },
  tabs: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.surface, padding: 4, flexDirection: "row", ...shadows.card },
  tab: { flex: 1, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  tabActive: { backgroundColor: colors.ink },
  tabText: { ...typography.small, color: colors.muted, fontWeight: "800" },
  tabTextActive: { color: colors.inverse },
  templateList: { paddingVertical: 12, gap: 11, paddingBottom: 24 },
  templateRow: { minHeight: 140, borderRadius: 24, backgroundColor: colors.surface, padding: 8, flexDirection: "row", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadows.card },
  templateRowSelected: { borderWidth: 2, borderColor: colors.ink },
  templateImage: { width: 128, height: 122, borderRadius: 20, backgroundColor: colors.softFill },
  templateCopy: { flex: 1, minWidth: 0, paddingVertical: 5, paddingHorizontal: 10 },
  templateBadgeRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  productIcon: { width: 30, height: 30, borderRadius: 11, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  productIconText: { color: colors.inverse, fontSize: 12 },
  sourceBadge: { ...typography.utility, color: colors.muted, backgroundColor: colors.softFill, borderRadius: radii.pill, paddingHorizontal: 8, paddingVertical: 4, fontWeight: "900" },
  templateTitle: { ...typography.heading, color: colors.ink, marginTop: 7 },
  templateMeta: { ...typography.small, color: colors.muted, marginTop: 2 },
  templateFooter: { flex: 1, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 6 },
  attributeCount: { ...typography.utility, color: colors.muted },
  selectLabel: { ...typography.small, color: colors.teal, fontWeight: "900" },
  emptyTemplates: { minHeight: 230, borderRadius: 24, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  emptyIcon: { color: colors.muted, fontSize: 32 },
  emptyTitle: { ...typography.heading, color: colors.ink, marginTop: 10 },
  emptyBody: { ...typography.small, color: colors.muted, marginTop: 4 },
  sheetPanel: { borderTopLeftRadius: 30, borderTopRightRadius: 30, backgroundColor: colors.surface, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 18 },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill, alignSelf: "center" },
  sheetHeader: { minHeight: 72, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  sheetTitle: { ...typography.title, color: colors.ink },
  sheetSubtitle: { ...typography.small, color: colors.muted, marginTop: 2 },
  attributeSummary: { ...typography.utility, color: colors.teal, fontWeight: "800", marginTop: 3 },
  smallClose: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  attributeScroll: { flexShrink: 1 },
  choiceSection: { borderRadius: 18, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: 11, marginBottom: 9 },
  choiceSectionCompact: { marginBottom: 0, padding: 0, borderWidth: 0, backgroundColor: "transparent" },
  sectionLabel: { ...typography.small, color: colors.secondaryInk, fontWeight: "900" },
  sectionValue: { ...typography.utility, color: colors.muted, fontWeight: "700" },
  choiceRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  choice: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.surface, paddingHorizontal: 10, flexDirection: "row", gap: spacing.xxs, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  choiceActive: { backgroundColor: colors.ink, borderColor: "#67E8F9", borderWidth: 2 },
  choiceText: { ...typography.utility, color: colors.muted, fontWeight: "900" },
  choiceTextActive: { color: colors.inverse },
  colorRow: { flexDirection: "row", gap: 6, marginTop: 8 },
  colorChoice: { flex: 1, minWidth: 0, borderRadius: 14, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: 7 },
  colorChoiceActive: { borderWidth: 2, borderColor: colors.ink },
  swatch: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.surface },
  colorName: { ...typography.utility, color: colors.secondaryInk, fontWeight: "900", marginTop: 5 },
  colorCheck: { position: "absolute", right: 5, top: 5, width: 16, height: 16, borderRadius: 8, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  selectAction: { flexDirection: "row", alignItems: "center", gap: spacing.xxs },
  pressed: { opacity: 0.68 },
  splitRow: { flexDirection: "row", gap: 9, marginBottom: 9 },
  splitBlock: { flex: 1, borderRadius: 18, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: 11 },
  engravingInput: { minHeight: touchTargets.minimum, borderRadius: 12, backgroundColor: colors.surface, paddingHorizontal: 10, marginTop: 8, ...typography.small, color: colors.ink },
  primaryButton: { minHeight: touchTargets.minimum, borderRadius: 15, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginTop: 7, marginBottom: 8 },
  primaryButtonText: { ...typography.body, color: colors.inverse, fontWeight: "900" },
  utilityPanel: { borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: 30 },
  utilityTitle: { ...typography.title, color: colors.ink },
  utilityBody: { ...typography.body, color: colors.muted, marginTop: 6 },
  referenceActions: { flexDirection: "row", gap: 10, marginTop: 16 },
  referenceAction: { flex: 1, minHeight: 118, borderRadius: 18, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  referenceIcon: { color: colors.ink, fontSize: 28 },
  referenceLabel: { ...typography.small, color: colors.secondaryInk, fontWeight: "900", marginTop: 7 },
  permissionNote: { ...typography.utility, color: colors.muted, textAlign: "center", marginTop: 13 },
  statePanel: { borderTopLeftRadius: 28, borderTopRightRadius: 28, minHeight: 320, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", paddingHorizontal: 26, paddingBottom: 26 },
  stateIcon: { color: colors.ink, fontSize: 34, fontWeight: "900" },
  stateTitle: { ...typography.heading, color: colors.ink, marginTop: 9 },
  stateBody: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: 5 },
  primaryCompact: { minHeight: touchTargets.minimum, borderRadius: 14, backgroundColor: colors.ink, paddingHorizontal: 20, alignItems: "center", justifyContent: "center", marginTop: 15 },
  primaryCompactText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  voicePulse: { width: 82, height: 82, borderRadius: 41, backgroundColor: colors.ink, borderWidth: 10, borderColor: colors.subduedFill, alignItems: "center", justifyContent: "center" },
  voicePulseText: { color: colors.inverse, fontSize: 27 },
  secondaryButton: { minHeight: touchTargets.minimum, borderRadius: 14, backgroundColor: colors.softFill, paddingHorizontal: 20, alignItems: "center", justifyContent: "center", marginTop: 15 },
  secondaryButtonText: { ...typography.small, color: colors.secondaryInk, fontWeight: "900" },
  designerPanel: { alignSelf: "center", width: "100%", maxWidth: 420, borderRadius: radii.xl, backgroundColor: colors.surface, padding: spacing.lg },
  designerTitle: { ...typography.title, fontSize: 20, color: colors.ink },
  designerField: { ...typography.small, fontSize: 13, color: colors.muted, marginTop: spacing.sm },
  nameInput: { minHeight: 52, borderRadius: 14, backgroundColor: colors.raisedSurface, paddingHorizontal: 14, marginTop: spacing.sm, ...typography.body, fontSize: 15, color: colors.ink },
  designerHint: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  designerActions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md },
  designerCancel: { flex: 1, minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  designerSave: { flex: 1, minHeight: 48, borderRadius: 14, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  designerCancelText: { ...typography.body, color: colors.ink, fontWeight: "700" },
  designerSaveText: { ...typography.body, color: colors.inverse, fontWeight: "700" },
});
