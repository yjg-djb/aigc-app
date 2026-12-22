import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { OutlineIcon, type OutlineIconName } from "../../shared/ui/OutlineIcon.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { useDelayedFlag } from "../../shared/ui/useDelayedFlag.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { messageCenterCopy as copy } from "../../shared/messages/messageCenterCopy.ts";
import type { MessageContext, MessageTarget } from "../../shared/messages/messageCenterTypes.ts";

export function MessageButton({ label, onPress, disabled = false, primary = false }: { readonly label: string; readonly onPress: () => void; readonly disabled?: boolean; readonly primary?: boolean }) {
  return <Pressable accessibilityRole="button" disabled={disabled} accessibilityState={{ disabled }} onPress={onPress} style={({ pressed }) => [messageStyles.action, primary && messageStyles.primary, disabled && messageStyles.disabled, pressed && messageStyles.pressed]}><Text style={[messageStyles.label, primary && messageStyles.inverse]}>{label}</Text></Pressable>;
}
export function MessageFeedback({ loading: busy = false, error, onRetry }: { readonly loading?: boolean; readonly error?: string | null; readonly onRetry?: () => void }) {
  // A read that finishes within 250 ms shows no loading notice so fast loads never flash a banner.
  const loading = useDelayedFlag(busy, 250);
  if (!loading && !error) return null;
  return <View style={messageStyles.feedback} accessibilityLiveRegion="polite"><View style={messageStyles.feedbackText}>{loading ? <ActivityIndicator color={colors.ink} /> : null}<Text style={messageStyles.muted}>{loading ? copy.loading : error}</Text></View>{!loading && onRetry ? <MessageButton label={copy.retry} onPress={onRetry} /> : null}</View>;
}
export function MessageAvatar({ name, icon }: { readonly name?: string; readonly icon?: OutlineIconName }) {
  return <View style={messageStyles.avatar}>{icon ? <OutlineIcon name={icon} size={22} /> : <Text style={messageStyles.avatarText}>{[...(name || "")][0]}</Text>}</View>;
}
export function MessageContextCard({ context, onOpen }: { readonly context: MessageContext; readonly onOpen: (target: MessageTarget) => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${copy.openTarget}：${context.title}`} onPress={() => onOpen(context.target)} style={({ pressed }) => [messageStyles.context, pressed && messageStyles.pressed]}>
    {context.imageUrl && /^https?:\/\//iu.test(context.imageUrl) ? <RemoteImage uri={context.imageUrl} label={context.title} style={messageStyles.contextImage} resizeMode="cover" /> : <View style={messageStyles.contextImage}><OutlineIcon name={context.target.kind === "order" ? "package" : "image"} size={24} /></View>}
    <View style={messageStyles.grow}><Text style={messageStyles.caption}>{copy.context}</Text><Text style={messageStyles.label}>{context.title}</Text></View><Text style={messageStyles.muted}>›</Text>
  </Pressable>;
}
export function messageTime(value: string) { const date = new Date(value); return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`; }
export const messageStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface }, grow: { flex: 1, minWidth: 0 },
  action: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center", borderRadius: radii.xs },
  primary: { backgroundColor: colors.ink }, inverse: { color: colors.inverse }, disabled: { opacity: 0.45 }, pressed: { opacity: 0.68 },
  label: { ...typography.body, fontWeight: "600", color: colors.ink }, muted: { ...typography.small, color: colors.muted }, caption: { ...typography.caption, color: colors.muted },
  feedback: { padding: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.sm }, feedbackText: { flex: 1, gap: spacing.xs },
  avatar: { width: 44, height: 44, borderRadius: radii.sm, backgroundColor: colors.raisedSurface, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  avatarText: { ...typography.heading, color: colors.muted },
  context: { padding: spacing.sm, borderRadius: radii.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.md },
  contextImage: { width: 52, height: 52, borderRadius: radii.xs, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
});
