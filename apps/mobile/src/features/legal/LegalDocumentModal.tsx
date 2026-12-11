import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { openRegistrationPolicy } from "../../platform/auth/phoneRegistration.ts";
import { getLegalDocument, type LegalDocumentKind } from "../../shared/legal/appLegalMetadata.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { AppModal, SheetSurface } from "../../shared/ui/AppModal.tsx";

export function LegalDocumentModal({
  kind,
  onClose,
  reducedMotion = false,
}: {
  readonly kind: LegalDocumentKind | null;
  readonly onClose: () => void;
  readonly reducedMotion?: boolean;
}) {
  const [linkError, setLinkError] = useState("");
  if (!kind) return null;
  const doc = getLegalDocument(kind);

  const openWeb = () => {
    setLinkError("");
    openRegistrationPolicy(doc.url).catch(() => {
      setLinkError("暂时无法打开网页版，您可直接在当前页面阅读完整概要。");
    });
  };

  return (
    <AppModal
      animationType={reducedMotion ? "none" : "slide"}
      transparent
      visible
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭法律文本" onPress={onClose} style={styles.scrim} />
        <SheetSurface accessibilityViewIsModal style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text accessibilityRole="header" style={styles.title}>{doc.title}</Text>
              <Text style={styles.subtitle}>{doc.subtitle}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={onClose} style={styles.close}>
              <AppIcon name="close" color={colors.ink} size={20} />
            </Pressable>
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            {doc.sections.map((section) => (
              <View key={section.heading} style={styles.section}>
                <Text style={styles.sectionHeading}>{section.heading}</Text>
                {section.paragraphs.map((paragraph) => (
                  <Text key={paragraph} selectable style={styles.paragraph}>{paragraph}</Text>
                ))}
              </View>
            ))}
            <View style={styles.webRow}>
              <Pressable accessibilityRole="button" onPress={openWeb} style={({ pressed }) => [styles.webButton, pressed && styles.pressed]}>
                <Text style={styles.webButtonText}>在浏览器打开完整网页版</Text>
              </Pressable>
              {linkError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{linkError}</Text> : null}
            </View>
          </ScrollView>
        </SheetSurface>
      </View>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  scrim: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim },
  sheet: { maxHeight: "86%", borderTopLeftRadius: radii.xxl, borderTopRightRadius: radii.xxl, backgroundColor: colors.canvas, paddingTop: spacing.sm, paddingHorizontal: spacing.lg },
  handle: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill },
  header: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm, paddingVertical: spacing.md },
  headerCopy: { flex: 1, gap: spacing.xxs },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.muted },
  close: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", marginRight: -spacing.sm },
  scroll: { flexShrink: 1 },
  content: { gap: spacing.md, paddingBottom: spacing.xl },
  section: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.xs },
  sectionHeading: { ...typography.heading, color: colors.ink },
  paragraph: { ...typography.body, color: colors.secondaryInk, lineHeight: 22 },
  webRow: { gap: spacing.xs, paddingTop: spacing.xs },
  webButton: { minHeight: 46, borderRadius: radii.md, borderWidth: 1, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  webButtonText: { ...typography.label, color: colors.brandBlue },
  pressed: { opacity: 0.75 },
  error: { ...typography.small, color: colors.rose, textAlign: "center" },
});
