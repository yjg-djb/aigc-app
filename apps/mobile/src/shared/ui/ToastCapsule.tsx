import { StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, typography } from "../theme/tokens.ts";
import { AppIcon } from "./AppIcon.tsx";
import type { ToastTone } from "./toastContext.ts";

/** Approved T1 dark translucent capsule pill shared by the root ToastProvider and in-Modal feedback. */
export function ToastCapsule({ message, tone = "success", testID }: {
  readonly message: string;
  readonly tone?: ToastTone;
  readonly testID?: string;
}) {
  return (
    <View testID={testID} accessibilityLiveRegion={tone === "error" ? "assertive" : "polite"} style={styles.pill}>
      <View
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={[
          styles.badge,
          tone === "success" && styles.badgeSuccess,
          tone === "warn" && styles.badgeWarn,
          tone === "error" && styles.badgeError,
        ]}
      >
        {tone === "success" ? (
          <AppIcon name="check" size={11} color={colors.inverse} />
        ) : tone === "error" ? (
          <AppIcon name="close" size={10} color={colors.inverse} />
        ) : (
          <Text style={styles.warnMark}>!</Text>
        )}
      </View>
      <Text numberOfLines={2} style={styles.text}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    maxWidth: "88%",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radii.pill,
    backgroundColor: "rgba(17, 17, 19, 0.92)",
    shadowColor: "#000000",
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  badge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  badgeSuccess: { backgroundColor: colors.success },
  badgeWarn: { backgroundColor: colors.warning },
  badgeError: { backgroundColor: colors.rose },
  warnMark: { fontSize: 12, lineHeight: 14, fontWeight: "900", color: colors.inverse },
  text: {
    ...typography.small,
    color: colors.inverse,
    fontWeight: "700",
    flexShrink: 1,
  },
});
