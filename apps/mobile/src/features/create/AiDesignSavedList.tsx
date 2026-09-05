import { Pressable, StyleSheet, Text, View } from "react-native";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { useAiDesignList } from "./useAiDesignList.ts";

const copy = zhCN.aiDraftList;
export function AiDesignSavedList({ binding, disabled, onOpen }: { readonly binding: string; readonly disabled: boolean; readonly onOpen: (id: string) => void }) {
  const list = useAiDesignList(disabled ? null : binding), state = list.state, busy = disabled || state.phase === "loading";
  return <View style={styles.card}>
    <Text accessibilityRole="header" style={styles.heading}>{copy.title}</Text>
    <Text style={styles.body}>{copy.body}</Text>
    <Button label={state.page ? copy.refresh : copy.read} disabled={busy} onPress={() => void list.refresh()} />
    {state.phase === "loading" ? <Text accessibilityLiveRegion="polite" style={styles.body}>{copy.loading}</Text> : null}
    {state.failure ? <Text accessibilityRole="alert" style={styles.error}>{state.failure.message}</Text> : null}
    {state.page > 0 ? <Text style={styles.small}>{copy.page} {state.page}</Text> : null}
    {state.phase === "ready" && !state.items.length ? <Text style={styles.body}>{copy.empty}</Text> : null}
    {state.items.map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`${copy.open}：${item.title}`} accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => onOpen(item.id)} style={({ pressed }) => [styles.item, busy && styles.disabled, pressed && styles.pressed]}>
      <Text style={styles.label}>{item.title}</Text>
      <Text style={styles.body}>{item.productType} · {copy.status[item.status]}</Text>
      <Text style={styles.small}>{copy.version} {item.version} · {copy.updated} {item.updatedAt.slice(0, 10)}</Text>
      <Text style={styles.link}>{copy.open}</Text>
    </Pressable>)}
    {state.nextCursor && !state.atLimit ? <Button label={copy.next} disabled={busy} onPress={() => void list.nextPage()} /> : null}
    {state.atLimit ? <Text style={styles.body}>{copy.limit}</Text> : null}
  </View>;
}
function Button({ label, disabled, onPress }: { readonly label: string; readonly disabled: boolean; readonly onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.button, disabled && styles.disabled, pressed && styles.pressed]}><Text style={styles.buttonText}>{label}</Text></Pressable>;
}
const styles = StyleSheet.create({
  card: { padding: spacing.lg, gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radii.xl },
  heading: { ...typography.heading, color: colors.ink }, body: { ...typography.body, color: colors.muted }, small: { ...typography.small, color: colors.muted },
  label: { ...typography.label, color: colors.ink }, link: { ...typography.body, color: colors.ink, fontWeight: "700" }, error: { ...typography.body, color: colors.rose },
  item: { minHeight: touchTargets.minimum, padding: spacing.sm, gap: spacing.xs, borderWidth: 1, borderColor: colors.strongLine, borderRadius: radii.sm },
  button: { minHeight: touchTargets.minimum, padding: spacing.sm, justifyContent: "center", alignItems: "center", backgroundColor: colors.softFill, borderRadius: radii.pill },
  buttonText: { ...typography.body, color: colors.ink, textAlign: "center", fontWeight: "700" }, disabled: { opacity: 0.45 }, pressed: { opacity: 0.78 },
});
