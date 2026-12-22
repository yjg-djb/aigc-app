import { AccountDeletionPanel, AccountExportPanel, localDateTime } from "./AccountRightsActions.tsx";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import type { MobileAccountReadState } from "../../platform/auth/accountReadState.ts";
import { useMobileSession, type MobileSessionStatus } from "../../platform/auth/MobileSessionProvider.tsx";
import { useBackOverride } from "../../platform/navigation/BackOverrideContext.tsx";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
import { zhCN } from "../../shared/messages/zh-CN";
import { accountRightsActions as rightsCopy } from "../../shared/messages/accountRightsActions.ts";
import { colors, radii, shadows, spacing, typography } from "../../shared/theme/tokens";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { AccountPrivacySection, AccountProfileSection } from "./AccountWriteSections.tsx";
import { SignInPanel } from "./SignInPanel.tsx";
import { readPublicImageSamples } from "../../shared/ui/publicImageDiagnostics.ts";
import { mediaMessages } from "../../shared/messages/media.ts";
import { isInternalTestBuild } from "../../shared/config/mobileRuntime.ts";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";
import { useDelayedFlag } from "../../shared/ui/useDelayedFlag.ts";
import type { ConsumerTrustSnapshot } from "../../shared/account/trustRepository.ts";

import { AccountPasswordPanel } from "./AccountPasswordPanel.tsx";
import { accountPasswordMessages as passwordCopy } from "../../shared/messages/accountPassword.ts";
import { RealNameVerificationPanel } from "./RealNameVerificationPanel.tsx";
import { CreatorCertificationPanel } from "./CreatorCertificationPanel.tsx";

const PAGE_TITLE = "账号与安全";
type AccountView = "main" | "privacy" | "export" | "deletion" | "password" | "real-name" | "creator";

function isCertificationView(view: AccountView): boolean {
  return view === "real-name" || view === "creator";
}

