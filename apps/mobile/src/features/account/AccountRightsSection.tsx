import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { MobileAccountCenter } from "../../shared/account/accountSessionRepository.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { colors, radii, shadows, spacing, typography } from "../../shared/theme/tokens";

const copy = zhCN.accountRights;
function dateLabel(value: string | null): string { return value === null ? copy.unknown : `${value.slice(0, 10)} ${value.slice(11, 16)} ${copy.utc}`; }
function Detail({ label, value }: { label: string; value: string }) {
  return <View style={styles.detail}><Text style={styles.label}>{label}</Text><Text selectable style={styles.value}>{value}</Text></View>;
}

export function AccountRightsSection({ account, current, busy, canRefresh, onRefresh, actions }: {
  account: MobileAccountCenter; current: boolean; busy: boolean; canRefresh: boolean; onRefresh: () => void; actions?: ReactNode;
}) {
  const disabled = busy || !canRefresh;
  return <View style={styles.section}>
    <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
    <Text style={styles.body}>{copy.body}</Text>
    {busy || !current ? <View accessibilityLiveRegion="polite"><Text style={[styles.body, !current && styles.warning]}>{busy ? copy.refreshing : copy.stale}</Text></View> : null}
    <Pressable accessibilityRole="button" accessibilityState={{ disabled, busy }} disabled={disabled} onPress={disabled ? undefined : onRefresh} style={({ pressed }) => [styles.button, disabled && styles.disabled, pressed && !disabled && styles.pressed]}><Text style={styles.buttonText}>{busy ? copy.refreshing : copy.refresh}</Text></Pressable>
    <Text accessibilityRole="header" style={styles.subtitle}>{copy.exportsTitle}</Text>
    {account.exports.length === 0 ? <Text style={styles.body}>{copy.exportsEmpty}</Text> : account.exports.map((item, index) => <View key={item.id} style={styles.record}>
      <Text accessibilityRole="header" style={styles.recordTitle}>{copy.exportLabel} {index + 1} · {copy.exportStatus[item.status]}</Text>
      <Detail label={copy.requested} value={dateLabel(item.requestedAt)} />
      <Detail label={copy.completed} value={dateLabel(item.completedAt)} />
      <Detail label={copy.expires} value={dateLabel(item.expiresAt)} />
      <Detail label={copy.size} value={item.sizeBytes === null ? copy.unknown : `${item.sizeBytes} ${copy.bytes}`} />
      <Detail label={copy.identifier} value={item.id} />
    </View>)}
    {!actions ? <Text style={styles.body}>{copy.exportUnavailable}</Text> : null}
    <Text accessibilityRole="header" style={styles.subtitle}>{copy.deletionTitle}</Text>
    {account.deletion ? <View style={styles.record}>
      <Text accessibilityRole="header" style={styles.recordTitle}>{copy.deletionStatus[account.deletion.status]}</Text>
      <Detail label={copy.requested} value={dateLabel(account.deletion.requestedAt)} />
      <Detail label={copy.scheduled} value={dateLabel(account.deletion.scheduledFor)} />
      {account.deletion.cancelledAt !== null ? <Detail label={copy.cancelled} value={dateLabel(account.deletion.cancelledAt)} /> : null}
      <Detail label={copy.version} value={String(account.deletion.version)} />
      <Detail label={copy.identifier} value={account.deletion.id} />
    </View> : <Text style={styles.body}>{copy.deletionEmpty}</Text>}
    {actions ?? <Text style={styles.body}>{copy.deletionUnavailable}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  section: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.sm, ...shadows.card },
  title: { ...typography.heading, color: colors.ink },
  subtitle: { ...typography.heading, color: colors.ink, marginTop: spacing.sm },
  body: { ...typography.body, color: colors.secondaryInk },
  warning: { color: colors.warning },
  record: { borderRadius: radii.md, backgroundColor: colors.raisedSurface, padding: spacing.md, gap: spacing.sm, minWidth: 0 },
  recordTitle: { ...typography.heading, color: colors.ink },
  detail: { gap: spacing.xxs, minWidth: 0 },
  label: { ...typography.small, color: colors.muted },
  value: { ...typography.body, color: colors.ink, flexShrink: 1 },
  button: { minHeight: 48, borderRadius: radii.md, backgroundColor: colors.ink, padding: spacing.sm, alignItems: "center", justifyContent: "center" },
  buttonText: { ...typography.heading, color: colors.inverse, textAlign: "center" },
  disabled: { opacity: 0.5 }, pressed: { opacity: 0.7 },
});
