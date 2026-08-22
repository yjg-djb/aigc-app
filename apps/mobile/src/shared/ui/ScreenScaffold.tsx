import type { PropsWithChildren } from "react";
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { zhCN } from "../messages/zh-CN";
import { colors, spacing, typography } from "../theme/tokens";

type Props = PropsWithChildren<{
  title: string;
  lead?: string;
}>;

export function ScreenScaffold({ title, lead, children }: Props) {
  const { width } = useWindowDimensions();
  const horizontalPadding = width < 390 ? spacing.md : width < 430 ? 18 : spacing.lg;

  return (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.content, { paddingHorizontal: horizontalPadding }]}>
        <View style={styles.brandRow}>
          <Text style={styles.brand}>{zhCN.brand.name}</Text>
          <Text style={styles.slogan}>{zhCN.brand.slogan}</Text>
        </View>
        <View style={styles.masthead}>
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          {lead ? <Text style={styles.lead}>{lead}</Text> : null}
        </View>
        {children}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollContent: { flexGrow: 1 },
  content: {
    width: "100%",
    maxWidth: 600,
    alignSelf: "center",
    paddingTop: spacing.sm,
    paddingBottom: 112,
  },
  brandRow: {
    minHeight: 30,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
    marginBottom: spacing.lg,
    paddingBottom: spacing.sm,
  },
  brand: { ...typography.label, color: colors.ink, fontSize: 13, letterSpacing: 1.4 },
  slogan: { ...typography.small, color: colors.muted, fontSize: 12 },
  masthead: { marginBottom: spacing.lg },
  title: { ...typography.title, color: colors.ink },
  lead: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs, maxWidth: 520 },
});
