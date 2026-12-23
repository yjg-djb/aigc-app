import { AppModal as Modal } from "../../shared/ui/AppModal";
import { SheetSurface } from "../../shared/ui/AppModal";
import type { ReactNode } from "react";
import { Image, type ImageSourcePropType, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { useKeyboardLift } from "../../shared/layout/useKeyboardHeight.ts";
import { KeyboardSyncView } from "../../shared/layout/KeyboardSyncView.tsx";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { zhCN } from "../../shared/messages/zh-CN";
import { createStudioOverlays } from "../../shared/messages/createStudioOverlays.zh-CN";
import { LocalPreviewNotice } from "../../shared/ui/LocalPreviewNotice";
import { AppIcon } from "../../shared/ui/AppIcon";

export type StudioSubject = {
  id: string;
  name: string;
  meta: string;
  source: ImageSourcePropType;
};

export const studioSubjects: readonly StudioSubject[] = [
  { id: "bob", name: "短发都市模特", meta: "通勤 · 真人穿搭", source: require("../../../assets/model-female-bob.webp") },
  { id: "braids", name: "编发运动模特", meta: "户外 · 真人穿搭", source: require("../../../assets/model-female-braids.webp") },
  { id: "east-asian", name: "东亚男性模特", meta: "机能 · 真人穿搭", source: require("../../../assets/model-male-east-asian.webp") },
] as const;

export const studioScenes = ["生活方式", "雪场", "城市街道", "极简影棚"] as const;

type PickerProps = {
  visible: boolean;
  subjectId: string;
  scene: string;
  sourceMode: "system" | "self";
  onClose: () => void;
  onSelectSubject: (id: string) => void;
  onSelectScene: (scene: string) => void;
  onSelectSource: (source: "system" | "self") => void;
  liveSettings?: ReactNode;
  /** User-approved 2026-11-08: the vehicle panel names itself; the person picker keeps its title. */
  title?: string;
  closeLabel?: string;
};

export function StudioPreviewPicker({ visible, subjectId, scene, sourceMode, onClose, onSelectSubject, onSelectScene, onSelectSource, liveSettings, title = "选择数字人", closeLabel = "关闭人物选择" }: PickerProps) {
  const reducedMotion = useReducedMotion();
  const viewport = useWindowDimensions();
  const layoutPolicy = resolveMobileLayoutPolicy(viewport);
  const { lift: keyboardLift, inset: keyboardInset, rootRef: keyboardRootRef, onRootLayout: onKeyboardRootLayout, nativeSyncId } = useKeyboardLift(0, visible, 0);
  const sheetMaxHeight = keyboardInset > 0
    ? Math.max(240, Math.round(viewport.height - keyboardInset - 80))
    : layoutPolicy.sheetMaxHeight;
  return (
    <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={onClose} transparent visible={visible}>
      <View ref={keyboardRootRef} collapsable={false} onLayout={onKeyboardRootLayout} style={styles.modalRoot}>
        <Pressable accessibilityLabel={closeLabel} accessibilityRole="button" onPress={onClose} style={styles.scrim} />
        <KeyboardSyncView nativeSyncId={nativeSyncId} lift={keyboardLift}>
        <SheetSurface accessibilityViewIsModal style={[styles.sheet, { maxHeight: sheetMaxHeight }]}>
          <View style={styles.handle} />
          <View style={[styles.sheetHeader, styles.pickerHeader]}>
            <View style={styles.headingCopy}>
              <Text style={styles.sheetTitle}>{title}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={onClose} style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}><AppIcon color={colors.ink} name="close" size={20} /></Pressable>
          </View>

          {!liveSettings ? <View style={styles.sourceTabs}>
            {(["system", "self"] as const).map((item) => (
              <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: sourceMode === item }} onPress={() => onSelectSource(item)} style={[styles.sourceTab, sourceMode === item && styles.sourceTabActive]}>
                <Text style={[styles.sourceTabText, sourceMode === item && styles.sourceTabTextActive]}>{item === "system" ? "系统模特" : "本人照片"}</Text>
              </Pressable>
            ))}
          </View> : null}

          <ScrollView keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={styles.pickerScroll}>
            {liveSettings ?? <><View style={styles.subjectGrid}>
                {studioSubjects.map((subject) => (
                  <Pressable key={subject.id} accessibilityRole="button" accessibilityState={{ selected: subject.id === subjectId }} onPress={() => onSelectSubject(subject.id)} style={[styles.subjectCard, subject.id === subjectId && styles.subjectCardActive]}>
                    <Image source={subject.source} resizeMode="cover" style={styles.subjectImage} />
                    <Text numberOfLines={layoutPolicy.isLargeText ? undefined : 1} style={styles.subjectName}>{subject.name}</Text>
                    <Text numberOfLines={layoutPolicy.isLargeText ? undefined : 1} style={styles.subjectMeta}>{subject.meta}</Text>
                  </Pressable>
                ))}
              </View>

            <Text style={styles.sectionTitle}>展示环境</Text>
            <View style={styles.sceneGrid}>
              {studioScenes.map((item) => (
                <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: item === scene }} onPress={() => onSelectScene(item)} style={[styles.sceneButton, item === scene && styles.sceneButtonActive]}>
                  <Text style={[styles.sceneText, item === scene && styles.sceneTextActive]}>{item}</Text>
                  {item === scene ? <AppIcon color={colors.inverse} name="check" size={13} /> : null}
                </Pressable>
              ))}
            </View></>}
          </ScrollView>

          <Pressable accessibilityRole="button" onPress={onClose} style={styles.applyButton}><Text style={styles.applyText}>应用并返回预览</Text></Pressable>
        </SheetSurface>
        {keyboardInset > 0 ? <View pointerEvents="none" style={styles.sheetBackdrop} /> : null}
        </KeyboardSyncView>
      </View>
    </Modal>
  );
}

