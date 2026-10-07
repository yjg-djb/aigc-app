import { AppModal as Modal } from "../../shared/ui/AppModal";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { FigmaIcon } from "../../shared/ui/FigmaIcon";

import { useVoiceInput } from "../../platform/media/useVoiceInput.ts";
import { VoiceInputBody } from "../../shared/ui/VoiceInputBody.tsx";
const copy = zhCN.searchInputs;
export function SearchInputOptions({ onVoiceText }: { onVoiceText: (text: string) => void }) {
  const [mode, setMode] = useState<"voice" | "image" | null>(null);
  const [notice, setNotice] = useState("");
  const reduced = useReducedMotion();
  const voice = useVoiceInput(mode === "voice", text => { onVoiceText(text); setMode(null); });
  const close = () => { voice.cancel(); setMode(null); setNotice(""); };
  return <>
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.voice} onPress={() => setMode("voice")} style={styles.action}><FigmaIcon name="mic" size={20} color={colors.inverseMuted} /><Text style={styles.actionText}>{copy.voice}</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.image} onPress={() => setMode("image")} style={styles.action}><FigmaIcon name="image" size={20} color={colors.inverseMuted} /><Text style={styles.actionText}>{copy.image}</Text></Pressable>
    </View>
    <Modal visible={mode !== null} transparent animationType={reduced ? "none" : "fade"} onRequestClose={close}>
      <View style={styles.overlay}>
        <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={close} style={styles.scrim} />
        <View accessibilityViewIsModal style={styles.card}>
          <View style={styles.header}><Text accessibilityRole="header" style={styles.title}>{mode === "voice" ? copy.voice : copy.addImage}</Text><Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={close} style={styles.close}><AppIcon name="close" size={20} color={colors.ink} /></Pressable></View>
          <ScrollView contentContainerStyle={styles.body}>
            {mode === "voice" ? <VoiceInputBody controller={voice} /> : copy.sources.map(source => <Pressable key={source} accessibilityRole="button" onPress={() => setNotice(copy.imageUnavailable)} style={styles.source}><Text style={styles.label}>{source}</Text></Pressable>)}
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
  actionText: { ...typography.small, color: colors.inverseMuted },
  overlay: { flex: 1, justifyContent: "center", alignItems: "center", padding: spacing.md },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  card: { width: "100%", maxWidth: 360, maxHeight: "80%", borderRadius: radii.xl, backgroundColor: colors.surface, padding: spacing.md },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  title: { ...typography.title, color: colors.ink, flex: 1 },
  close: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  body: { gap: spacing.xs, paddingTop: spacing.xs },
  mic: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", alignSelf: "center" },
  source: { minHeight: 48, borderRadius: radii.sm, backgroundColor: colors.softFill, padding: spacing.sm, justifyContent: "center" },
  label: { ...typography.label, color: colors.ink },
  notice: { ...typography.small, color: colors.muted, textAlign: "center", paddingVertical: spacing.sm },
});
