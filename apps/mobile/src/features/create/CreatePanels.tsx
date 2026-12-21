import { SheetSurface } from "../../shared/ui/AppModal";
import { useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type ImageSourcePropType } from "react-native";

import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { CompactChip } from "../../shared/ui/CompactChip";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { zhCN } from "../../shared/messages/zh-CN";
import type { BasicAttributes, AttributeGroup } from "./productAttributes.ts";
import { productAttributeCopy as attributeCopy } from "../../shared/messages/productAttributes.ts";
import { createStudioOverlays } from "../../shared/messages/createStudioOverlays.zh-CN";

export type TemplateCategory = "recommended" | "shop" | "mine" | "saved";

export type CreateTemplate = {
  id: string;
  productId?: string;
  category: TemplateCategory;
  title: string;
  productType: string;
  source: string;
  sourceType: string;
  image: ImageSourcePropType | undefined;
  priceText?: string;
  customTag?: string;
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
  const { isLargeText } = resolveMobileLayoutPolicy(useWindowDimensions());
  const visible = referenceOnly ? createTemplates : createTemplates.filter((item) => item.category === activeCategory);
  return (
    <View accessibilityViewIsModal style={styles.fullPanel}>
      <View style={styles.pickerHeader}>
        <View style={styles.headerCopy}><Text accessibilityRole="header" style={styles.pickerTitle}>{referenceOnly ? zhCN.createCanvas.referencePickerTitle : "选择模板"}</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭模板选择" onPress={onClose} style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}><OutlineIcon name="close" size={20} /></Pressable>
      </View>
      {!referenceOnly ? <View style={styles.tabs}>
        {tabs.map(([id, label]) => <Pressable key={id} accessibilityRole="tab" accessibilityState={{ selected: activeCategory === id }} onPress={() => onCategory(id)} style={[styles.tab, activeCategory === id && styles.tabActive]}><Text style={[styles.tabText, activeCategory === id && styles.tabTextActive]}>{label}</Text></Pressable>)}
      </View> : null}
      <ScrollView contentContainerStyle={styles.templateList} showsVerticalScrollIndicator={false}>
        {visible.length ? visible.map((item) => (
          <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: selectedId === item.id }} onPress={() => onSelect(item)} style={[styles.templateRow, isLargeText && styles.templateRowLarge, selectedId === item.id && styles.templateRowSelected]}>
            <Image source={item.image} style={[styles.templateImage, isLargeText && styles.templateImageLarge]} />
            <View style={styles.templateCopy}>
              {!referenceOnly ? <View style={styles.templateBadgeRow}><View style={styles.productIcon}><Text style={styles.productIconText}>✦</Text></View><Text style={styles.sourceBadge}>{item.sourceType}</Text></View> : null}
              <Text numberOfLines={isLargeText ? undefined : 2} style={styles.templateTitle}>{item.title}</Text>
              {!referenceOnly ? <Text style={styles.templateMeta}>{item.productType} · {item.source}</Text> : null}
              <View style={styles.templateFooter}>{!referenceOnly ? <Text style={styles.attributeCount}>可定制属性 5 组</Text> : null}<View style={styles.selectAction}><Text style={styles.selectLabel}>{selectedId === item.id ? "当前模板" : "选择"}</Text>{selectedId !== item.id ? <AppIcon color={colors.info} name="chevron-right" size={14} /> : null}</View></View>
            </View>
          </Pressable>
        )) : <View style={styles.emptyTemplates}><Text style={styles.emptyIcon}>▧</Text><Text style={styles.emptyTitle}>暂无模板</Text></View>}
      </ScrollView>
    </View>
  );
}

