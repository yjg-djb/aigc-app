import type { StyleProp, ViewStyle } from "react-native";
import { StyleSheet, Text, View } from "react-native";

import { zhCN } from "../messages/zh-CN";
import { colors, radii, spacing, typography } from "../theme/tokens";

type LocalPreviewNoticeProps = {
  message: string;
  style?: StyleProp<ViewStyle>;
  tone?: "dark" | "light";
};

export function LocalPreviewNotice({ message, style, tone = "light" }: LocalPreviewNoticeProps) {
  const dark = tone === "dark";

  return (
    <View
      accessibilityLabel={`${zhCN.boundaries.localPreviewTitle}。${message}`}
      accessibilityRole="text"
      style={[styles.notice, dark ? styles.noticeDark : styles.noticeLight, style]}
    >
      <Text style={[styles.title, dark && styles.titleDark]}>{zhCN.boundaries.localPreviewTitle}</Text>
      <Text style={[styles.message, dark && styles.messageDark]}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  noticeLight: { backgroundColor: colors.infoSoft, borderColor: colors.strongLine },
  noticeDark: { backgroundColor: colors.darkGlass, borderColor: colors.inverseControl },
  title: { ...typography.label, color: colors.info },
  titleDark: { color: colors.inverse },
  message: { ...typography.utility, color: colors.secondaryInk, marginTop: 1 },
  messageDark: { color: colors.inverseMuted },
});
