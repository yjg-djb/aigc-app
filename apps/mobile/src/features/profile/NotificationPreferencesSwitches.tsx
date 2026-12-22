import { Fragment } from "react";
import { settingsCopy as copy } from "../../shared/messages/settings.zh-CN.ts";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens.ts";
import type { MobileNotificationPreferences } from "../../shared/notifications/notificationTypes.ts";
import type { useNotificationCenter } from "./useNotificationCenter.ts";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";

type Controller = ReturnType<typeof useNotificationCenter>;

export function NotificationPreferencesSwitches({ controller }: { readonly controller: Controller }) {
  const requestLogin = useLoginRedirect();
  const handleSignIn = () => void (requestLogin ?? controller.session.signIn)();
  const preferences = controller.preferences;
  const busy = controller.preferenceMutation.status === "submitting";
  const readState = controller.preferenceReadState;
  if (readState.status === "loading") {
    return (
      <View accessibilityLiveRegion="polite" style={styles.loading}>
        <ActivityIndicator accessibilityLabel="正在读取通知偏好" color={colors.info} />
        <Text style={[styles.body, styles.feedbackText]}>正在加载通知偏好…</Text>
      </View>
    );
  }
  if (readState.status !== "ready") {
    const signIn = readState.status === "authentication-required";
    return (
      <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.errorBox}>
        <Text style={styles.error}>{readState.failure.message}</Text>
        <ProblemReference code={readState.failure.code} traceId={readState.failure.traceId} style={styles.meta} />
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: controller.session.busy }}
          disabled={controller.session.busy}
          onPress={signIn ? handleSignIn : controller.retryPreferenceRead}
          style={({ pressed }) => [styles.retry, controller.session.busy && styles.disabled, pressed && !controller.session.busy && styles.pressed]}
        >
          <Text style={styles.retryText}>{signIn ? "重新登录" : "重新加载"}</Text>
        </Pressable>
      </View>
    );
  }
  if (!preferences) {
    return (
      <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.errorBox}>
        <Text style={styles.error}>通知偏好加载失败，请重试。</Text>
        <Pressable accessibilityRole="button" onPress={controller.retryPreferenceRead} style={({ pressed }) => [styles.retry, pressed && styles.pressed]}>
          <Text style={styles.retryText}>重新加载</Text>
        </Pressable>
      </View>
    );
  }
  const rows: [string, string, keyof Pick<MobileNotificationPreferences, "followEnabled" | "interactionEnabled" | "includeMessagePreview">][] = [
    [copy.follow, copy.followBody, "followEnabled"],
    [copy.interaction, copy.interactionBody, "interactionEnabled"],
    [copy.preview, copy.previewBody, "includeMessagePreview"],
  ];
  return (
    <View style={styles.root}>
      {rows.map(([label, description, key], index) => (
        <Fragment key={key}>
          {index > 0 ? <View style={styles.divider} /> : null}
          <Pressable
            accessibilityLabel={label}
            accessibilityHint={busy ? "正在保存上一项偏好" : "保存并更新通知偏好"}
            accessibilityRole="switch"
            accessibilityState={{ checked: preferences[key], busy, disabled: busy }}
            disabled={busy}
            onPress={() =>
              controller.updatePreferences({
                followEnabled: preferences.followEnabled,
                interactionEnabled: preferences.interactionEnabled,
                includeMessagePreview: preferences.includeMessagePreview,
                [key]: !preferences[key],
              })
            }
            style={({ pressed }) => [styles.row, busy && styles.disabled, pressed && !busy && styles.pressed]}
          >
            <View style={styles.copy}>
              <Text style={styles.label}>{label}</Text>
              {description ? <Text style={styles.body}>{description}</Text> : null}
            </View>
            <View style={[styles.track, preferences[key] && styles.trackActive]}>
              <View style={[styles.thumb, preferences[key] && styles.thumbActive]} />
            </View>
          </Pressable>
        </Fragment>
      ))}
      {controller.preferenceMutation.status === "submitting" ? (
        <View accessibilityLiveRegion="polite" style={styles.feedback}>
          <ActivityIndicator accessibilityLabel="正在保存通知偏好" color={colors.info} />
          <Text style={[styles.body, styles.feedbackText]}>{controller.preferenceMutation.message}</Text>
        </View>
      ) : null}
      {controller.preferenceMutation.status === "success" ? (
        <View accessibilityLiveRegion="polite" style={styles.feedbackColumn}>
          <Text style={styles.success}>{controller.preferenceMutation.message}</Text>
        </View>
      ) : null}
      {controller.preferenceMutation.status === "error" ? <PreferenceMutationFailure controller={controller} onSignIn={handleSignIn} /> : null}
    </View>
  );
}

function PreferenceMutationFailure({ controller, onSignIn }: { readonly controller: Controller; readonly onSignIn: () => void }) {
  const mutation = controller.preferenceMutation;
  if (mutation.status !== "error") return null;
  const authorityFailure = mutation.authorityFailure;
  const requiresAuthentication = mutation.failure.status === "authentication-required" || authorityFailure?.status === "authentication-required";
  const retryable = mutation.failure.retryable || authorityFailure?.retryable;
  return (
    <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.errorBox}>
      <Text style={styles.error}>{mutation.failure.message}</Text>
      <ProblemReference code={mutation.failure.code} traceId={mutation.failure.traceId} style={styles.meta} />
      {authorityFailure ? (
        <>
          <Text style={styles.meta}>状态更新失败：{authorityFailure.message}</Text>
          <ProblemReference code={authorityFailure.code} traceId={authorityFailure.traceId} style={styles.meta} />
        </>
      ) : null}
      {requiresAuthentication ? (
        <Pressable accessibilityRole="button" onPress={onSignIn} style={({ pressed }) => [styles.retry, pressed && styles.pressed]}>
          <Text style={styles.retryText}>重新登录</Text>
        </Pressable>
      ) : retryable ? (
        <Pressable
          accessibilityHint="重试上次保存并核对通知偏好"
          accessibilityRole="button"
          onPress={controller.retryPreferences}
          style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
        >
          <Text style={styles.retryText}>重试保存</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {},
  loading: { minHeight: 52, paddingHorizontal: 15, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: 15 },
  row: { minHeight: 52, paddingHorizontal: 15, paddingVertical: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  copy: { flex: 1, minWidth: 0 },
  label: { ...typography.body, color: colors.ink, fontWeight: "500" },
  body: { ...typography.small, color: colors.muted },
  track: { flexShrink: 0, width: 42, height: 24, borderRadius: 12, backgroundColor: colors.subduedFill, padding: 3 },
  trackActive: { backgroundColor: colors.ink },
  thumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.surface },
  thumbActive: { transform: [{ translateX: 18 }] },
  feedback: { minHeight: 40, paddingHorizontal: 15, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  feedbackText: { flex: 1, minWidth: 0 },
  feedbackColumn: { minHeight: 38, paddingHorizontal: 15, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, justifyContent: "center", gap: spacing.xxs },
  success: { ...typography.small, color: colors.success, paddingVertical: spacing.xs },
  errorBox: { margin: 12, backgroundColor: colors.roseSoft, borderRadius: radii.md, padding: spacing.sm, gap: spacing.xs },
  error: { ...typography.small, color: colors.rose },
  meta: { ...typography.utility, color: colors.muted },
  retry: { minHeight: 44, borderRadius: radii.md, borderWidth: 1, borderColor: colors.strongLine, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  retryText: { ...typography.label, color: colors.ink },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.68 },
});