export type AttributeState = BasicAttributes;
export type AttributePanelPreview = {
  readonly imageUrl?: string | null;
  readonly name: string;
  readonly priceText?: string;
  readonly stockText?: string;
  readonly outOfStock?: boolean;
  readonly verifiedByStore?: boolean;
};
export function AttributePanel({ value, title, groups = [], customGroups = [], preview, hint, status, onRetry, isOptionOutOfStock, onChange, onClose }: {
  value: BasicAttributes; title: string; groups?: readonly AttributeGroup[]; customGroups?: readonly AttributeGroup[];
  preview?: AttributePanelPreview; hint?: string; status?: string;
  onRetry?: () => void; isOptionOutOfStock?: (key: string, option: string) => boolean;
  onChange: (key: string, option: string) => void; onClose: () => void;
}) {
  const layoutPolicy = resolveMobileLayoutPolicy(useWindowDimensions());
  const allGroups = [...groups, ...customGroups];
  const selectableCustomGroups = customGroups.filter(group => group.options.length > 1);
  const fixedCustomGroups = customGroups.filter(group => group.options.length === 1);
  const summary = allGroups.map(group => value[group.key]).filter(Boolean).join(" · ");
  const renderGroup = (group: AttributeGroup) => (
    <View key={group.key} style={styles.choiceSection}>
      <Text style={styles.sectionLabel}>{group.label} <Text style={styles.sectionValue}>{value[group.key] ?? ""}</Text></Text>
      <View style={styles.choiceRow}>
        {group.options.map(option => {
          const outOfStock = isOptionOutOfStock?.(group.key, option) ?? false;
          return (
            <CompactChip
              key={option}
              label={outOfStock ? attributeCopy.optionOutOfStock(option) : option}
              muted={outOfStock}
              selected={value[group.key] === option}
              onPress={() => onChange(group.key, option)}
            />
          );
        })}
      </View>
    </View>
  );
  return <SheetSurface style={[styles.sheetPanel, { maxHeight: layoutPolicy.sheetMaxHeight }]}>
    <View style={styles.handle} />
    <View style={styles.sheetHeader}>
      <View style={styles.sheetTitleRow}><Text accessibilityRole="header" style={[styles.sheetTitle, styles.headerCopy]}>{attributeCopy.title}</Text><Pressable accessibilityLabel={attributeCopy.close} accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}><OutlineIcon name="close" size={20} /></Pressable></View>
      {preview ? (
        <View style={styles.variantPreviewCard}>
          {preview.imageUrl ? (
            <RemoteImage uri={preview.imageUrl} label={preview.name} usage="thumbnail" resizeMode="cover" style={styles.variantPreviewThumb} />
          ) : (
            <View style={styles.variantPreviewFallback}><OutlineIcon name="package" size={22} color={colors.muted} /></View>
          )}
          <View style={styles.variantPreviewBody}>
            <Text numberOfLines={1} style={styles.variantPreviewName}>{preview.name}</Text>
            <View style={styles.variantPreviewMetaRow}>
              {preview.priceText ? <Text style={styles.variantPreviewPrice}>{preview.priceText}</Text> : null}
              {preview.stockText ? (
                <View style={[styles.stockPill, preview.outOfStock ? styles.stockPillEmpty : styles.stockPillOk]}>
                  <Text style={[styles.stockPillText, preview.outOfStock ? styles.stockPillEmptyText : styles.stockPillOkText]}>{preview.stockText}</Text>
                </View>
              ) : null}
              {preview.verifiedByStore && attributeCopy.verifiedStore ? (
                <View style={styles.verifiedPill}><Text style={styles.verifiedPillText}>{attributeCopy.verifiedStore}</Text></View>
              ) : null}
            </View>
            {summary ? <Text numberOfLines={1} style={styles.attributeSummary}>{summary}</Text> : null}
          </View>
        </View>
      ) : (
        <>
          <Text style={styles.sheetSubtitle}>{title}</Text>
          {summary ? <Text style={styles.attributeSummary}>{summary}</Text> : null}
        </>
      )}
    </View>
    <ScrollView showsVerticalScrollIndicator={false} style={styles.attributeScroll}>
      {hint && allGroups.length > 0 && !status ? <Text style={styles.attributeHint}>{hint}</Text> : null}
      {status || allGroups.length === 0 ? <Text accessibilityLiveRegion="polite" style={styles.sheetSubtitle}>{status ?? attributeCopy.empty}</Text> : null}
      {onRetry ? <Pressable accessibilityRole="button" onPress={onRetry} style={styles.primaryButton}><Text style={styles.primaryButtonText}>{attributeCopy.retry}</Text></Pressable> : null}
      {groups.length > 0 && customGroups.length > 0 ? <Text style={styles.groupHeading}>{attributeCopy.physicalSection}</Text> : null}
      {groups.map(renderGroup)}
      {customGroups.length > 0 ? <Text style={styles.groupHeading}>{attributeCopy.customSection}</Text> : null}
      {selectableCustomGroups.map(renderGroup)}
      {fixedCustomGroups.length > 0 ? (
        <View style={styles.fixedFactsCard}>
          {fixedCustomGroups.map((group, index) => (
            <View key={group.key} style={[styles.fixedFactRow, index > 0 && styles.fixedFactRowBorder]}>
              <Text style={styles.fixedFactLabel}>{group.label}</Text>
              <Text style={styles.fixedFactValue}>{group.options[0]}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {allGroups.length ? <Pressable accessibilityRole="button" onPress={onClose} style={styles.primaryButton}><Text style={styles.primaryButtonText}>{attributeCopy.apply}</Text></Pressable> : null}
    </ScrollView>
  </SheetSurface>;
}

export function ReferencePanel({ error, onError, onRetry, onUse }: { error: boolean; onError: () => void; onRetry: () => void; onUse: (name: string) => void }) {
  if (error) return <StatePanel icon="!" title="无法读取相册" body="请检查照片权限后重试。" action="重试" onPress={onRetry} />;
  return <SheetSurface style={styles.utilityPanel}><Text style={styles.utilityTitle}>添加参考图</Text><Text style={styles.utilityBody}>参考图演示，请用文字补充想保留的颜色、材质或氛围。</Text><View style={styles.referenceActions}><Pressable accessibilityRole="button" onPress={() => onUse("雪场色彩参考.jpg")} style={styles.referenceAction}><Text style={styles.referenceIcon}>▧</Text><Text style={styles.referenceLabel}>选择审阅参考</Text></Pressable><Pressable accessibilityRole="button" onPress={onError} style={styles.referenceAction}><Text style={styles.referenceIcon}>◎</Text><Text style={styles.referenceLabel}>拍摄参考图</Text></Pressable></View><Text style={styles.permissionNote}>相册和拍照暂未开放。</Text></SheetSurface>;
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

export function DesignerAvatarPanel({ avatar, onPick, onReset, onClose }: {
  avatar: ImageSourcePropType; onPick: () => void; onReset: () => void; onClose: () => void;
}) {
  const copy = createStudioOverlays.designer;
  return (
    <View accessibilityViewIsModal style={styles.designerPanel}>
      <Text accessibilityRole="header" style={styles.designerTitle}>{copy.avatarTitle}</Text>
      <View style={styles.avatarPreviewRow}>
        <Image source={avatar} style={styles.avatarPreview} />
        <Text style={styles.designerHint}>{copy.avatarPanelHint}</Text>
      </View>
      <View style={styles.avatarActionStack}>
        <Pressable accessibilityRole="button" onPress={onPick} style={({ pressed }) => [styles.designerSave, pressed && styles.pressed]}>
          <Text style={styles.designerSaveText}>{copy.avatarChoose}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onReset} style={({ pressed }) => [styles.designerCancel, pressed && styles.pressed]}>
          <Text style={styles.designerCancelText}>{copy.avatarReset}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.avatarCloseButton, pressed && styles.pressed]}>
          <Text style={styles.avatarCloseText}>{copy.cancel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function StatePanel({ icon, title, body, action, onPress }: { icon: string; title: string; body: string; action: string; onPress: () => void }) {
  return <SheetSurface style={styles.statePanel}><Text style={styles.stateIcon}>{icon}</Text><Text style={styles.stateTitle}>{title}</Text><Text style={styles.stateBody}>{body}</Text><Pressable accessibilityRole="button" onPress={onPress} style={styles.primaryCompact}><Text style={styles.primaryCompactText}>{action}</Text></Pressable></SheetSurface>;
}

const styles = StyleSheet.create({
  fullPanel: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: 16, paddingTop: 16 },
  pickerHeader: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  headerCopy: { flex: 1, minWidth: 0 },
  pickerTitle: { fontSize: 25, lineHeight: 30, fontWeight: "900", color: colors.ink },
  pickerSubtitle: { ...typography.small, color: colors.muted, marginTop: 3 },
  closeButton: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  tabs: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.surface, padding: 4, flexDirection: "row", ...shadows.card },
  tab: { flex: 1, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  tabActive: { backgroundColor: colors.ink },
  tabText: { ...typography.small, color: colors.muted, fontWeight: "800" },
  tabTextActive: { color: colors.inverse },
  templateList: { paddingVertical: 12, gap: 11, paddingBottom: 24 },
  templateRow: { minHeight: 140, borderRadius: 24, backgroundColor: colors.surface, padding: 8, flexDirection: "row", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadows.card },
  templateRowSelected: { borderWidth: 2, borderColor: colors.ink },
  templateRowLarge: { flexDirection: "column" },
  templateImageLarge: { width: "100%", height: 180 },
  templateImage: { width: 128, height: 122, borderRadius: 20, backgroundColor: colors.softFill },
  templateCopy: { flex: 1, minWidth: 0, paddingVertical: 5, paddingHorizontal: 10 },
  templateBadgeRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  productIcon: { width: 30, height: 30, borderRadius: 11, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  productIconText: { color: colors.inverse, fontSize: 12 },
  sourceBadge: { ...typography.utility, color: colors.muted, backgroundColor: colors.softFill, borderRadius: radii.pill, paddingHorizontal: 8, paddingVertical: 4, fontWeight: "900" },
  templateTitle: { ...typography.heading, color: colors.ink, marginTop: 7 },
  templateMeta: { ...typography.small, color: colors.muted, marginTop: 2 },
  templateFooter: { flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 6 },
  attributeCount: { ...typography.utility, color: colors.muted },
  selectLabel: { ...typography.small, color: colors.teal, fontWeight: "900" },
  emptyTemplates: { minHeight: 230, borderRadius: 24, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  emptyIcon: { color: colors.muted, fontSize: 32 },
  emptyTitle: { ...typography.heading, color: colors.ink, marginTop: 10 },
  emptyBody: { ...typography.small, color: colors.muted, marginTop: 4 },
  sheetPanel: { borderTopLeftRadius: 30, borderTopRightRadius: 30, backgroundColor: colors.surface, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 18 },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill, alignSelf: "center" },
  sheetHeader: { paddingBottom: spacing.sm },
  sheetTitleRow: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  sheetTitle: { ...typography.title, color: colors.ink },
  sheetSubtitle: { ...typography.small, color: colors.muted, marginTop: 2 },
  attributeSummary: { ...typography.utility, color: colors.teal, fontWeight: "800", marginTop: 3 },
  attributeHint: { ...typography.caption, color: colors.muted, backgroundColor: colors.raisedSurface, borderRadius: radii.sm, paddingHorizontal: 10, paddingVertical: 7, marginBottom: 10 },
  groupHeading: { ...typography.caption, color: colors.muted, fontWeight: "800", marginTop: 4, marginBottom: 6, paddingHorizontal: 2 },
  variantPreviewCard: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.xs, padding: spacing.xs + 2, borderRadius: radii.md, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  variantPreviewThumb: { width: 54, height: 54, borderRadius: radii.sm, backgroundColor: colors.softFill },
  variantPreviewFallback: { width: 54, height: 54, borderRadius: radii.sm, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  variantPreviewBody: { flex: 1, minWidth: 0, gap: 2 },
  variantPreviewName: { ...typography.label, color: colors.ink },
  variantPreviewMetaRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  variantPreviewPrice: { ...typography.label, color: colors.ink, fontWeight: "800" },
  stockPill: { borderRadius: radii.pill, paddingHorizontal: 7, paddingVertical: 1 },
  stockPillOk: { backgroundColor: colors.successSoft },
  stockPillEmpty: { backgroundColor: colors.roseSoft },
  stockPillText: { fontSize: 11, lineHeight: 14, fontWeight: "700" },
  stockPillOkText: { color: colors.success },
  stockPillEmptyText: { color: colors.rose },
  verifiedPill: { borderRadius: radii.pill, paddingHorizontal: 7, paddingVertical: 1, backgroundColor: colors.tealSoft },
  verifiedPillText: { fontSize: 11, lineHeight: 14, fontWeight: "700", color: colors.teal },
  attributeScroll: { flexShrink: 1 },
  choiceSection: { borderRadius: 18, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: 11, marginBottom: 9 },
  fixedFactsCard: { borderRadius: 18, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: 12, paddingVertical: 4, marginBottom: 9 },
  fixedFactRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, paddingVertical: 9 },
  fixedFactRowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  fixedFactLabel: { ...typography.small, color: colors.muted, fontWeight: "700" },
  fixedFactValue: { ...typography.small, color: colors.ink, fontWeight: "700", flexShrink: 1, textAlign: "right" },
  sectionLabel: { ...typography.small, color: colors.secondaryInk, fontWeight: "900" },
  sectionValue: { ...typography.utility, color: colors.muted, fontWeight: "700" },
  choiceRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  selectAction: { flexDirection: "row", alignItems: "center", gap: spacing.xxs },
  pressed: { opacity: 0.68 },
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
  avatarPreviewRow: { alignItems: "center", gap: spacing.xs, marginTop: spacing.md },
  avatarPreview: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.softFill },
  avatarActionStack: { gap: spacing.xs, marginTop: spacing.md },
  avatarCloseButton: { minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  avatarCloseText: { ...typography.small, color: colors.muted, fontWeight: "700" },
});
