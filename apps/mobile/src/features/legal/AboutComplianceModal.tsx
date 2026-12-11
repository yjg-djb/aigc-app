import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  APP_DISPLAY_NAME,
  APP_VERSION,
  OPERATOR_NAME,
  resolveAppIcpNumber,
  SUPPORT_EMAIL,
  type LegalDocumentKind,
} from "../../shared/legal/appLegalMetadata.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { AppModal, SheetSurface } from "../../shared/ui/AppModal.tsx";
import { LegalDocumentModal } from "./LegalDocumentModal.tsx";

export function AboutComplianceModal({
  visible,
  onClose,
  reducedMotion = false,
}: {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly reducedMotion?: boolean;
}) {
  const [activeDoc, setActiveDoc] = useState<LegalDocumentKind | null>(null);
  const icpNumber = resolveAppIcpNumber();

  if (!visible) return null;

  return (
    <>
      <AppModal
        animationType={reducedMotion ? "none" : "slide"}
        transparent
        visible={visible}
        onRequestClose={onClose}
      >
        <View style={styles.root}>
          <Pressable accessibilityRole="button" accessibilityLabel="关闭关于与合规" onPress={onClose} style={styles.scrim} />
          <SheetSurface accessibilityViewIsModal style={styles.sheet}>
            <View style={styles.handle} />
            <View style={styles.header}>
              <Text accessibilityRole="header" style={styles.title}>关于{APP_DISPLAY_NAME}与合规信息</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={onClose} style={styles.close}>
                <AppIcon name="close" color={colors.ink} size={20} />
              </Pressable>
            </View>
            <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
              <View style={styles.metaCard}>
                <Text style={styles.appTitle}>{APP_DISPLAY_NAME}</Text>
                <Text style={styles.metaLine}>版本号：{APP_VERSION}</Text>
                <Text selectable style={styles.metaLine}>APP 备案号：{icpNumber}</Text>
                <Text selectable style={styles.metaLine}>运营主体：{OPERATOR_NAME}</Text>
                <Text selectable style={styles.metaLine}>客服与隐私邮箱：{SUPPORT_EMAIL}</Text>
              </View>

              <View style={styles.group}>
                <ComplianceRow label={`《${APP_DISPLAY_NAME}用户协议》`} detail="服务范围、免费创作额度与售后保障" onPress={() => setActiveDoc("terms")} />
                <View style={styles.divider} />
                <ComplianceRow label={`《${APP_DISPLAY_NAME} APP 隐私政策》`} detail="权限说明、境内存储与账号注销规则" onPress={() => setActiveDoc("privacy")} />
                <View style={styles.divider} />
                <ComplianceRow label="第三方服务与 SDK 共享清单" detail="支付宝 SDK、系统组件与合作服务披露" onPress={() => setActiveDoc("third-parties")} />
                <View style={styles.divider} />
                <ComplianceRow label="技术支持与客户服务" detail="订单售后、举报屏蔽与人工客服邮箱" onPress={() => setActiveDoc("support")} />
              </View>
            </ScrollView>
          </SheetSurface>
        </View>
      </AppModal>
      <LegalDocumentModal kind={activeDoc} onClose={() => setActiveDoc(null)} reducedMotion={reducedMotion} />
    </>
  );
}

function ComplianceRow({ label, detail, onPress }: { readonly label: string; readonly detail: string; readonly onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <View style={styles.rowCopy}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={styles.rowDetail}>{detail}</Text>
      </View>
      <AppIcon name="chevron-right" size={17} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  scrim: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim },
  sheet: { maxHeight: "82%", borderTopLeftRadius: radii.xxl, borderTopRightRadius: radii.xxl, backgroundColor: colors.canvas, paddingTop: spacing.sm, paddingHorizontal: spacing.lg },
  handle: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 60 },
  title: { ...typography.title, color: colors.ink, flex: 1 },
  close: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", marginRight: -spacing.sm },
  scroll: { flexShrink: 1 },
  content: { gap: spacing.md, paddingBottom: spacing.xl },
  metaCard: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.xs },
  appTitle: { ...typography.title, color: colors.ink, marginBottom: spacing.xxs },
  metaLine: { ...typography.small, color: colors.secondaryInk, lineHeight: 20 },
  group: { borderRadius: radii.lg, backgroundColor: colors.surface, paddingHorizontal: spacing.md, overflow: "hidden" },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.strongLine },
  row: { minHeight: 60, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.sm },
  rowCopy: { flex: 1, gap: 2 },
  rowLabel: { ...typography.body, color: colors.ink, fontWeight: "600" },
  rowDetail: { ...typography.small, color: colors.muted },
  pressed: { opacity: 0.7 },
});
