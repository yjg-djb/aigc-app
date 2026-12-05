import { AppModal as Modal } from "../../shared/ui/AppModal";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";

const copy = zhCN.searchInputs;
/** Search by image (not yet open). Voice search was removed from every search page (user 2026-11-03). */
export function SearchInputOptions() {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const reduced = useReducedMotion();
  const close = () => { setOpen(false); setNotice(""); };
  return <>
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.image} onPress={() => setOpen(true)} style={styles.action}><OutlineIcon name="image" size={20} color={colors.muted} /><Text style={styles.actionText}>{copy.image}</Text></Pressable>
    </View>
    <Modal visible={open} transparent animationType={reduced ? "none" : "fade"} onRequestClose={close}>
      <View style={styles.overlay}>
        <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={close} style={styles.scrim} />
        <View accessibilityViewIsModal style={styles.card}>
          <View style={styles.header}><Text accessibilityRole="header" style={styles.title}>{copy.addImage}</Text><Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={close} style={styles.close}><AppIcon name="close" size={20} color={colors.ink} /></Pressable></View>
          <ScrollView contentContainerStyle={styles.body}>
            {copy.sources.map(source => <Pressable key={source} accessibilityRole="button" onPress={() => setNotice(copy.imageUnavailable)} style={styles.source}><Text style={styles.label}>{source}</Text></Pressable>)}
            {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  </>;
}
const styles = StyleSheet.create({
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
  action: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.sm, gap: spacing.xs },
  actionText: { ...typography.small, color: colors.muted },
  overlay: { flex: 1, justifyContent: "center", alignItems: "center", padding: spacing.md },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  card: { width: "100%", maxWidth: 360, maxHeight: "80%", borderRadius: radii.xl, backgroundColor: colors.surface, padding: spacing.md },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  title: { ...typography.title, color: colors.ink, flex: 1 },
  close: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  body: { gap: spacing.xs, paddingTop: spacing.xs },
  source: { minHeight: 48, borderRadius: radii.sm, backgroundColor: colors.softFill, padding: spacing.sm, justifyContent: "center" },
  label: { ...typography.label, color: colors.ink },
  notice: { ...typography.small, color: colors.muted, textAlign: "center", paddingVertical: spacing.sm },
});
