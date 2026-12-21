import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import type { CommerceReadFailure } from "../../shared/commerce/commerceReadState.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";

type Props = {
  readonly busy?: boolean;
  readonly title: string;
  readonly body: string;
  readonly failure?: CommerceReadFailure;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
};

export function CommerceReadStateView({ busy = false, title, body, failure, actionLabel, onAction }: Props) {
  const assertive = failure?.status === "error" || failure?.status === "offline";
  return (
    <View
      accessibilityLiveRegion={assertive ? "assertive" : "polite"}
      accessibilityRole={assertive ? "alert" : "summary"}
      accessibilityState={{ busy }}
      style={styles.root}
    >
      <View style={styles.mark}>
        {busy ? <ActivityIndicator accessibilityLabel="正在读取" color={colors.inverse} /> : <OutlineIcon name="package" size={24} color={colors.inverse} />}
      </View>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      {body ? <Text style={styles.body}>{body}</Text> : null}
      {failure?.traceId ? <ProblemReference traceId={failure.traceId} style={styles.trace} /> : null}
      {actionLabel && onAction ? (
        <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
          <Text style={styles.actionText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 280, paddingHorizontal: spacing.xl, alignItems: "center", justifyContent: "center" },
  mark: { width: 58, height: 58, borderRadius: 29, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  markText: { ...typography.label, color: colors.inverse },
  title: { ...typography.heading, color: colors.ink, marginTop: spacing.md, textAlign: "center" },
  body: { ...typography.body, color: colors.muted, marginTop: spacing.xs, textAlign: "center" },
  trace: { ...typography.utility, color: colors.muted, marginTop: spacing.xs, textAlign: "center" },
  action: { minHeight: touchTargets.minimum, marginTop: spacing.md, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  actionText: { ...typography.label, color: colors.inverse },
  pressed: { opacity: 0.68 },
});
