import { useState, type ReactNode } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAccountRightsController, type AccountRightsControllerInput } from "./useAccountRightsController.ts";
import { accountRightsActions as copy } from "../../shared/messages/accountRightsActions.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";
import { colors, radii, shadows, spacing, typography } from "../../shared/theme/tokens.ts";

/** Device-local "11月10日 18:30"; the server keeps the authoritative UTC instant. */
export function localDateTime(value: string | null): string {
  if (value === null) return zhCN.accountRights.unknown;
  const date = new Date(value), pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function AccountExportPanel(props: AccountRightsControllerInput) {
  const actions = useAccountRightsController(props);
  const confirmExport = () => Alert.alert(copy.request, `${copy.scope}\n\n${copy.confirmBody}`, [
    { text: copy.cancel, style: "cancel" }, { text: copy.confirm, onPress: () => void actions.requestExport() },
  ]);
  const busy = actions.disabled || actions.pendingKind !== null;
  return <View style={styles.page}>
    <Card>
      <Text style={styles.body}>{copy.scope}</Text>
      <Action label={actions.pendingKind === "export" ? copy.retry : copy.request} disabled={actions.disabled || (actions.pendingKind !== null && actions.pendingKind !== "export")}
        onPress={actions.pendingKind === "export" ? () => void actions.requestExport() : confirmExport} />
      <Feedback actions={actions} />
    </Card>
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>{copy.recentExports}</Text>
      {props.account.exports.length === 0 ? <Text style={styles.body}>{copy.noExports}</Text> : props.account.exports.map(item => <View key={item.id} style={styles.exportRow}>
        <View style={styles.rowCopy}>
          <Text style={styles.rowTitle}>{localDateTime(item.requestedAt)}</Text>
          <Text style={styles.rowMeta}>{zhCN.accountRights.exportStatus[item.status]}{item.status === "ready" && item.expiresAt ? ` · ${copy.viewUntil}${localDateTime(item.expiresAt)}` : ""}</Text>
        </View>
        {item.status === "ready" ? <Pressable accessibilityLabel={`${copy.preview} ${localDateTime(item.requestedAt)}`} accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy}
          onPress={() => void actions.readPreview(item.id)} style={({ pressed }) => [styles.linkButton, busy && styles.disabled, pressed && !busy && styles.pressed]}>
          <Text style={styles.linkText}>{copy.preview}</Text>
        </Pressable> : null}
      </View>)}
    </Card>
    {actions.preview !== null ? <Card>
      <Text accessibilityRole="header" style={styles.heading}>{copy.previewTitle}</Text>
      <Text style={styles.body}>{copy.previewScope}</Text>
      <Action label={copy.closePreview} disabled={false} onPress={actions.closePreview} variant="outline" />
      <ScrollView style={styles.previewContent} nestedScrollEnabled><Text selectable style={styles.json}>{actions.preview}</Text></ScrollView>
    </Card> : null}
  </View>;
}

