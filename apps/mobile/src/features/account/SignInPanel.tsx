import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { DetailHeader } from "../../shared/ui/DetailHeader";

const copy = zhCN.signIn;

export function SignInPanel({ onBack, pendingDestination }: { onBack: () => void; pendingDestination?: string }) {
  const session = useMobileSession();
  const [detailsVisible, setDetailsVisible] = useState(false);
  const verifying = session.status === "unverified";
  const error = session.accountRead.status === "error" || session.accountRead.status === "offline"
    || (session.accountRead.status === "authentication-required" && (verifying || session.accountRead.code !== "AUTHENTICATION_REQUIRED"));
  const busy = session.busy || session.status === "booting";

  return <View style={styles.screen}>
    <DetailHeader backLabel={copy.returning} title={copy.title} onBack={onBack} />
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.introduction}>
        <Text style={styles.brand}>{zhCN.brand.name}</Text>
        <Text style={styles.body}>{copy.body}</Text>
      </View>
      {pendingDestination ? <View style={styles.pending}><Text style={styles.caption}>{copy.pending}</Text><Text style={styles.pendingName}>{pendingDestination}</Text></View> : null}
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} disabled={busy}
          onPress={() => void (verifying ? session.verify() : session.signIn())}
          style={({ pressed }) => [styles.primary, (busy || pressed) && styles.dimmed]}>
          {busy ? <ActivityIndicator accessible={false} color={colors.inverse} /> : null}
          <Text style={styles.primaryText}>{busy ? (session.operation === "sign-in" ? copy.busy : copy.checking) : verifying ? copy.verify : copy.action}</Text>
        </Pressable>
        <Text style={styles.caption}>{copy.browserHint}</Text>
        {verifying ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => void session.signIn()} style={styles.secondary}><Text style={styles.secondaryText}>{copy.changeAccount}</Text></Pressable> : null}
        <Pressable accessibilityRole="button" onPress={onBack} style={styles.secondary}><Text style={styles.secondaryText}>{copy.returning}</Text></Pressable>
      </View>
      {error ? <View accessibilityLiveRegion="polite" style={styles.error}>
        <Text accessibilityRole="header" style={styles.errorTitle}>{copy.error}</Text>
        <Text style={styles.body}>{copy.retryHint}</Text>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: detailsVisible }} onPress={() => setDetailsVisible(value => !value)} style={styles.secondary}>
          <Text style={styles.secondaryText}>{detailsVisible ? copy.hideDetails : copy.details}</Text>
        </Pressable>
        {detailsVisible ? <Text selectable style={styles.caption}>{session.message}</Text> : null}
      </View> : null}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { flexGrow: 1, width: "100%", maxWidth: 600, alignSelf: "center", padding: spacing.xl, gap: spacing.xl },
  introduction: { paddingTop: spacing.xxl, gap: spacing.md },
  brand: { ...typography.display, color: colors.ink },
  body: { ...typography.body, color: colors.muted },
  caption: { ...typography.small, color: colors.muted },
  pending: { backgroundColor: colors.surface, borderRadius: radii.md, padding: spacing.md, gap: spacing.xs },
  pendingName: { ...typography.heading, color: colors.ink },
  actions: { gap: spacing.sm },
  primary: { minHeight: 52, padding: spacing.md, borderRadius: radii.pill, backgroundColor: colors.ink, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  primaryText: { ...typography.heading, color: colors.inverse },
  dimmed: { opacity: 0.6 },
  secondary: { minHeight: 48, paddingVertical: spacing.sm, justifyContent: "center", alignItems: "center" },
  secondaryText: { ...typography.label, color: colors.ink },
  error: { padding: spacing.md, backgroundColor: colors.surface, borderRadius: radii.md, gap: spacing.xs },
  errorTitle: { ...typography.heading, color: colors.ink },
});
