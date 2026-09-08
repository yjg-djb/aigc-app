import { useState } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { zhCN } from "../messages/zh-CN";
import { colors, radii, spacing, touchTargets, typography } from "../theme/tokens";
import { AppIcon } from "./AppIcon";

type LocalPreviewNoticeProps = {
  message: string;
  style?: StyleProp<ViewStyle>;
  tone?: "dark" | "light";
};

export function LocalPreviewNotice({ message, style, tone = "light" }: LocalPreviewNoticeProps) {
  const [expanded, setExpanded] = useState(false);
  const dark = tone === "dark";
  const label = expanded ? zhCN.boundaries.hideExperienceInfo : zhCN.boundaries.experienceInfo;

  return (
    <View style={[styles.notice, style]}>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(value => !value)}
        style={({ pressed }) => [styles.toggle, dark && styles.toggleDark, pressed && styles.pressed]}
      >
        <Text style={[styles.toggleLabel, dark && styles.titleDark]}>{label}</Text>
        <AppIcon name={expanded ? "chevron-up" : "chevron-down"} color={dark ? colors.inverse : colors.secondaryInk} size={16} />
      </Pressable>
      {expanded ? <View
        accessibilityLabel={`${zhCN.boundaries.localPreviewTitle}。${message}`}
        accessibilityRole="text"
        style={[styles.details, dark ? styles.detailsDark : styles.detailsLight]}
      >
        <Text style={[styles.title, dark && styles.titleDark]}>{zhCN.boundaries.localPreviewTitle}</Text>
        <Text style={[styles.message, dark && styles.messageDark]}>{message}</Text>
      </View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { maxWidth: "100%" },
  toggle: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    minHeight: touchTargets.minimum,
    minWidth: touchTargets.minimum,
    maxWidth: "100%",
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radii.sm,
  },
  toggleDark: { backgroundColor: colors.darkGlass },
  toggleLabel: { ...typography.label, color: colors.secondaryInk, flexShrink: 1 },
  pressed: { opacity: 0.68 },
  details: {
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  detailsLight: { backgroundColor: colors.surface, borderColor: colors.strongLine },
  detailsDark: { backgroundColor: colors.darkGlass, borderColor: colors.inverseControl },
  title: { ...typography.label, color: colors.secondaryInk },
  titleDark: { color: colors.inverse },
  message: { ...typography.utility, color: colors.secondaryInk, marginTop: 1 },
  messageDark: { color: colors.inverseMuted },
});
