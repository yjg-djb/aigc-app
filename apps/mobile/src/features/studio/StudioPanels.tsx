import { Image, type ImageSourcePropType, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { zhCN } from "../../shared/messages/zh-CN";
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
  uploadError: string;
  privacyAccepted: boolean;
  hasSelfPhoto: boolean;
  onClose: () => void;
  onDeleteSelfPhoto: () => void;
  onSelectSubject: (id: string) => void;
  onSelectScene: (scene: string) => void;
  onSelectSource: (source: "system" | "self") => void;
  onTogglePrivacy: () => void;
  onUpload: () => void;
};

export function StudioPreviewPicker({ visible, subjectId, scene, sourceMode, uploadError, privacyAccepted, hasSelfPhoto, onClose, onDeleteSelfPhoto, onSelectSubject, onSelectScene, onSelectSource, onTogglePrivacy, onUpload }: PickerProps) {
  const reducedMotion = useReducedMotion();
  const layoutPolicy = resolveMobileLayoutPolicy(useWindowDimensions());
  return (
    <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.modalRoot}>
        <Pressable accessibilityLabel="关闭人物选择" accessibilityRole="button" onPress={onClose} style={styles.scrim} />
        <View accessibilityViewIsModal style={[styles.sheet, { maxHeight: layoutPolicy.sheetMaxHeight }]}>
          <View style={styles.handle} />
          <View style={styles.sheetHeader}>
            <View style={styles.headingCopy}>
              <Text style={styles.sheetTitle}>选择数字人</Text>
              <Text style={styles.sheetBody}>数字人只关联服装、鞋包和饰品；也可上传本人全身照片完成试穿。</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={onClose} style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}><AppIcon color={colors.secondaryInk} name="close" size={16} /></Pressable>
          </View>

          <View style={styles.sourceTabs}>
            {(["system", "self"] as const).map((item) => (
              <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: sourceMode === item }} onPress={() => onSelectSource(item)} style={[styles.sourceTab, sourceMode === item && styles.sourceTabActive]}>
                <Text style={[styles.sourceTabText, sourceMode === item && styles.sourceTabTextActive]}>{item === "system" ? "系统模特" : "本人照片"}</Text>
              </Pressable>
            ))}
          </View>

          <ScrollView showsVerticalScrollIndicator={false} style={styles.pickerScroll}>
            {sourceMode === "system" ? (
              <View style={styles.subjectGrid}>
                {studioSubjects.map((subject) => (
                  <Pressable key={subject.id} accessibilityRole="button" accessibilityState={{ selected: subject.id === subjectId }} onPress={() => onSelectSubject(subject.id)} style={[styles.subjectCard, subject.id === subjectId && styles.subjectCardActive]}>
                    <Image source={subject.source} resizeMode="cover" style={styles.subjectImage} />
                    <Text numberOfLines={1} style={styles.subjectName}>{subject.name}</Text>
                    <Text numberOfLines={1} style={styles.subjectMeta}>{subject.meta}</Text>
                  </Pressable>
                ))}
              </View>
            ) : (
              <View>
                <View style={styles.privacyCard}><Text style={styles.privacyTitle}>本人照片隐私说明</Text><Text style={styles.privacyBody}>仅用于本次虚拟试穿，由 AI 服务处理；默认保留 24 小时或在你主动删除时提前清除，不用于模型训练。</Text><Pressable accessibilityRole="switch" accessibilityState={{ checked: privacyAccepted }} onPress={onTogglePrivacy} style={({ pressed }) => [styles.consentRow, pressed && styles.rowPressed]}><View style={[styles.consentBox, privacyAccepted && styles.consentBoxActive]}>{privacyAccepted ? <AppIcon color={colors.inverse} name="check" size={11} /> : null}</View><Text style={styles.consentText}>我已阅读并同意用于虚拟试穿处理</Text></Pressable></View>
                <Pressable accessibilityRole="button" accessibilityState={{ disabled: !privacyAccepted }} disabled={!privacyAccepted} onPress={onUpload} style={[styles.uploadCard, !privacyAccepted && styles.uploadCardDisabled]}>
                  <View style={styles.uploadIcon}><Text style={styles.uploadIconText}>↑</Text></View>
                  <View style={styles.uploadCopy}>
                    <Text style={styles.uploadTitle}>上传本人全身照片</Text>
                    <Text style={styles.uploadBody}>{privacyAccepted ? "建议正面站立、光线均匀、完整露出全身" : "同意隐私说明后才可选择照片"}</Text>
                  </View>
                  <AppIcon color={colors.muted} name="chevron-right" size={17} />
                </Pressable>
                <View style={styles.photoState}><View><Text style={styles.photoStateTitle}>{hasSelfPhoto ? "本人照片已选择" : "当前没有本人照片"}</Text><Text style={styles.photoStateBody}>{hasSelfPhoto ? "可立即删除；删除后回到系统模特" : "照片不会在本地演示中伪造保存"}</Text></View><Pressable accessibilityRole="button" accessibilityState={{ disabled: !hasSelfPhoto }} disabled={!hasSelfPhoto} onPress={onDeleteSelfPhoto} style={[styles.deletePhoto, !hasSelfPhoto && styles.deletePhotoDisabled]}><Text style={styles.deletePhotoText}>删除</Text></Pressable></View>
              </View>
            )}
            {uploadError ? <Pressable accessibilityHint="再次尝试选择本人照片" accessibilityRole="button" onPress={onUpload} style={styles.errorBanner}><Text style={styles.errorText}>{uploadError}</Text></Pressable> : null}

            <Text style={styles.sectionTitle}>展示环境</Text>
            <View style={styles.sceneGrid}>
              {studioScenes.map((item) => (
                <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: item === scene }} onPress={() => onSelectScene(item)} style={[styles.sceneButton, item === scene && styles.sceneButtonActive]}>
                  <Text style={[styles.sceneText, item === scene && styles.sceneTextActive]}>{item}</Text>
                  {item === scene ? <AppIcon color={colors.inverse} name="check" size={13} /> : null}
                </Pressable>
              ))}
            </View>
          </ScrollView>

          <Pressable accessibilityRole="button" onPress={onClose} style={styles.applyButton}><Text style={styles.applyText}>应用并返回预览</Text></Pressable>
        </View>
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
        <View accessibilityViewIsModal style={[styles.productSheet, { maxHeight: layoutPolicy.compactSheetMaxHeight }]}>
          <View style={styles.handle} />
          <View style={styles.sheetHeader}>
            <View style={styles.headingCopy}>
              <Text style={styles.sheetTitle}>当前展示商品</Text>
              <Text style={styles.sheetBody}>选择商品后只会进入本地购买与购物车预览</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={onClose} style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}><AppIcon color={colors.secondaryInk} name="close" size={16} /></Pressable>
          </View>
          <LocalPreviewNotice message={zhCN.boundaries.localCommerce} style={styles.productBoundary} />
          <ScrollView contentContainerStyle={styles.productList} showsVerticalScrollIndicator={false} style={styles.productScroll}>
            {products.map((product) => {
              const inCart = cartIds.includes(product.id);
              return (
                <View key={product.id} style={styles.productRow}>
                  <Image source={product.source} style={styles.productImage} />
                  <View style={styles.productCopy}>
                    <Text numberOfLines={1} style={styles.productTitle}>{product.title}</Text>
                    <Text style={styles.productMeta}>{product.type} · {product.material}</Text>
                    <Text style={styles.productPrice}>{product.price}</Text>
                  </View>
                  <View style={styles.productActions}>
                    <Pressable accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityLabel={`进入${product.title}本地结算预览`} accessibilityRole="button" onPress={() => onBuy(product)} style={styles.buyButton}><Text style={styles.buyText}>结算预览</Text></Pressable>
                    <Pressable accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityLabel={`${inCart ? "已在本地购物车预览" : "加入本地购物车预览"}：${product.title}`} accessibilityRole="button" accessibilityState={{ disabled: inCart }} disabled={inCart} onPress={() => onAddToCart(product)} style={styles.cartButton}><Text style={[styles.cartText, inCart && styles.cartTextDisabled]}>{inCart ? "本地已加购" : "本地加购"}</Text></Pressable>
                  </View>
                </View>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: 10, paddingBottom: spacing.lg, ...shadows.navigation },
  productSheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: 10, paddingBottom: spacing.lg, ...shadows.navigation },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill },
  sheetHeader: { marginTop: 14, flexDirection: "row", alignItems: "flex-start", gap: 12 },
  headingCopy: { flex: 1 },
  sheetTitle: { ...typography.heading, color: colors.ink, fontWeight: "900" },
  sheetBody: { ...typography.small, color: colors.muted, marginTop: 3 },
  productBoundary: { marginTop: spacing.sm },
  closeButton: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: touchTargets.minimum / 2, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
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
  uploadCard: { minHeight: 84, borderRadius: 18, borderWidth: 1, borderStyle: "dashed", borderColor: colors.strongLine, backgroundColor: colors.raisedSurface, padding: 12, flexDirection: "row", alignItems: "center", gap: 12 },
  uploadCardDisabled: { opacity: 0.46 },
  uploadIcon: { width: 54, height: 54, borderRadius: 14, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadows.card },
  uploadIconText: { fontSize: 22, color: colors.ink },
  uploadCopy: { flex: 1 },
  uploadTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  uploadBody: { ...typography.utility, color: colors.muted, marginTop: 3 },
  privacyCard: { borderRadius: 17, backgroundColor: colors.infoSoft, padding: 13, marginBottom: 10 },
  privacyTitle: { ...typography.small, color: colors.info, fontWeight: "900" },
  privacyBody: { ...typography.small, color: colors.info, marginTop: 4 },
  consentRow: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: 8, marginTop: 7 },
  consentBox: { width: 20, height: 20, borderRadius: 6, borderWidth: 1, borderColor: colors.info, alignItems: "center", justifyContent: "center" },
  consentBoxActive: { backgroundColor: colors.info },
  consentText: { ...typography.label, color: colors.info, flex: 1 },
  photoState: { minHeight: 61, borderRadius: radii.md, backgroundColor: colors.softFill, paddingHorizontal: 12, marginTop: 9, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  photoStateTitle: { ...typography.small, color: colors.secondaryInk, fontWeight: "900" },
  photoStateBody: { ...typography.utility, color: colors.muted, marginTop: 2 },
  deletePhoto: { minHeight: touchTargets.minimum, borderRadius: 11, backgroundColor: colors.roseSoft, paddingHorizontal: 11, alignItems: "center", justifyContent: "center" },
  deletePhotoDisabled: { opacity: 0.35 },
  deletePhotoText: { ...typography.label, color: colors.rose, fontWeight: "900" },
  errorBanner: { borderRadius: 13, backgroundColor: colors.roseSoft, padding: 10, marginTop: 9 },
  errorText: { ...typography.small, color: colors.rose, fontWeight: "800" },
  sectionTitle: { ...typography.small, color: colors.ink, fontWeight: "900", marginTop: 16, marginBottom: 8 },
  sceneGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  sceneButton: { width: "48.7%", minHeight: touchTargets.minimum, borderRadius: 14, backgroundColor: colors.softFill, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sceneButtonActive: { backgroundColor: colors.ink },
  sceneText: { ...typography.small, color: colors.secondaryInk, fontWeight: "800" },
  sceneTextActive: { color: colors.inverse },
  rowPressed: { backgroundColor: colors.raisedSurface },
  pressed: { opacity: 0.68 },
  applyButton: { minHeight: 48, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginTop: 14, paddingHorizontal: spacing.sm },
  applyText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  productScroll: { flexShrink: 1 },
  productList: { paddingTop: 14, paddingBottom: 4, gap: 10 },
  productRow: { minHeight: 84, borderRadius: 18, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: 10, flexDirection: "row", alignItems: "center", gap: 10 },
  productImage: { width: 64, height: 64, borderRadius: 14, backgroundColor: colors.softFill },
  productCopy: { flex: 1, minWidth: 0 },
  productTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  productMeta: { ...typography.utility, color: colors.muted, marginTop: 3 },
  productPrice: { ...typography.small, color: colors.ink, fontWeight: "900", marginTop: 3 },
  productActions: { width: 82, gap: 6 },
  buyButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  buyText: { ...typography.label, color: colors.inverse },
  cartButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  cartText: { ...typography.label, color: colors.secondaryInk },
  cartTextDisabled: { color: colors.quiet },
});
