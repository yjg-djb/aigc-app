import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, touchTargets, typography } from "../theme/tokens";

type DetailHeaderProps = {
  backLabel: string;
  title: string;
  subtitle?: string;
  onBack: () => void;
  right?: React.ReactNode;
};

export function DetailHeader({ backLabel, title, subtitle, onBack, right }: DetailHeaderProps) {
  return (
    <View style={styles.header}>
      <View style={styles.topRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={backLabel}
          hitSlop={touchTargets.compactHeaderHitSlop}
          onPress={onBack}
          style={({ pressed }) => [styles.backButton, pressed && styles.backButtonPressed]}
        >
          <Text style={styles.backIcon}>‹</Text><Text style={styles.backLabel}>{backLabel}</Text>
        </Pressable>
        {right}
      </View>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexShrink: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, backgroundColor: colors.canvas, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 11 },
  topRow: { minHeight: 32, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  backButton: { minHeight: 30, flexDirection: "row", alignItems: "center" },
  backButtonPressed: { opacity: 0.62 },
  backIcon: { color: colors.muted, fontSize: 25, lineHeight: 28, marginRight: 2 },
  backLabel: { ...typography.small, color: colors.muted, fontWeight: "600" },
  title: { ...typography.title, color: colors.ink, marginTop: 2 },
  subtitle: { ...typography.small, color: colors.muted, marginTop: 1 },
});
