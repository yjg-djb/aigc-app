import { AppModal as Modal } from "../../shared/ui/AppModal";
import { SheetSurface } from "../../shared/ui/AppModal";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { createStudioOverlays } from "../../shared/messages/createStudioOverlays.zh-CN";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";

type Props = {
  visible: boolean;
  accepted: boolean;
  hasPhoto: boolean;
  error: string;
  onClose: () => void;
  onToggleConsent: () => void;
  onChoosePhoto: () => void;
  onDeletePhoto: () => void;
  onUseSystem: () => void;
};

/** Consent is local UI state; this sheet does not acquire or upload a photo. */
export function StudioSubjectPrivacySheet({ visible, accepted, hasPhoto, error, onClose, onToggleConsent, onChoosePhoto, onDeletePhoto, onUseSystem }: Props) {
  const { height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const copy = createStudioOverlays.privacy;
  return <Modal visible={visible} transparent animationType={reduced ? "none" : "slide"} onRequestClose={onClose}>
    <View style={styles.root}>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={styles.scrim} />
      <SheetSurface accessibilityViewIsModal style={[styles.sheet, { height: Math.min(560, height - 32) }]}>
        <View style={styles.handle} />
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={styles.close}><AppIcon name="close" color={colors.ink} size={18} /></Pressable>
        </View>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <Text style={styles.description}>{copy.description}</Text>
          <View style={styles.guard}>
            <Text style={styles.guardTitle}>{copy.guardTitle}</Text>
            <Text style={styles.guardBody}>{copy.guardBody}</Text>
          </View>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: accepted }} onPress={onToggleConsent} style={[styles.consent, !accepted && styles.consentUnchecked]}>
            {accepted ? <AppIcon name="check" color={colors.inverse} size={14} /> : <View style={styles.uncheckedIcon} />}
            <Text style={[styles.consentText, !accepted && styles.consentUncheckedText]}>{copy.consent}</Text>
          </Pressable>
          <View style={styles.photoActions}>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: !accepted }} disabled={!accepted} onPress={onChoosePhoto} style={[styles.secondary, !accepted && styles.disabled]}><Text style={styles.secondaryText}>{copy.choose}</Text></Pressable>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: !hasPhoto }} disabled={!hasPhoto} onPress={onDeletePhoto} style={[styles.secondary, !hasPhoto && styles.disabled]}><Text style={styles.secondaryText}>{copy.remove}</Text></Pressable>
          </View>
          {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
        </ScrollView>
        <View style={styles.footer}>
          <Pressable accessibilityRole="button" onPress={onUseSystem} style={styles.primary}><Text style={styles.primaryText}>{copy.useSystem}</Text></Pressable>
        </View>
      </SheetSurface>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.imageShade },
  sheet: { width: "100%", maxWidth: 600, alignSelf: "center", backgroundColor: colors.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, overflow: "hidden" },
  handle: { alignSelf: "center", marginTop: spacing.sm, width: 40, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill },
  header: { flexDirection: "row", alignItems: "center", paddingLeft: spacing.md, paddingRight: spacing.sm, marginTop: spacing.md },
  title: { ...typography.title, color: colors.ink, flex: 1 },
  close: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  scroll: { flex: 1 },
  content: { padding: spacing.md, paddingTop: spacing.sm },
  description: { ...typography.body, color: colors.muted },
  guard: { minHeight: 116, marginTop: spacing.lg, borderRadius: radii.lg, padding: spacing.md, backgroundColor: colors.infoSoft },
  guardTitle: { ...typography.heading, color: colors.info },
  guardBody: { ...typography.body, color: colors.info, marginTop: spacing.xs },
  consent: { alignSelf: "flex-start", maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: spacing.xs, minHeight: touchTargets.minimum, marginTop: spacing.md, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.sm, backgroundColor: colors.ink, borderWidth: 1, borderColor: colors.ink },
  consentUnchecked: { backgroundColor: colors.surface, borderColor: colors.strongLine },
  consentText: { ...typography.body, color: colors.inverse, fontWeight: "700", flexShrink: 1 },
  consentUncheckedText: { color: colors.ink },
  uncheckedIcon: { width: 14, height: 14, borderWidth: 1, borderColor: colors.muted, borderRadius: 3 },
  photoActions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.md },
  secondary: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, justifyContent: "center", borderRadius: 14, borderWidth: 1, borderColor: colors.strongLine },
  secondaryText: { ...typography.body, color: colors.ink, fontWeight: "700" },
  disabled: { opacity: 0.45 },
  error: { ...typography.small, color: colors.muted, marginTop: spacing.sm },
  footer: { padding: spacing.md },
  primary: { minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  primaryText: { ...typography.body, color: colors.inverse, fontWeight: "700" },
});
