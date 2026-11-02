import { AccountRightsActions } from "./AccountRightsActions.tsx";
import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import type { MobileAccountReadState } from "../../platform/auth/accountReadState.ts";
import { useMobileSession, type MobileSessionStatus } from "../../platform/auth/MobileSessionProvider.tsx";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, shadows, spacing, typography } from "../../shared/theme/tokens";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { AccountWriteSections } from "./AccountWriteSections.tsx";
import { AccountRightsSection } from "./AccountRightsSection.tsx";
import { SignInPanel } from "./SignInPanel.tsx";
import { readPublicImageSamples } from "../../shared/ui/publicImageDiagnostics.ts";
import { mediaMessages } from "../../shared/messages/media.ts";
import { isInternalTestBuild } from "../../shared/config/mobileRuntime.ts";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";

export function AccountCenterScreen({ onBack, pendingDestination }: { onBack: () => void; pendingDestination?: string }) {
  const session = useMobileSession();
  const [connectionDetails, setConnectionDetails] = useState(false);
  const [rightsVisible, setRightsVisible] = useState(false);
  const diagnostics = isInternalTestBuild();
  // Signing out is the last action on the page and asks once before it happens.
  const confirmSignOut = () => Alert.alert(zhCN.signIn.signOutTitle, zhCN.signIn.signOutBody, [
    { text: zhCN.signIn.signOutCancel, style: "cancel" },
    { text: zhCN.signIn.signOutConfirm, style: "destructive", onPress: () => void session.signOut() },
  ]);

  if (session.status !== "authenticated" || !session.account) return <SignInPanel onBack={onBack} pendingDestination={pendingDestination} />;

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="我的" title="账号与隐私" onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>



        {session.account ? (
          <>
            <AccountWriteSections
              account={session.account}
              disabled={session.busy || session.accountRead.status !== "ready" || session.status !== "authenticated"}
              sessionBinding={session.sessionBinding}
              updatePreferences={session.updatePreferences}
              updateProfile={session.updateProfile}
            />

        <Section title={zhCN.accountOverview.securityTitle} subtitle="">
          {pendingDestination ? (
            <View accessibilityLiveRegion="polite" style={styles.pendingDestination}>
              <Text style={styles.pendingDestinationLabel}>{zhCN.accountSession.pendingDestination}</Text>
              <Text accessibilityRole="header" style={styles.pendingDestinationValue}>{pendingDestination}</Text>
            </View>
          ) : null}
          <View accessibilityLiveRegion="polite" style={styles.sessionPanel}>
            <SessionStatusRow label={zhCN.signIn.accountName} value={session.account.profile.displayName || zhCN.profileAccount.unnamed} positive={session.status === "authenticated"} />
          </View>
          <AccountReadStatePanel
            busy={session.busy}
            onRetry={() => void session.verify()}
            onSignIn={() => void session.signIn()}
            sessionStatus={session.status}
            state={session.accountRead}
          />
          {diagnostics ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: connectionDetails }} onPress={() => setConnectionDetails(value => !value)} style={styles.detailsToggle}>
            <Text style={styles.detailsToggleText}>{connectionDetails ? zhCN.signIn.hideDetails : zhCN.signIn.connectionDetails}</Text>
          </Pressable> : null}
          {diagnostics && connectionDetails ? <>
            <View style={styles.sessionPanel}>
              <SessionStatusRow label="会话状态" value={sessionStatusLabel(session.status)} positive={session.status === "authenticated"} />
              <SessionStatusRow label="Request ID" value={session.requestId ?? "尚无"} positive={Boolean(session.requestId)} />
              <SessionStatusRow label="过期时间" value={session.expiresAt ?? "尚无"} positive={Boolean(session.expiresAt)} />
            </View>
            <View style={styles.sessionActions}>
            <SessionButton label="浏览器登录并验号" disabled={session.busy || session.status === "authenticated"} onPress={() => void session.signIn()} />
            <SessionButton label="重新验证账号" disabled={session.busy || (session.status !== "authenticated" && session.status !== "unverified")} onPress={() => void session.verify()} />
            <SessionButton label="刷新并验号" disabled={session.busy || (session.status !== "authenticated" && session.status !== "unverified")} onPress={() => void session.refresh()} />
            </View>
            <Text style={styles.sessionMessage}>{session.message}</Text>
            <Text style={styles.sessionMessage}>{mediaMessages.diagnostics}</Text>
            <Text selectable style={styles.sessionMessage}>{JSON.stringify(readPublicImageSamples())}</Text>
          </> : null}
        </Section>

            <Pressable accessibilityRole="button" accessibilityState={{ expanded: rightsVisible }} onPress={() => setRightsVisible(value => !value)} style={styles.rightsEntry}><Text style={styles.sectionTitle}>账号数据与注销 {rightsVisible ? "⌃" : "›"}</Text></Pressable>
            {rightsVisible ? <AccountRightsSection
              account={session.account}
              current={session.status === "authenticated" && session.accountRead.status === "ready"}
              busy={session.busy}
              canRefresh={session.status === "authenticated" || session.status === "unverified"}
              onRefresh={() => void session.verify()}
              actions={<AccountRightsActions
                account={session.account} sessionBinding={session.sessionBinding}
                disabled={session.busy || session.accountRead.status !== "ready"}
                requestExport={session.requestAccountExport} requestDeletion={session.requestAccountDeletion} cancelDeletion={session.cancelAccountDeletion} previewExport={session.previewAccountExport}
              />}
            /> : null}
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: session.busy }} disabled={session.busy} onPress={confirmSignOut}
              style={({ pressed }) => [styles.signOut, session.busy && styles.buttonDisabled, pressed && !session.busy && styles.sessionButtonPressed]}>
              <Text style={styles.signOutText}>{zhCN.signIn.signOut}</Text>
            </Pressable>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Section({ title, subtitle, children }: { title: string; subtitle: string; children?: React.ReactNode }) {
  return <View style={styles.section}><Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>{subtitle ? <Text style={styles.sectionSubtitle}>{subtitle}</Text> : null}{children ? <View style={styles.sectionBody}>{children}</View> : null}</View>;
}

