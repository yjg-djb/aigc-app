import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { openNotificationSettings } from "../../platform/notifications/openNotificationSettings.ts";
import { settingsCopy as copy } from "../../shared/messages/settings.zh-CN.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppModal, SheetSurface } from "../../shared/ui/AppModal.tsx";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { AboutComplianceModal } from "../legal/AboutComplianceModal.tsx";
import { APP_VERSION } from "../../shared/legal/appLegalMetadata.ts";

type RealNameStatus = "unverified" | "pending" | "approved" | "rejected";

type StatusBadge = { readonly text: string; readonly bg: string; readonly fg: string };

const realNameBadges: Readonly<Record<RealNameStatus, StatusBadge>> = {
  unverified: { text: "未认证", bg: "#FEF3C7", fg: "#D97706" },
  pending: { text: "审核中", bg: "#EFF6FF", fg: "#1D4ED8" },
  approved: { text: "已认证", bg: "#ECFDF5", fg: "#059669" },
  rejected: { text: "未通过", bg: "#FFF1F2", fg: "#E11D48" },
};

type Props = {
  visible: boolean;
  reducedMotion: boolean;
  maxHeight: ViewStyle["maxHeight"];
  preferences?: ReactNode;
  notificationSummary?: string;
  realNameStatus?: RealNameStatus;
  onClose(): void;
  onAccount(): void;
  onRealName?: () => void;
  onAddresses(): void;
};

export function ProfileSettingsSheet({
  visible,
  reducedMotion,
  maxHeight,
  preferences,
  notificationSummary,
  realNameStatus,
  onClose,
  onAccount,
  onRealName,
  onAddresses,
}: Props) {
  const [aboutVisible, setAboutVisible] = useState(false);
  const [subView, setSubView] = useState<"main" | "notifications">("main");
  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (!visible && subView !== "main") setSubView("main");
  }

  const navigate = (open: () => void) => {
    onClose();
    open();
  };
  const realNameBadge = realNameStatus ? realNameBadges[realNameStatus] : undefined;
  const handleRequestClose = () => {
    if (subView === "notifications") setSubView("main");
    else onClose();
  };

  return (
    <>
      <AppModal animationType={reducedMotion ? "none" : "slide"} transparent visible={visible} onRequestClose={handleRequestClose}>
        <View style={styles.root}>
          <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={styles.scrim} />
          <SheetSurface accessibilityViewIsModal style={[styles.sheet, { maxHeight }]}>
            <View style={styles.handle} />
            <View style={styles.header}>
              {subView === "notifications" ? (
                <Pressable accessibilityRole="button" accessibilityLabel={copy.back} onPress={() => setSubView("main")} style={styles.back}>
                  <AppIcon name="back" color={colors.ink} size={20} />
                </Pressable>
              ) : null}
              <Text accessibilityRole="header" style={styles.title}>
                {subView === "notifications" ? copy.notifications : copy.title}
              </Text>
              <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={styles.close}>
                <AppIcon name="close" color={colors.ink} size={20} />
              </Pressable>
            </View>
            <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {subView === "main" ? (
                <>
                  <View style={styles.section}>
                    <Text accessibilityRole="header" style={styles.sectionLabel}>{copy.accountSection}</Text>
                    <View style={styles.group}>
                      <SettingsRow label={copy.account} onPress={() => navigate(onAccount)} />
                      {onRealName ? (
                        <>
                          <View style={styles.divider} />
                          <SettingsRow label={copy.realName} badge={realNameBadge} onPress={() => navigate(onRealName)} />
                        </>
                      ) : null}
                      <View style={styles.divider} />
                      <SettingsRow label={copy.addresses} onPress={() => navigate(onAddresses)} />
                    </View>
                  </View>

                  <View style={styles.section}>
                    <Text accessibilityRole="header" style={styles.sectionLabel}>{copy.generalSection}</Text>
                    <View style={styles.group}>
                      <SettingsRow label={copy.notifications} detail={notificationSummary} onPress={() => setSubView("notifications")} />
                      <View style={styles.divider} />
                      <SettingsRow label={copy.aboutApp} detail={`v${APP_VERSION}`} onPress={() => setAboutVisible(true)} />
                    </View>
                  </View>

                  <SettingsSignOut onSignedOut={onClose} />
                </>
              ) : (
                <>
                  {preferences ? (
                    <View style={styles.section}>
                      <Text accessibilityRole="header" style={styles.sectionLabel}>{copy.inAppReminders}</Text>
                      <View style={styles.group}>{preferences}</View>
                    </View>
                  ) : null}
                  <View style={styles.section}>
                    <Text accessibilityRole="header" style={styles.sectionLabel}>{copy.systemPush}</Text>
                    <SystemNotificationSettings />
                  </View>
                </>
              )}
            </ScrollView>
          </SheetSurface>
        </View>
      </AppModal>
      <AboutComplianceModal visible={aboutVisible} onClose={() => setAboutVisible(false)} reducedMotion={reducedMotion} />
    </>
  );
}

