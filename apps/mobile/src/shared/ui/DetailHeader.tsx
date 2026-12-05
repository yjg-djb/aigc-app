import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, touchTargets, typography } from "../theme/tokens";
import { AppIcon } from "./AppIcon";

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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={backLabel}
          hitSlop={touchTargets.compactHeaderHitSlop}
          onPress={onBack}
          style={({ pressed }) => [styles.backButton, pressed && styles.backButtonPressed]}
        >
          <AppIcon color={colors.ink} name="back" size={24} />
        </Pressable>
      <View style={styles.copy}>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexShrink: 0, minHeight: 56, flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: 6, paddingVertical: 4 },
  copy: { flex: 1, minWidth: 0, paddingVertical: 4, paddingRight: 6 },
  topRow: { minHeight: 32, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  backButton: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  backButtonPressed: { opacity: 0.62 },
  backLabel: { ...typography.small, color: colors.muted, fontWeight: "600", marginLeft: 3 },
  title: { ...typography.heading, fontSize: 18, lineHeight: 26, color: colors.ink },
  subtitle: { ...typography.small, color: colors.muted, marginTop: 1 },
});