function sessionStatusLabel(status: MobileSessionStatus): string {
  if (status === "booting") return "启动检查中";
  if (status === "signed-out") return "未登录";
  if (status === "unverified") return "登录待验证";
  if (status === "authenticated") return "已登录";
  return "安全能力不可用";
}

function AccountReadStatePanel({ state, sessionStatus, busy, onSignIn, onRetry }: {
  state: MobileAccountReadState;
  sessionStatus: MobileSessionStatus;
  busy: boolean;
  onSignIn: () => void;
  onRetry: () => void;
}) {
  if (state.status === "ready") return null;
  if (state.status === "loading") {
    return (
      <View accessibilityLiveRegion="polite" style={[styles.readState, styles.readStateLoading]}>
        <ActivityIndicator accessibilityLabel={zhCN.accountSession.loadingTitle} color={colors.info} />
        <View style={styles.readStateCopy}>
          <Text accessibilityRole="header" style={styles.readStateTitle}>{zhCN.accountSession.loadingTitle}</Text>
          <Text style={styles.readStateBody}>{zhCN.accountSession.loadingBody}</Text>
        </View>
      </View>
    );
  }

  const authenticationRequired = state.status === "authentication-required" || sessionStatus === "signed-out";
  const title = state.status === "authentication-required"
    ? zhCN.accountSession.authenticationTitle
    : state.status === "offline"
      ? zhCN.accountSession.offlineTitle
      : zhCN.accountSession.errorTitle;
  const context = state.status === "authentication-required"
    ? zhCN.accountSession.authenticationBody
    : state.status === "offline"
      ? zhCN.accountSession.offlineBody
      : zhCN.accountSession.errorBody;

  return (
    <View style={[styles.readState, state.status === "offline" ? styles.readStateOffline : styles.readStateError]}>
      <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.readStateCopy}>
        <Text accessibilityRole="header" style={styles.readStateTitle}>{title}</Text>
        <Text style={styles.readStateBody}>{context} {state.message}</Text>
        <ProblemReference code={state.code} traceId={state.traceId} style={styles.readStateMeta} />
      </View>
      <Pressable
        accessibilityHint={authenticationRequired ? "使用系统浏览器完成安全登录" : "重新验证账号信息"}
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={authenticationRequired ? onSignIn : onRetry}
        style={({ pressed }) => [styles.readStateAction, busy && styles.buttonDisabled, pressed && !busy && styles.readStateActionPressed]}
      >
        <Text style={styles.readStateActionText}>{authenticationRequired ? zhCN.accountSession.signInAction : zhCN.accountSession.retryAction}</Text>
      </Pressable>
    </View>
  );
}

