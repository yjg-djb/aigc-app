import { AppModal as Modal } from "./AppModal";
import { SheetSurface } from "./AppModal";
import { useShareAction } from "../../platform/sharing/useShareAction.ts";
import type { ShareTarget } from "../../platform/sharing/sharingContract.ts";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { zhCN } from "../messages/zh-CN";
import { useReducedMotion } from "../accessibility/useReducedMotion";
import { colors, radii, spacing, touchTargets, typography } from "../theme/tokens";
import { FigmaIcon } from "./FigmaIcon";
import { AppIcon } from "./AppIcon";
import { resolveMobileLayoutPolicy } from "../layout/mobileLayoutPolicy";

const copy = zhCN.entries.shareSheet;
const options = [
  { label: copy.options[0], icon: "wechat" }, { label: copy.options[1], icon: "moments" },
  { label: copy.options[2], icon: "copy-link" }, { label: copy.options[3], icon: "save-poster" },
] as const;

type ShareSheetProps = {
  title: string;
  target?: ShareTarget;
  visible: boolean;
  onClose: () => void;
};

export function ShareSheet({ title, target, visible, onClose }: ShareSheetProps) {
  const reducedMotion = useReducedMotion();
  const layout = resolveMobileLayoutPolicy(useWindowDimensions());
  const { notice, busy, run } = useShareAction(visible, target);

  return (
    <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.root}>
        <Pressable accessibilityLabel={copy.close} accessibilityRole="button" onPress={onClose} style={styles.scrim} />
        <SheetSurface accessibilityViewIsModal style={[styles.sheet, { maxHeight: layout.sheetMaxHeight }]}>
          <View style={styles.content}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{copy.title}</Text>
              <Text numberOfLines={1} style={styles.subtitle}>{title}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}><AppIcon name="close" size={20} color={colors.ink} /></Pressable>
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.options}>
            {options.map(({ label: option, icon }) => (
              <Pressable key={option} accessibilityState={{ disabled: busy, busy }} disabled={busy} accessibilityRole="button" onPress={() => void run(icon)} style={({ pressed }) => [styles.option, layout.isLargeText && styles.optionLarge, pressed && styles.pressed]}>
                <FigmaIcon name={icon} size={36} />
                <Text style={styles.optionText}>{option}</Text>
              </Pressable>
            ))}
          </ScrollView>
          {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.cancel}><Text style={styles.optionText}>{copy.cancel}</Text></Pressable>
          </View>
        </SheetSurface>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: { width: "100%", maxWidth: 600, alignSelf: "center", backgroundColor: colors.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl },
  content: { flexShrink: 1, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.md },
  scroll: { flexShrink: 1 },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill, alignSelf: "center" },
  header: { minHeight: 64, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  headerCopy: { flex: 1, minWidth: 0 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  closeButton: { width: touchTargets.minimum, height: touchTargets.minimum, marginRight: -12, alignItems: "center", justifyContent: "center" },
  options: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  option: { flexGrow: 1, flexBasis: 68, minHeight: 84, alignItems: "center", justifyContent: "center", padding: spacing.xxs },
  optionLarge: { flexBasis: "40%" },
  cancel: { minHeight: 48, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  optionText: { ...typography.small, color: colors.ink, textAlign: "center", marginVertical: spacing.xs },
  notice: { ...typography.small, color: colors.muted, textAlign: "center", marginVertical: spacing.sm },
  pressed: { opacity: 0.62 },
});
