import { Pressable, StyleSheet, Text, View } from "react-native";

import { zhCN } from "../messages/zh-CN";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../theme/tokens";

export type NavigationStatusMessage = {
  readonly title: string;
  readonly body: string;
};

export function NavigationStatusNotice({ message, onDismiss }: {
  message: NavigationStatusMessage;
  onDismiss: () => void;
}) {
  return (
    <View
      accessibilityLabel={`${message.title}。${message.body}`}
      accessibilityLiveRegion="assertive"
      accessibilityRole="alert"
      style={styles.notice}
    >
      <View style={styles.copy}>
        <Text style={styles.title}>{message.title}</Text>
        <Text style={styles.body}>{message.body}</Text>
      </View>
      <Pressable
        accessibilityLabel={zhCN.navigation.dismissNotice}
        accessibilityRole="button"
        hitSlop={touchTargets.compactIconHitSlop}
        onPress={onDismiss}
        style={({ pressed }) => [styles.close, pressed && styles.pressed]}
      >
        <Text style={styles.closeText}>×</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.strongLine,
    backgroundColor: colors.surface,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    paddingVertical: spacing.sm,
    flexDirection: "row",
    alignItems: "flex-start",
    ...shadows.navigation,
  },
  copy: { flex: 1, minWidth: 0, paddingVertical: spacing.xxs },
  title: { ...typography.heading, color: colors.rose },
  body: { ...typography.small, color: colors.secondaryInk, marginTop: 2 },
  close: {
    width: touchTargets.minimum,
    height: touchTargets.minimum,
    borderRadius: touchTargets.minimum / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  closeText: { color: colors.secondaryInk, fontSize: 24, lineHeight: 27 },
  pressed: { opacity: 0.58 },
});