export function AccountCenterScreen({ onBack, pendingDestination, initialView = "main", backLabel = "我的" }: { onBack: () => void; pendingDestination?: string; initialView?: AccountView; backLabel?: string }) {
  const session = useMobileSession();
  const requestLogin = useLoginRedirect();
  const [connectionDetails, setConnectionDetails] = useState(false);
  const [view, setView] = useState<AccountView>(initialView);
  const [readyBinding, setReadyBinding] = useState<string | null>(() =>
    session.accountRead.status === "ready" && session.sessionBinding ? session.sessionBinding : null,
  );
  const [trustState, setTrustState] = useState<{ readonly binding: string; readonly snapshot: ConsumerTrustSnapshot } | null>(null);
  const diagnostics = isInternalTestBuild();

  if (session.accountRead.status === "ready" && session.sessionBinding && readyBinding !== session.sessionBinding) {
    setReadyBinding(session.sessionBinding);
  } else if (session.accountRead.status !== "ready" && session.accountRead.status !== "loading" && readyBinding !== null) {
    setReadyBinding(null);
  }
  const hasReadyRead = Boolean(session.sessionBinding && readyBinding === session.sessionBinding);
  const retainedTrust = session.sessionBinding && trustState?.binding === session.sessionBinding ? trustState.snapshot : null;
  const handleTrustUpdated = useCallback((snapshot: ConsumerTrustSnapshot) => {
    if (!session.sessionBinding) return;
    setTrustState({ binding: session.sessionBinding, snapshot });
  }, [session.sessionBinding]);

  useEffect(() => {
    setView(initialView);
  }, [initialView]);

  const leavesScreenOnBack = initialView !== "main" && (
    view === initialView || (isCertificationView(initialView) && isCertificationView(view))
  );

  useEffect(() => {
    if (view === "main") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (leavesScreenOnBack) {
        onBack();
      } else {
        setView("main");
      }
      return true;
    });
    return () => sub.remove();
  }, [leavesScreenOnBack, onBack, view]);

  const handleSubViewBackOverride = useCallback(() => {
    setView("main");
    return true;
  }, []);

  useBackOverride(
    session.status === "authenticated" && Boolean(session.account) && view !== "main" && !leavesScreenOnBack
      ? handleSubViewBackOverride
      : null,
  );

  if (session.status !== "authenticated" || !session.account) return <SignInPanel onBack={onBack} pendingDestination={pendingDestination} />;

  const readState = <AccountReadStatePanel
    busy={session.busy}
    hasLoadedData={hasReadyRead}
    onRetry={() => void session.verify()}
    onSignIn={() => void (requestLogin ?? session.signIn)()}
    sessionStatus={session.status}
    state={session.accountRead}
  />;
  if (view !== "main") {
    const rights = {
      account: session.account, sessionBinding: session.sessionBinding,
      disabled: session.busy || session.accountRead.status !== "ready",
      requestExport: session.requestAccountExport, requestDeletion: session.requestAccountDeletion,
      cancelDeletion: session.cancelAccountDeletion, previewExport: session.previewAccountExport,
    };
    const certification = isCertificationView(view);
    const viewTitle = view === "privacy"
      ? "隐私设置"
      : view === "password"
        ? passwordCopy.title
        : view === "export"
          ? rightsCopy.exportTitle
          : certification
            ? "实名与认证"
            : rightsCopy.deletionTitle;
    const handleSubBack = () => {
      if (leavesScreenOnBack) onBack();
      else setView("main");
    };
    return (
      <View style={styles.screen}>
        <DetailHeader backLabel={leavesScreenOnBack ? backLabel : PAGE_TITLE} title={viewTitle} onBack={handleSubBack} />
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {/* The records shown here are re-read from the server each time the page opens. */}
          <RefreshOnOpen canRefresh={session.status === "authenticated"} onRefresh={() => void session.verify()} />
          {readState}
          {certification ? (
            <View accessibilityRole="tablist" style={styles.segmentControl}>
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: view === "real-name" }}
                onPress={() => setView("real-name")}
                style={[styles.segmentTab, view === "real-name" && styles.segmentTabActive]}
              >
                <Text style={[styles.segmentText, view === "real-name" && styles.segmentTextActive]}>实名认证</Text>
              </Pressable>
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: view === "creator" }}
                onPress={() => setView("creator")}
                style={[styles.segmentTab, view === "creator" && styles.segmentTabActive]}
              >
                <Text style={[styles.segmentText, view === "creator" && styles.segmentTextActive]}>个人创作者</Text>
              </Pressable>
            </View>
          ) : null}
          {view === "privacy" ? (
            <AccountPrivacySection
              account={session.account}
              disabled={rights.disabled || session.status !== "authenticated"}
              sessionBinding={session.sessionBinding}
              updatePreferences={session.updatePreferences}
              updateProfile={session.updateProfile}
            />
          ) : view === "password" ? (
            <AccountPasswordPanel completed={session.message === passwordCopy.success} key={session.sessionBinding} disabled={rights.disabled} sessionBinding={session.sessionBinding} readPasswordAccount={session.readPasswordAccount} changePasswordWithNativeChallenge={session.changePasswordWithNativeChallenge} changePassword={session.changePassword} onDone={handleSubBack} />
          ) : view === "export" ? (
            <AccountExportPanel {...rights} />
          ) : view === "real-name" && session.sessionBinding ? (
            <RealNameVerificationPanel sessionBinding={session.sessionBinding} initialSnapshot={retainedTrust} onUpdated={handleTrustUpdated} onOpenCreator={() => setView("creator")} />
          ) : view === "creator" && session.sessionBinding ? (
            <CreatorCertificationPanel sessionBinding={session.sessionBinding} initialSnapshot={retainedTrust} onUpdated={handleTrustUpdated} onOpenRealName={() => setView("real-name")} />
          ) : (
            <AccountDeletionPanel {...rights} />
          )}
        </ScrollView>
      </View>
    );
  }

  const deletion = session.account.deletion;
  return (
    <View style={styles.screen}>
      <DetailHeader backLabel={backLabel} title={PAGE_TITLE} onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {session.account ? (
          <>
            {pendingDestination ? (
              <View accessibilityLiveRegion="polite" style={styles.pendingDestination}>
                <Text style={styles.pendingDestinationLabel}>{zhCN.accountSession.pendingDestination}</Text>
                <Text accessibilityRole="header" style={styles.pendingDestinationValue}>{pendingDestination}</Text>
              </View>
            ) : null}
            {readState}
            <AccountProfileSection
              account={session.account}
              disabled={session.busy || session.accountRead.status !== "ready" || session.status !== "authenticated"}
              sessionBinding={session.sessionBinding}
              updatePreferences={session.updatePreferences}
              updateProfile={session.updateProfile}
            />

            <View style={styles.sectionBlock}>
              <Text accessibilityRole="header" style={styles.sectionLabel}>隐私与安全</Text>
              <View style={styles.group}>
                <EntryRow label="隐私设置" onPress={() => setView("privacy")} />
                <View style={styles.divider} />
                <EntryRow label={passwordCopy.title} onPress={() => setView("password")} />
                <View style={styles.divider} />
                <EntryRow label={rightsCopy.exportTitle} onPress={() => setView("export")} />
              </View>
            </View>

            <Pressable accessibilityRole="button" accessibilityState={{ disabled: session.busy }} disabled={session.busy} onPress={() => setView("deletion")}
              style={({ pressed }) => [styles.deletionEntry, session.busy && styles.buttonDisabled, pressed && !session.busy && styles.sessionButtonPressed]}>
              <Text style={styles.deletionEntryText}>{rightsCopy.deletionTitle}</Text>
              {deletion?.status === "scheduled" ? <Text style={styles.deletionEntryDetail}>{`已申请 · ${localDateTime(deletion.scheduledFor)} 执行`}</Text> : null}
            </Pressable>

            <View style={styles.footer}>
              <Text selectable style={styles.footerText}>{rightsCopy.contact}</Text>
              {diagnostics ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: connectionDetails }} onPress={() => setConnectionDetails(value => !value)} style={styles.detailsToggle}>
                <Text style={styles.detailsToggleText}>{connectionDetails ? zhCN.signIn.hideDetails : zhCN.signIn.connectionDetails}</Text>
              </Pressable> : null}
            </View>
            {diagnostics && connectionDetails ? <View style={styles.section}>
              <View style={styles.sessionPanel}>
                <SessionStatusRow label={zhCN.signIn.accountName} value={session.account.profile.displayName || zhCN.profileAccount.unnamed} positive={session.status === "authenticated"} />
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
            </View> : null}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

function RefreshOnOpen({ canRefresh, onRefresh }: { canRefresh: boolean; onRefresh: () => void }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening of the page.
  useEffect(() => { if (canRefresh) onRefresh(); }, []);
  return null;
}

function EntryRow({ label, detail, onPress }: { label: string; detail?: string; onPress: () => void }) {
  return <Pressable accessibilityLabel={label} accessibilityHint={detail} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.entryRow, pressed && styles.sessionButtonPressed]}>
    <Text style={styles.entryLabel}>{label}</Text>
    {detail ? <Text numberOfLines={1} style={styles.entryDetail}>{detail}</Text> : null}
    <AppIcon color={colors.muted} name="chevron-right" size={16} />
  </Pressable>;
}