export function AccountDeletionPanel(props: AccountRightsControllerInput) {
  const actions = useAccountRightsController(props);
  const [acknowledged, setAcknowledged] = useState(false);
  const deletion = props.account.deletion;
  const confirmDeletion = () => Alert.alert(copy.deletionTitle, copy.deletionConfirmation, [
    { text: copy.keepAccount, style: "cancel" }, { text: copy.confirmDeletion, style: "destructive", onPress: () => void actions.requestDeletion() },
  ], { cancelable: true });
  const confirmCancellation = () => Alert.alert(copy.cancelDeletion, copy.cancelBody, [
    { text: copy.keepDeletion, style: "cancel" }, { text: copy.confirmCancellation, onPress: () => void actions.cancelDeletion() },
  ]);

  if (deletion?.status === "scheduled" || actions.pendingKind === "cancel") return <View style={styles.page}>
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>{copy.scheduledTitle}</Text>
      {deletion?.status === "scheduled" ? <Text style={styles.body}>{copy.scheduledBody(localDateTime(deletion.scheduledFor))}</Text> : null}
      <Action label={actions.pendingKind === "cancel" ? copy.retry : copy.cancelDeletion} disabled={actions.disabled || (actions.pendingKind !== null && actions.pendingKind !== "cancel")}
        onPress={actions.pendingKind === "cancel" ? () => void actions.cancelDeletion() : confirmCancellation} variant="outline" />
      <Feedback actions={actions} />
    </Card>
  </View>;
  if (deletion?.status === "executing" || deletion?.status === "completed") return <View style={styles.page}>
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>{zhCN.accountRights.deletionStatus[deletion.status]}</Text>
      <Text style={styles.body}>{deletion.status === "executing" ? copy.executingBody : copy.completedBody}</Text>
    </Card>
  </View>;

  const available = props.account.deletionRequestAvailable === true;
  const retrying = actions.pendingKind === "delete";
  const requestDisabled = actions.disabled || (!retrying && (!actions.canRequestDeletion || !acknowledged)) || (actions.pendingKind !== null && !retrying);
  return <View style={styles.page}>
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>{copy.irreversibleTitle}</Text>
      {copy.notice.map(item => <View key={item.title} style={styles.noticeItem}>
        <Text style={styles.rowTitle}>{item.title}</Text>
        <Text style={styles.body}>{item.body}</Text>
      </View>)}
      {deletion?.status === "cancelled" && deletion.cancelledAt ? <Text style={styles.rowMeta}>{copy.lastCancelled(localDateTime(deletion.cancelledAt))}</Text> : null}
      {deletion?.status === "failed" ? <Text style={styles.rowMeta}>{copy.lastFailed}</Text> : null}
    </Card>
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: acknowledged }} onPress={() => setAcknowledged(value => !value)} style={styles.acknowledge}>
      <View style={[styles.checkbox, acknowledged && styles.checkboxChecked]}>{acknowledged ? <Text style={styles.checkmark}>✓</Text> : null}</View>
      <Text style={[styles.body, styles.rowCopy]}>{copy.acknowledge}</Text>
    </Pressable>
    <Action label={retrying ? copy.retry : copy.requestDeletion} disabled={requestDisabled} onPress={retrying ? () => void actions.requestDeletion() : confirmDeletion} variant="danger" />
    {!available ? <Text selectable style={styles.body}>{copy.unavailable}</Text> : null}
    <Feedback actions={actions} />
  </View>;
}

function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

function Feedback({ actions }: { actions: ReturnType<typeof useAccountRightsController> }) {
  return actions.feedback?.message ? <View accessibilityLiveRegion="polite"><Text style={styles.body}>{actions.feedback.message}</Text><ProblemReference code={actions.feedback.code} traceId={actions.feedback.traceId} /></View> : null;
}

function Action({ label, disabled, onPress, variant = "outline" }: { label: string; disabled: boolean; onPress: () => void; variant?: "outline" | "danger" }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={disabled ? undefined : onPress}
    style={({ pressed }) => [styles.button, variant === "danger" ? styles.dangerButton : styles.outlineButton, disabled && styles.disabled, pressed && !disabled && styles.pressed]}>
    <Text style={variant === "danger" ? styles.dangerText : styles.outlineText}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  page: { gap: spacing.md },
  card: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.sm, ...shadows.card },
  heading: { ...typography.heading, color: colors.ink },
  body: { ...typography.body, color: colors.secondaryInk },
  rowCopy: { flex: 1, minWidth: 0 },
  rowTitle: { ...typography.label, color: colors.ink },
  rowMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  noticeItem: { gap: spacing.xxs },
  exportRow: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: spacing.sm },
  linkButton: { minHeight: 44, minWidth: 56, alignItems: "center", justifyContent: "center" },
  linkText: { ...typography.label, color: colors.ink, textDecorationLine: "underline" },
  acknowledge: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  checkbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  checkboxChecked: { backgroundColor: colors.ink, borderColor: colors.ink },
  checkmark: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  button: { minHeight: 48, borderRadius: radii.md, padding: spacing.sm, alignItems: "center", justifyContent: "center" },
  outlineButton: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface },
  outlineText: { ...typography.label, color: colors.ink, textAlign: "center" },
  dangerButton: { backgroundColor: colors.rose },
  dangerText: { ...typography.label, color: colors.inverse, textAlign: "center" },
  disabled: { opacity: 0.4 }, pressed: { opacity: 0.7 },
  previewContent: { maxHeight: 320 }, json: { ...typography.small, color: colors.ink },
});
