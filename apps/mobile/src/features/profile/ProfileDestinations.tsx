import { AppModal as Modal } from "../../shared/ui/AppModal";
import { consumerPages } from "../../shared/messages/consumerPages";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { FigmaIcon, type FigmaIconName } from "../../shared/ui/FigmaIcon";
import { ProfileNotifications } from "./ProfileNotifications";
import type { useNotificationCenter } from "./useNotificationCenter";

export type ProfileDestination = "features" | "wallet" | "messages";
type Feature = "orders" | "history" | "wallet" | "messages" | "saved" | "account";
const copy = consumerPages.profileDestinations;
const features: readonly { key: Feature; title: string; icon: FigmaIconName }[] = [
  { key: "orders", title: copy.orders, icon: "orders" },
  { key: "history", title: copy.history, icon: "history" },
  { key: "wallet", title: copy.wallet, icon: "wallet" },
  { key: "messages", title: copy.messages, icon: "message" },
  { key: "saved", title: copy.saved, icon: "star" },
  { key: "account", title: copy.account, icon: "settings" },
];

export function ProfileDestinations({ destination, onBack, onFeature, notifications }: {
  destination: ProfileDestination | null;
  onBack: () => void;
  onFeature: (feature: Feature) => void;
  notifications: ReturnType<typeof useNotificationCenter>;
}) {
  const reducedMotion = useReducedMotion();
  const { fontScale, width } = useWindowDimensions();
  return <Modal visible={destination !== null} animationType={reducedMotion ? "none" : "slide"} onRequestClose={onBack}>
    <View style={styles.root}>
      <DetailHeader backLabel={copy.back} title={destination === "wallet" ? copy.wallet : destination === "messages" ? copy.messages : copy.functions} onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content}>
        {destination === "features" ? <>
          <Text accessibilityRole="header" style={styles.heading}>{copy.frequent}</Text>
          <View style={styles.grid}>{features.map(feature => <Pressable key={feature.key} accessibilityRole="button" onPress={() => onFeature(feature.key)} style={({ pressed }) => [styles.feature, (fontScale >= 1.6 || width < 360) && styles.featureWide, pressed && styles.pressed]}>
            <FigmaIcon name={feature.icon} size={24} color={colors.ink} /><Text style={styles.featureTitle}>{feature.title}</Text>
          </Pressable>)}</View>
        </> : destination === "wallet" ? <WalletOverview /> : destination === "messages" ? <ProfileNotifications controller={notifications} /> : null}
      </ScrollView>
    </View>
  </Modal>;
}

function WalletOverview() {
  // The wallet service is not provisioned. Missing balances must not appear as zero.
  return <>
    <View style={styles.balanceCard}>
      <Text style={styles.balanceLabel}>{copy.balance}</Text><Text style={styles.balance}>—</Text>
      <View style={styles.balanceFooter}><Text style={styles.balanceLabel}>{copy.walletUnavailable}</Text><Text style={styles.quota}>{copy.quotaUnavailable}</Text></View>
    </View>
    <Text accessibilityRole="header" style={styles.heading}>{copy.transactions}</Text>
    <View style={styles.empty}><FigmaIcon name="wallet-empty" size={40} color={colors.muted} /><Text style={styles.featureTitle}>{copy.emptyTransactions}</Text></View>
  </>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xxl },
  heading: { ...typography.heading, color: colors.ink, marginTop: spacing.sm },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  feature: { flexGrow: 1, flexBasis: "45%", minHeight: 82, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  featureWide: { flexBasis: "100%" },
  featureTitle: { ...typography.label, color: colors.ink, flexShrink: 1 },
  balanceCard: { minHeight: 176, backgroundColor: colors.ink, borderRadius: radii.xxl, padding: spacing.lg, gap: spacing.sm },
  balanceLabel: { ...typography.small, color: colors.inverseMuted },
  balance: { fontSize: 32, lineHeight: 49, fontWeight: "700", color: colors.inverse },
  balanceFooter: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  quota: { ...typography.small, color: colors.ink, backgroundColor: colors.glass, padding: spacing.sm, borderRadius: radii.pill },
  empty: { minHeight: 178, borderRadius: radii.xl, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center", gap: spacing.md, padding: spacing.lg },
  pressed: { opacity: 0.65 },
});