function SessionStatusRow({ label, value, positive }: { label: string; value: string; positive: boolean }) {
  return <View accessible accessibilityLabel={`${label}：${value}`} style={styles.sessionRow}><Text accessible={false} style={styles.sessionLabel}>{label}</Text><Text accessible={false} selectable style={[styles.sessionValue, positive && styles.sessionValuePositive]}>{value}</Text></View>;
}

function SessionButton({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.sessionButton, disabled && styles.sessionButtonDisabled, pressed && !disabled && styles.sessionButtonPressed]}><Text style={[styles.sessionButtonText, disabled && styles.sessionButtonTextDisabled]}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  rightsEntry: { minHeight: 56, padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, justifyContent: "center" },
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: 13 },
  scopeBanner: { borderRadius: radii.lg, backgroundColor: colors.ink, padding: 16 },
  scopeEyebrow: { ...typography.utility, color: colors.inverseQuiet },
  scopeTitle: { ...typography.heading, color: colors.inverse, marginTop: 4 },
  scopeBody: { ...typography.small, color: colors.inverseMuted, marginTop: 5 },
  pendingDestination: { borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.infoSoft, padding: spacing.sm },
  pendingDestinationLabel: { ...typography.utility, color: colors.muted },
  pendingDestinationValue: { ...typography.heading, color: colors.ink, marginTop: spacing.xxs },
  sessionPanel: { borderRadius: radii.md, backgroundColor: colors.softFill, padding: 12, gap: 8 },
  sessionRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
  sessionLabel: { ...typography.utility, color: colors.muted, flex: 1 },
  sessionValue: { ...typography.utility, color: colors.rose, flex: 1.7, fontWeight: "800", textAlign: "right" },
  sessionValuePositive: { color: colors.teal },
  sessionActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  sessionButton: { width: "48.5%", minHeight: 48, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, paddingVertical: 9 },
  sessionButtonDisabled: { backgroundColor: colors.subduedFill },
  sessionButtonPressed: { opacity: 0.76 },
  sessionButtonText: { ...typography.utility, color: colors.inverse, fontWeight: "900", textAlign: "center" },
  sessionButtonTextDisabled: { color: colors.quiet },
  sessionMessage: { ...typography.utility, color: colors.muted },
  readState: { minHeight: 96, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, padding: spacing.sm, gap: spacing.sm },
  readStateLoading: { flexDirection: "row", alignItems: "center", borderColor: colors.strongLine, backgroundColor: colors.infoSoft },
  readStateOffline: { borderColor: colors.strongLine, backgroundColor: colors.infoSoft },
  readStateError: { borderColor: colors.rose, backgroundColor: colors.roseSoft },
  readStateCopy: { flex: 1, minWidth: 0 },
  readStateTitle: { ...typography.heading, color: colors.ink },
  readStateBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  readStateMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xs },
  readStateAction: { minHeight: 48, borderRadius: radii.md, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  readStateActionPressed: { opacity: 0.7 },
  readStateActionText: { ...typography.label, color: colors.inverse },
  section: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: 15, ...shadows.card },
  sectionTitle: { ...typography.heading, color: colors.ink },
  sectionSubtitle: { ...typography.small, color: colors.muted, marginTop: 3 },
  sectionBody: { marginTop: 13, gap: 10 },
  buttonDisabled: { opacity: 0.35 },
  detailsToggle: { minHeight: 44, justifyContent: "center" },
  detailsToggleText: { ...typography.small, color: colors.muted },
  signOut: { minHeight: 52, marginTop: spacing.md, borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  signOutText: { ...typography.label, color: colors.rose },
});
