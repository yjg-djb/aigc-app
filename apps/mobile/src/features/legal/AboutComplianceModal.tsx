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
          <Pressable accessibilityRole="button" accessibilityLabel={`关闭关于${APP_DISPLAY_NAME}`} onPress={onClose} style={styles.scrim} />
          <SheetSurface accessibilityViewIsModal style={styles.sheet}>
            <View style={styles.handle} />
            <View style={styles.header}>
              <Text accessibilityRole="header" style={styles.title}>关于{APP_DISPLAY_NAME}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={onClose} style={styles.close}>
                <AppIcon name="close" color={colors.ink} size={20} />
              </Pressable>
            </View>
            <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
              <View style={styles.brandHeader}>
                <Text style={styles.brandName}>{APP_DISPLAY_NAME}</Text>
                <Text style={styles.brandVersion}>版本 v{APP_VERSION}</Text>
              </View>

              <View style={styles.group}>
                <ComplianceRow label="用户协议" onPress={() => setActiveDoc("terms")} />
                <View style={styles.divider} />
                <ComplianceRow label="隐私政策" onPress={() => setActiveDoc("privacy")} />
                <View style={styles.divider} />
                <ComplianceRow label="第三方 SDK 清单" onPress={() => setActiveDoc("third-parties")} />
                <View style={styles.divider} />
                <ComplianceRow label="客服与支持" onPress={() => setActiveDoc("support")} />
              </View>

              <View style={styles.footer}>
                <Text selectable style={styles.footerLine}>APP 备案号：{icpNumber}</Text>
                <Text selectable style={styles.footerLine}>运营主体：{OPERATOR_NAME}</Text>
                <Text selectable style={styles.footerLine}>客服邮箱：{SUPPORT_EMAIL}</Text>
              </View>
            </ScrollView>
          </SheetSurface>
        </View>
      </AppModal>
      <LegalDocumentModal kind={activeDoc} onClose={() => setActiveDoc(null)} reducedMotion={reducedMotion} />
    </>
  );
}

function ComplianceRow({ label, onPress }: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <AppIcon name="chevron-right" size={16} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  scrim: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim },
  sheet: { maxHeight: "82%", borderTopLeftRadius: radii.xxl, borderTopRightRadius: radii.xxl, backgroundColor: colors.canvas, paddingTop: spacing.sm, paddingHorizontal: spacing.lg },
  handle: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.xs, minHeight: 44, marginTop: spacing.xs },
  title: { ...typography.heading, color: colors.ink, flex: 1 },
  close: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", marginRight: -12 },
  scroll: { flexShrink: 1 },
  content: { gap: spacing.md, paddingBottom: spacing.xl },
  brandHeader: { alignItems: "center", paddingTop: spacing.xs, paddingBottom: spacing.xxs, gap: 4 },
  brandName: { ...typography.title, color: colors.ink },
  brandVersion: { ...typography.small, color: colors.muted },
  group: { borderRadius: radii.lg, backgroundColor: colors.surface, overflow: "hidden" },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: 15 },
  row: { minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, paddingHorizontal: 15, paddingVertical: 10 },
  rowLabel: { ...typography.body, color: colors.ink, fontWeight: "500", flex: 1 },
  footer: { alignItems: "center", gap: 4, paddingTop: spacing.xs },
  footerLine: { ...typography.caption, color: colors.muted, textAlign: "center" },
  pressed: { opacity: 0.68 },
});
