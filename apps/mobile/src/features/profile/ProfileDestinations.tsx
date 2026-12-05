import { useMemo, useState } from "react";
import { consumerPages } from "../../shared/messages/consumerPages";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createDesignerWorkspaceClient } from "../../shared/ai/designerWorkspaceClient.ts";
import { OutlineIcon, type OutlineIconName } from "../../shared/ui/OutlineIcon";
import { AddressCenterScreen } from "../commerce/AddressCenterScreen.tsx";
import { AfterSalesScreen } from "../afterSales/AfterSalesScreen.tsx";
import { useCreationCredits } from "../create/useCreationCredits.ts";

import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { FigmaIcon, type FigmaIconName } from "../../shared/ui/FigmaIcon";
import { ProfileNotifications } from "./ProfileNotifications";
import { useNotificationCenter } from "./useNotificationCenter";

export type ProfileDestination = "features" | "wallet" | "messages";
type Feature = "orders" | "history" | "wallet" | "messages" | "saved" | "account";
/** Opened inside this page: the navigation shell has no route for them from here. */
type InnerFeature = "addresses" | "after_sales";
const copy = consumerPages.profileDestinations;
// Wallet entry is hidden from 1.0.0 surfaces; WalletOverview and the "wallet" destination stay retained for future release.
const features: readonly ({ key: Feature | InnerFeature; title: string } & ({ icon: FigmaIconName } | { outline: OutlineIconName }))[] = [
  { key: "orders", title: copy.orders, icon: "orders" },
  { key: "after_sales", title: copy.afterSales, outline: "refund" },
  { key: "addresses", title: copy.addresses, outline: "truck" },
  { key: "history", title: copy.history, icon: "history" },
  { key: "messages", title: copy.messages, icon: "message" },
  { key: "saved", title: copy.saved, icon: "star" },
  { key: "account", title: copy.account, icon: "settings" },
];

export function ProfileDestinations({ destination, onBack, onFeature, notifications }: {
  destination: ProfileDestination | null;
  onBack: () => void;
  onFeature: (feature: Feature) => void;
  notifications?: ReturnType<typeof useNotificationCenter>;
}) {
  const { fontScale, width } = useWindowDimensions();
  const [inner, setInner] = useState<InnerFeature | null>(null);
  if (destination === null) return null;
  if (inner === "addresses") return <AddressCenterScreen onBack={() => setInner(null)} />;
  if (inner === "after_sales") return <AfterSalesScreen orderId="" onBack={() => setInner(null)} />;
  const open = (key: Feature | InnerFeature) => key === "addresses" || key === "after_sales" ? setInner(key) : onFeature(key);
  return <View style={styles.root}>
      <DetailHeader backLabel={copy.back} title={destination === "wallet" ? copy.wallet : destination === "messages" ? copy.messages : copy.functions} onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content}>
        {destination === "features" ? <>
          <Text accessibilityRole="header" style={styles.heading}>{copy.frequent}</Text>
          <View style={styles.grid}>{features.map(feature => <Pressable key={feature.key} accessibilityRole="button" onPress={() => open(feature.key)} style={({ pressed }) => [styles.feature, (fontScale >= 1.6 || width < 360) && styles.featureWide, pressed && styles.pressed]}>
            {"icon" in feature ? <FigmaIcon name={feature.icon} size={24} color={colors.ink} /> : <OutlineIcon name={feature.outline} size={24} />}<Text style={styles.featureTitle}>{feature.title}</Text>
          </Pressable>)}</View>
        </> : destination === "wallet" ? <WalletOverview /> : notifications ? <ProfileNotifications controller={notifications} /> : <ProfileMessageDestination />}
      </ScrollView>
    </View>;
}

function ProfileMessageDestination() {
  const notifications = useNotificationCenter();
  return <ProfileNotifications controller={notifications} />;
}

/** The signed-in account's remaining creation credits, read from the same authority as the creation screen. */
function useWalletCredits(): number | null {
  const session = useMobileSession(), gate = useScreenRequestGate();
  const binding = session.status === "authenticated" ? session.sessionBinding ?? undefined : undefined;
  const client = useMemo(() => createDesignerWorkspaceClient({ requestWithMetadata: (path, options) => gate.client.requestWithMetadata(path,
    { ...options, ...(options?.auth === "required" ? { expectedSessionBinding: binding } : {}) }) }), [gate.client, binding]);
  return useCreationCredits(client, Boolean(binding) && gate.active, binding ?? "signed-out");
}

function WalletOverview() {
  // The wallet service is not provisioned. Missing balances must not appear as zero.
  const credits = useWalletCredits();
  return <>
    <View style={styles.balanceCard}>
      <Text style={styles.balanceLabel}>{copy.balance}</Text><Text style={styles.balance}>—</Text>
      <View style={styles.balanceFooter}><Text style={styles.balanceLabel}>{copy.walletUnavailable}</Text><Text style={styles.quota}>{credits === null ? copy.quotaUnavailable : copy.quota.replace("{count}", String(credits))}</Text></View>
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