function sessionStatusLabel(status: MobileSessionStatus): string {
  if (status === "booting") return "启动检查中";
  if (status === "signed-out") return "未登录";
  if (status === "unverified") return "登录待验证";
  if (status === "authenticated") return "已登录";
  return "安全能力不可用";
}

function AccountReadStatePanel({ state, sessionStatus, busy, hasLoadedData, onSignIn, onRetry }: {
  state: MobileAccountReadState;
  sessionStatus: MobileSessionStatus;
  busy: boolean;
  hasLoadedData: boolean;
  onSignIn: () => void;
  onRetry: () => void;
}) {
  const showLoading = useDelayedFlag(state.status === "loading" && !hasLoadedData, 250);
  if (state.status === "ready") return null;
  if (state.status === "loading") {
    if (!showLoading) return null;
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
        accessibilityHint={authenticationRequired ? "打开登录页重新登录" : "重新验证账号信息"}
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
  sectionBlock: { gap: 6 },
  sectionLabel: { ...typography.caption, color: colors.muted, fontWeight: "500", paddingHorizontal: 4 },
  group: { borderRadius: radii.lg, backgroundColor: colors.surface, overflow: "hidden" },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: 15 },
  entryRow: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: 15, paddingVertical: 10 },
  entryLabel: { ...typography.body, color: colors.ink, fontWeight: "500", flex: 1 },
  entryDetail: { ...typography.small, color: colors.muted, flexShrink: 1 },
  segmentControl: { flexDirection: "row", alignItems: "center", backgroundColor: colors.subduedFill, borderRadius: radii.sm, padding: 3, gap: 3 },
  segmentTab: { flex: 1, minHeight: 38, borderRadius: 9, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  segmentTabActive: { backgroundColor: colors.surface, shadowColor: colors.ink, shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.08, shadowRadius: 2, elevation: 1 },
  segmentText: { ...typography.small, color: colors.muted, fontWeight: "500" },
  segmentTextActive: { color: colors.ink, fontWeight: "600" },
  footer: { alignItems: "center", gap: spacing.xxs, paddingTop: spacing.xs },
  footerText: { ...typography.utility, color: colors.muted, textAlign: "center" },
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: 16 },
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
  sessionButtonPressed: { opacity: 0.72 },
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
  buttonDisabled: { opacity: 0.35 },
  detailsToggle: { minHeight: 44, justifyContent: "center" },
  detailsToggleText: { ...typography.small, color: colors.muted },
  deletionEntry: { minHeight: 52, borderRadius: radii.lg, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", paddingHorizontal: 15, paddingVertical: 10 },
  deletionEntryText: { ...typography.body, color: colors.rose, fontWeight: "600", textAlign: "center" },
  deletionEntryDetail: { ...typography.caption, color: colors.rose, textAlign: "center", marginTop: 2 },
});
