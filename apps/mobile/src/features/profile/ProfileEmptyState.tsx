import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { OutlineIcon, type OutlineIconName } from "../../shared/ui/OutlineIcon.tsx";

export function ProfileEmptyState({
  icon,
  title,
  body,
  actionLabel,
  onAction,
}: {
  readonly icon: OutlineIconName;
  readonly title: string;
  readonly body?: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
}) {
  return (
    <View style={styles.root}>
      <View style={styles.iconCircle}>
        <OutlineIcon name={icon} size={22} color={colors.muted} />
      </View>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      {body ? <Text style={styles.body}>{body}</Text> : null}
      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={onAction}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <Text style={styles.actionText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: "100%",
    minHeight: 220,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
  },
  iconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.softFill,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.sm,
  },
  title: {
    ...typography.heading,
    color: colors.ink,
    textAlign: "center",
  },
  body: {
    ...typography.small,
    color: colors.muted,
    textAlign: "center",
    marginTop: spacing.xs,
  },
  action: {
    minHeight: touchTargets.minimum,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    paddingHorizontal: 20,
    alignItems: "center",
    justifyContent: "center",
    marginTop: spacing.md,
  },
  actionText: {
    ...typography.small,
    color: colors.inverse,
    fontWeight: "800",
  },
  pressed: { opacity: 0.68 },
});