function SettingsRow({
  label,
  onPress,
  disabled = false,
  detail,
  badge,
}: {
  label: string;
  onPress(): void;
  disabled?: boolean;
  detail?: string;
  badge?: StatusBadge;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}，${badge.text}` : label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <View style={styles.copy}>
        <Text style={styles.label}>{label}</Text>
      </View>
      {badge ? (
        <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
          <Text style={[styles.statusBadgeText, { color: badge.fg }]}>{badge.text}</Text>
        </View>
      ) : null}
      {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      <AppIcon name="chevron-right" size={16} color={colors.muted} />
    </Pressable>
  );
}

function SystemNotificationSettings() {
  const [state, setState] = useState<"idle" | "opening" | "error">("idle");
  const mounted = useRef(true);
  const opening = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const open = async () => {
    if (opening.current) return;
    opening.current = true;
    setState("opening");
    const result = await openNotificationSettings();
    opening.current = false;
    if (mounted.current) setState(result === "opened" ? "idle" : "error");
  };
  return (
    <View style={styles.group}>
      <SettingsRow
        label={copy.systemNotifications}
        detail={copy.systemManaged}
        disabled={state === "opening"}
        onPress={() => void open()}
      />
      {state === "opening" ? <Text accessibilityLiveRegion="polite" style={styles.statusNote}>{copy.opening}</Text> : null}
      {state === "error" ? <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>{copy.settingsError}</Text> : null}
    </View>
  );
}

export function SettingsSignOut({ onSignedOut }: { onSignedOut(): void }) {
  const session = useMobileSession();
  const current = useRef(session);
  useLayoutEffect(() => { current.current = session; }, [session]);
  const [attempted, setAttempted] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    if (attempted && session.status === "signed-out") {
      setAttempted(false);
      onSignedOut();
    }
  }, [attempted, session.status, onSignedOut]);
  const confirm = () => {
    if (session.busy || !session.sessionBinding || inFlight.current) return;
    const owner = session.sessionBinding;
    Alert.alert(zhCN.signIn.signOutTitle, zhCN.signIn.signOutBody, [
      { text: zhCN.signIn.signOutCancel, style: "cancel" },
      {
        text: zhCN.signIn.signOutConfirm,
        style: "destructive",
        onPress: () => {
          if (current.current.sessionBinding !== owner || current.current.busy || inFlight.current) return;
          inFlight.current = true;
          setAttempted(true);
          void current.current.signOut().catch(() => { setAttempted(true); }).finally(() => { inFlight.current = false; });
        },
      },
    ]);
  };
  if (!session.sessionBinding && !attempted) return null;
  const busy = session.busy || session.operation === "sign-out";
  return (
    <View style={styles.signOutArea}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: busy, busy }}
        disabled={busy}
        onPress={confirm}
        style={({ pressed }) => [styles.signOut, busy && styles.disabled, pressed && !busy && styles.pressed]}
      >
        {busy && attempted ? <ActivityIndicator color={colors.rose} /> : null}
        <Text style={styles.signOutText}>{busy && attempted ? copy.signingOut : zhCN.signIn.signOut}</Text>
      </Pressable>
      {attempted && !busy && session.status !== "signed-out" ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.signOutError}>
          {copy.signOutError} {session.message}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: { borderTopLeftRadius: radii.xxl, borderTopRightRadius: radii.xxl, backgroundColor: colors.canvas, paddingTop: spacing.sm, paddingHorizontal: spacing.lg },
  handle: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill },
  header: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: spacing.xs, marginTop: spacing.xs, marginBottom: spacing.xs },
  title: { ...typography.heading, color: colors.ink, flex: 1 },
  back: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, marginLeft: -12, alignItems: "center", justifyContent: "center" },
  close: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, marginRight: -12, alignItems: "center", justifyContent: "center" },
  scroll: { flexShrink: 1 },
  content: { gap: 14, paddingTop: 2, paddingBottom: spacing.lg },
  section: { gap: 6 },
  sectionLabel: { ...typography.caption, color: colors.muted, fontWeight: "500", paddingHorizontal: 4 },
  group: { borderRadius: radii.lg, backgroundColor: colors.surface, overflow: "hidden" },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: 15 },
  row: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: 15, paddingVertical: 10 },
  copy: { flex: 1, minWidth: 0 },
  label: { ...typography.body, color: colors.ink, fontWeight: "500" },
  detail: { ...typography.small, color: colors.muted, flexShrink: 1, textAlign: "right" },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radii.pill },
  statusBadgeText: { ...typography.caption, fontWeight: "600" },
  statusNote: { ...typography.small, color: colors.muted, paddingHorizontal: 15, paddingBottom: 10 },
  error: { ...typography.small, color: colors.rose, paddingHorizontal: 15, paddingBottom: 10 },
  signOutArea: { gap: spacing.xs, paddingTop: 2 },
  signOut: { minHeight: 52, borderRadius: radii.lg, backgroundColor: colors.surface, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center", paddingHorizontal: 15 },
  signOutText: { ...typography.body, color: colors.rose, fontWeight: "600", textAlign: "center" },
  signOutError: { ...typography.small, color: colors.rose, paddingHorizontal: 4 },
  pressed: { opacity: 0.68 },
  disabled: { opacity: 0.45 },
});
