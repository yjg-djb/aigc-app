import { useState } from "react";
import { Pressable, StyleSheet, Text, type StyleProp, type TextStyle } from "react-native";
import { colors, touchTargets, typography } from "../theme/tokens.ts";

/** Error codes and request IDs are for support: collapsed behind "查看详情", selectable once shown. */
export function ProblemReference({ code, traceId, prefix, style }: {
  readonly code?: string | null; readonly traceId?: string | null; readonly prefix?: string; readonly style?: StyleProp<TextStyle>;
}) {
  const [open, setOpen] = useState(false);
  if (!code && !traceId) return null;
  const detail = [prefix, code ? `代码 ${code}` : null, traceId ? `问题编号 ${traceId}` : null].filter(Boolean).join(" · ");
  return open
    ? <Text selectable accessibilityRole="text" style={[styles.detail, style]} onPress={() => setOpen(false)}>{detail}</Text>
    : <Pressable accessibilityRole="button" accessibilityLabel="查看问题详情" hitSlop={touchTargets.compactHeaderHitSlop} onPress={() => setOpen(true)} style={styles.toggle}>
      <Text style={[styles.toggleText, style]}>查看详情</Text>
    </Pressable>;
}

const styles = StyleSheet.create({
  toggle: { alignSelf: "flex-start", minHeight: 28, justifyContent: "center" },
  toggleText: { ...typography.small, color: colors.muted, textDecorationLine: "underline" },
  detail: { ...typography.small, color: colors.muted },
});
