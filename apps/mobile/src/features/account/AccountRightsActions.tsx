import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAccountRightsController, type AccountRightsControllerInput } from "./useAccountRightsController.ts";
import { accountRightsActions as copy } from "../../shared/messages/accountRightsActions.ts";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens.ts";

export function AccountRightsActions(props: AccountRightsControllerInput) {
  const actions = useAccountRightsController(props);
  const confirmExport = () => Alert.alert(copy.request, `${copy.scope}\n\n${copy.confirmBody}`, [
    { text: copy.cancel, style: "cancel" }, { text: copy.confirm, onPress: () => void actions.requestExport() },
  ]);
  const confirmDeletion=()=>Alert.alert(copy.deletionTitle,copy.deletionConfirmation,[
    {text:copy.cancel,style:"cancel"},{text:copy.confirmDeletion,style:"destructive",onPress:()=>void actions.requestDeletion()},
  ],{cancelable:true});
  const confirmCancellation = () => Alert.alert(copy.cancelDeletion, copy.cancelBody, [
    { text: copy.keepDeletion, style: "cancel" }, { text: copy.confirmCancellation, onPress: () => void actions.cancelDeletion() },
  ]);
  return <View style={styles.section}>
    <Text style={styles.body}>{copy.scope}</Text>
    <Action label={actions.pendingKind === "export" ? copy.retry : copy.request} disabled={actions.disabled || (actions.pendingKind!==null&&actions.pendingKind!=="export")} onPress={actions.pendingKind === "export" ? () => void actions.requestExport() : confirmExport} />
    {actions.canCancel || actions.pendingKind === "cancel" ? <Action label={actions.pendingKind === "cancel" ? copy.retry : copy.cancelDeletion} disabled={actions.disabled || (actions.pendingKind!==null&&actions.pendingKind!=="cancel")} onPress={actions.pendingKind === "cancel" ? () => void actions.cancelDeletion() : confirmCancellation} /> : null}
    {props.account.exports.filter(item => item.status === "ready").map(item => <Action key={item.id} label={`${copy.preview} · ${item.requestedAt.slice(0,16).replace("T"," ")} UTC`} disabled={actions.disabled || actions.pendingKind !== null} onPress={() => void actions.readPreview(item.id)} />)}
    {actions.feedback?.message ? <View accessibilityLiveRegion="polite"><Text style={styles.body}>{actions.feedback.message}</Text><ProblemReference code={actions.feedback.code} traceId={actions.feedback.traceId} /></View> : null}
    {actions.preview !== null ? <View style={styles.preview}>
      <Text accessibilityRole="header" style={styles.heading}>{copy.previewTitle}</Text>
      <Text style={styles.body}>{copy.previewScope}</Text>
      <Action label={copy.closePreview} disabled={false} onPress={actions.closePreview} />
      <ScrollView style={styles.previewContent} nestedScrollEnabled><Text selectable style={styles.json}>{actions.preview}</Text></ScrollView>
    </View> : null}
    <Text accessibilityRole="header" style={styles.heading}>{copy.deletionTitle}</Text>
    <Text style={styles.body}>{copy.deletionNotice}</Text>
    <Action label={actions.pendingKind==="delete"?copy.retry:copy.requestDeletion} disabled={actions.disabled||(!actions.canRequestDeletion&&actions.pendingKind!=="delete")||(actions.pendingKind!==null&&actions.pendingKind!=="delete")} onPress={actions.pendingKind==="delete"?()=>void actions.requestDeletion():confirmDeletion}/>
    {props.account.deletionRequestAvailable!==true?<Text selectable style={styles.body}>{copy.unavailable}</Text>:null}
    <Text selectable style={styles.body}>{copy.contact}</Text>
  </View>;
}
function Action({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={disabled ? undefined : onPress} style={({ pressed }) => [styles.button, disabled && styles.disabled, pressed && !disabled && styles.pressed]}><Text style={styles.buttonText}>{label}</Text></Pressable>;
}
const styles = StyleSheet.create({
  section: { gap: spacing.sm, marginTop: spacing.sm }, body: { ...typography.body, color: colors.secondaryInk }, heading: { ...typography.heading, color: colors.ink },
  button: { minHeight: 48, borderRadius: radii.md, backgroundColor: colors.ink, padding: spacing.sm, alignItems: "center", justifyContent: "center" },
  buttonText: { ...typography.heading, color: colors.inverse, textAlign: "center" }, disabled: { opacity: 0.5 }, pressed: { opacity: 0.7 },
  preview: { gap: spacing.sm, padding: spacing.sm, backgroundColor: colors.raisedSurface, borderRadius: radii.md },
  previewContent: { maxHeight: 320 }, json: { ...typography.small, color: colors.ink },
});
