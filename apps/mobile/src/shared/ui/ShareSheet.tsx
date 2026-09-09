import { useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";

import { zhCN } from "../messages/zh-CN";
import { useReducedMotion } from "../accessibility/useReducedMotion";
import { colors, radii, spacing, touchTargets, typography } from "../theme/tokens";
import { FigmaIcon } from "./FigmaIcon";

const copy = zhCN.entries.shareSheet;
const options = [
  { label: copy.options[0], icon: "wechat" }, { label: copy.options[1], icon: "moments" },
  { label: copy.options[2], icon: "copy-link" }, { label: copy.options[3], icon: "save-poster" },
] as const;

type ShareSheetProps = {
  title: string;
  visible: boolean;
  onClose: () => void;
};

export function ShareSheet({ title, visible, onClose }: ShareSheetProps) {
  const reducedMotion = useReducedMotion();
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!visible) setNotice("");
  }, [visible]);

  return (
    <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.root}>
        <Pressable accessibilityLabel={copy.close} accessibilityRole="button" onPress={onClose} style={styles.scrim} />
        <View accessibilityViewIsModal style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{copy.title}</Text>
              <Text numberOfLines={1} style={styles.subtitle}>{title}</Text>
            </View>
            <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}><Text style={styles.closeText}>{copy.close}</Text></Pressable>
          </View>
          <View style={styles.options}>
            {options.map(({ label: option, icon }) => (
              <Pressable key={option} accessibilityHint={copy.unavailable} accessibilityRole="button" onPress={() => setNotice(copy.unavailable)} style={({ pressed }) => [styles.option, pressed && styles.pressed]}>
                <FigmaIcon name={icon} size={36} />
                <Text style={styles.optionText}>{option}</Text>
              </Pressable>
            ))}
          </View>
          <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.cancel}><Text style={styles.optionText}>{copy.cancel}</Text></Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: 34 },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill, alignSelf: "center" },
  header: { minHeight: 72, flexDirection: "row", alignItems: "center", gap: spacing.md },
  headerCopy: { flex: 1, minWidth: 0 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  closeButton: { minWidth: 52, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  closeText: { ...typography.body, color: colors.ink, fontWeight: "700" },
  options: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  option: { flex: 1, minWidth: 68, minHeight: 92, borderRadius: radii.md, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xxs },
  cancel: { minHeight: 48, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  optionMark: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  optionMarkText: { ...typography.label, color: colors.inverse },
  optionText: { ...typography.small, color: colors.ink, marginTop: spacing.xs },
  notice: { ...typography.small, color: colors.muted, textAlign: "center", minHeight: 36, marginTop: spacing.md },
  pressed: { opacity: 0.62 },
});
