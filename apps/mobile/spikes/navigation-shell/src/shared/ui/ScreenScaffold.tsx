import type { PropsWithChildren, ReactNode } from "react";
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { spikeCopy } from "../messages/copy";
import { evaluateLayout } from "../theme/layoutPolicy";
import { colors, spacing, typography } from "../theme/tokens";

type Props = PropsWithChildren<{
  title: string;
  lead: string;
  action?: ReactNode;
  scrollable?: boolean;
}>;

export function ScreenScaffold({ title, lead, action, children, scrollable = true }: Props) {
  const window = useWindowDimensions();
  const layout = evaluateLayout({
    width: window.width,
    height: window.height,
    fontScale: window.fontScale,
    keyboardHeight: 0,
    insets: { top: 0, bottom: 0 },
  });
  const body = (
    <View style={[styles.content, { paddingHorizontal: layout.horizontalPadding }]}>
      <View style={styles.masthead}>
        <View style={styles.titleBlock}>
          <Text style={styles.eyebrow}>{spikeCopy.eyebrow}</Text>
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          <Text style={styles.lead}>{lead}</Text>
        </View>
        {action}
      </View>
      {children}
      <View style={styles.disclosure}>
        <Text style={styles.disclosureText}>{spikeCopy.disclosure}</Text>
      </View>
    </View>
  );

  return (
    <SafeAreaView edges={["top"]} style={styles.safeArea}>
      {scrollable ? (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {body}
        </ScrollView>
      ) : body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.canvas },
  scrollContent: { flexGrow: 1 },
  content: { flex: 1, width: "100%", maxWidth: 600, alignSelf: "center", paddingTop: spacing.md, paddingBottom: spacing.xxl },
  masthead: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md, marginBottom: spacing.lg },
  titleBlock: { flex: 1 },
  eyebrow: { ...typography.label, color: colors.muted, marginBottom: spacing.sm },
  title: { ...typography.display, color: colors.ink },
  lead: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.sm, maxWidth: 560 },
  disclosure: { marginTop: spacing.xl, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: spacing.md },
  disclosureText: { ...typography.utility, color: colors.muted },
});