export type MatchedProduct = {
  id: string;
  title: string;
  type: string;
  material: string;
  price: string;
  source: ImageSourcePropType;
};

type ProductSheetProps = {
  visible: boolean;
  products: readonly MatchedProduct[];
  cartIds: readonly string[];
  onClose: () => void;
  onBuy: (product: MatchedProduct) => void;
  onAddToCart: (product: MatchedProduct) => void;
};

export function MatchedProductsSheet({ visible, products, cartIds, onClose, onBuy, onAddToCart }: ProductSheetProps) {
  const reducedMotion = useReducedMotion();
  const layoutPolicy = resolveMobileLayoutPolicy(useWindowDimensions());
  return (
    <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.modalRoot}>
        <Pressable accessibilityLabel="关闭当前展示商品" accessibilityRole="button" onPress={onClose} style={styles.scrim} />
        <SheetSurface accessibilityViewIsModal style={[styles.productSheet, { maxHeight: layoutPolicy.compactSheetMaxHeight }]}>
          <View style={styles.handle} />
          <View style={styles.sheetHeader}>
            <View style={styles.headingCopy}>
              <Text style={styles.sheetTitle}>当前展示商品</Text>
              <Text style={styles.sheetBody}>选择商品后只会进入本地购买与购物车预览</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={onClose} style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}><AppIcon color={colors.ink} name="close" size={20} /></Pressable>
          </View>
          <LocalPreviewNotice message={zhCN.boundaries.localCommerce} style={styles.productBoundary} />
          <ScrollView contentContainerStyle={styles.productList} showsVerticalScrollIndicator={false} style={styles.productScroll}>
            {products.map((product) => {
              const inCart = cartIds.includes(product.id);
              return (
                <View key={product.id} style={[styles.productRow, layoutPolicy.isLargeText && styles.productRowLarge]}>
                  <Image source={product.source} style={styles.productImage} />
                  <View style={styles.productCopy}>
                    <Text numberOfLines={layoutPolicy.isLargeText ? undefined : 2} style={styles.productTitle}>{product.title}</Text>
                    <Text style={styles.productMeta}>{product.type} · {product.material}</Text>
                    <Text style={styles.productPrice}>{product.price}</Text>
                  </View>
                  <View style={[styles.productActions, layoutPolicy.isLargeText && styles.productActionsLarge]}>
                    <Pressable accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityLabel={`进入${product.title}本地结算预览`} accessibilityRole="button" onPress={() => onBuy(product)} style={styles.buyButton}><Text style={styles.buyText}>结算预览</Text></Pressable>
                    <Pressable accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityLabel={`${inCart ? "已在本地购物车预览" : "加入本地购物车预览"}：${product.title}`} accessibilityRole="button" accessibilityState={{ disabled: inCart }} disabled={inCart} onPress={() => onAddToCart(product)} style={styles.cartButton}><Text style={[styles.cartText, inCart && styles.cartTextDisabled]}>{inCart ? "本地已加购" : "本地加购"}</Text></Pressable>
                  </View>
                </View>
              );
            })}
          </ScrollView>
        </SheetSurface>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pickerHeader: { alignItems: "center" },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: 10, paddingBottom: spacing.lg, ...shadows.navigation },
  sheetBackdrop: { position: "absolute", top: "100%", left: 0, right: 0, height: 600, backgroundColor: colors.surface },
  productSheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: 10, paddingBottom: spacing.lg, ...shadows.navigation },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill },
  sheetHeader: { marginTop: 10, flexDirection: "row", alignItems: "center", gap: 12 },
  headingCopy: { flex: 1 },
  sheetTitle: { ...typography.heading, color: colors.ink, fontWeight: "900" },
  sheetBody: { ...typography.small, color: colors.muted, marginTop: 3 },
  productBoundary: { marginTop: spacing.sm },
  closeButton: { width: touchTargets.minimum, height: touchTargets.minimum, marginRight: -12, alignItems: "center", justifyContent: "center" },
  sourceTabs: { marginTop: 14, padding: 4, borderRadius: radii.md, backgroundColor: colors.softFill, flexDirection: "row" },
  sourceTab: { flex: 1, minHeight: touchTargets.minimum, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  sourceTabActive: { backgroundColor: colors.surface, ...shadows.card },
  sourceTabText: { ...typography.small, color: colors.muted, fontWeight: "800" },
  sourceTabTextActive: { color: colors.ink },
  pickerScroll: { marginTop: 12, flexShrink: 1 },
  subjectGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  subjectCard: { width: "48.5%", borderRadius: radii.md, overflow: "hidden", backgroundColor: colors.raisedSurface, borderWidth: 2, borderColor: "transparent", paddingBottom: 8 },
  subjectCardActive: { borderColor: colors.ink },
  subjectImage: { width: "100%", height: 138, backgroundColor: colors.softFill },
  subjectName: { ...typography.label, color: colors.ink, marginTop: 7, marginHorizontal: 8 },
  subjectMeta: { ...typography.utility, color: colors.muted, marginTop: 1, marginHorizontal: 8 },
  sectionTitle: { ...typography.small, color: colors.ink, fontWeight: "900", marginTop: 16, marginBottom: 8 },
  sceneGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  sceneButton: { width: "48.7%", minHeight: touchTargets.minimum, borderRadius: 14, backgroundColor: colors.softFill, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sceneButtonActive: { backgroundColor: colors.ink },
  sceneText: { flexShrink: 1, ...typography.small, color: colors.secondaryInk, fontWeight: "800" },
  sceneTextActive: { color: colors.inverse },
  pressed: { opacity: 0.68 },
  applyButton: { minHeight: 48, borderRadius: radii.sm, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginTop: 14, paddingHorizontal: spacing.sm },
  applyText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  productScroll: { flexShrink: 1 },
  productList: { paddingTop: 14, paddingBottom: 4, gap: 10 },
  productRow: { minHeight: 84, borderRadius: 18, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: 10, flexDirection: "row", alignItems: "center", gap: 10 },
  productRowLarge: { flexDirection: "column", alignItems: "stretch" },
  productActionsLarge: { width: "100%" },
  productImage: { width: 64, height: 64, borderRadius: 14, backgroundColor: colors.softFill },
  productCopy: { flex: 1, minWidth: 0 },
  productTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  productMeta: { ...typography.utility, color: colors.muted, marginTop: 3 },
  productPrice: { ...typography.small, color: colors.ink, fontWeight: "900", marginTop: 3 },
  productActions: { width: 82, gap: 6 },
  buyButton: { minHeight: touchTargets.minimum, borderRadius: radii.sm, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  buyText: { ...typography.label, color: colors.inverse },
  cartButton: { minHeight: touchTargets.minimum, borderRadius: radii.sm, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  cartText: { ...typography.label, color: colors.secondaryInk },
  cartTextDisabled: { color: colors.quiet },
});
