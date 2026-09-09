import { consumerPages } from "../../shared/messages/consumerPages";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { FigmaIcon } from "../../shared/ui/FigmaIcon";

const copy = consumerPages.afterSales;
const serviceTypes = [copy.refund, copy.returnRefund, copy.exchange, copy.replace] as const;

export function AfterSalesScreen({ orderId, onBack }: { readonly orderId: string; readonly onBack: () => void }) {
  const [type, setType] = useState<(typeof serviceTypes)[number]>(copy.refund);
  const [reason, setReason] = useState("");
  const [description, setDescription] = useState("");
  return <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : "height"}>
    <DetailHeader backLabel={copy.returnOrder} title={copy.title} onBack={onBack} />
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.card}><Text style={styles.label}>{copy.order}</Text><Text selectable numberOfLines={2} style={styles.order}>{orderId || copy.chooseOrder}</Text></View>
      <Text accessibilityRole="header" style={styles.heading}>{copy.type}</Text>
      <View accessibilityRole="radiogroup" style={styles.types}>{serviceTypes.map(value => <Pressable key={value} accessibilityRole="radio" accessibilityState={{ selected: type === value }} onPress={() => setType(value)} style={[styles.chip, type === value && styles.chipActive]}><Text style={[styles.chipText, type === value && styles.chipTextActive]}>{value}</Text></Pressable>)}</View>
      <TextInput accessibilityLabel={copy.reason} placeholder={copy.reasonPlaceholder} placeholderTextColor={colors.muted} value={reason} onChangeText={setReason} maxLength={80} style={styles.reason} />
      <View style={styles.card}><Text style={styles.label}>{copy.description}</Text><TextInput accessibilityLabel={copy.description} multiline textAlignVertical="top" placeholder={copy.descriptionPlaceholder} placeholderTextColor={colors.muted} maxLength={300} value={description} onChangeText={setDescription} style={styles.description} /><Text style={styles.count}>{description.length}/300</Text></View>
      <View accessibilityState={{ disabled: true }} style={styles.evidence}><FigmaIcon name="image" size={24} color={colors.muted} /><View style={styles.evidenceCopy}><Text style={styles.heading}>{copy.addEvidence}</Text><Text style={styles.caption}>{copy.evidenceUnavailable}</Text></View></View>
      <View style={styles.card}><View style={styles.row}><Text style={styles.label}>{copy.refundable}</Text><Text style={styles.heading}>—</Text></View><Text style={styles.caption}>{copy.serviceUnavailable}</Text></View>
    </ScrollView>
    <View style={styles.footer}><Pressable accessibilityRole="button" onPress={onBack} style={styles.back}><Text style={styles.buttonText}>{copy.returnOrder}</Text></Pressable><Pressable accessibilityRole="button" accessibilityState={{ disabled: true }} disabled style={styles.disabled}><Text style={styles.disabledText}>{copy.submitUnavailable}</Text></Pressable></View>
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  heading: { ...typography.heading, color: colors.ink },
  label: { ...typography.small, color: colors.muted },
  card: { padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, gap: spacing.xs },
  order: { ...typography.body, color: colors.ink },
  types: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  chip: { minHeight: touchTargets.minimum, flexGrow: 1, paddingHorizontal: spacing.sm, borderRadius: radii.pill, backgroundColor: colors.surface, justifyContent: "center", alignItems: "center" },
  chipActive: { backgroundColor: colors.ink },
  chipText: { ...typography.small, color: colors.ink },
  chipTextActive: { color: colors.inverse },
  reason: { minHeight: 52, ...typography.body, color: colors.ink, borderRadius: radii.sm, padding: spacing.md, backgroundColor: colors.surface },
  description: { minHeight: 82, ...typography.body, color: colors.ink, paddingVertical: spacing.sm },
  count: { ...typography.small, textAlign: "right", color: colors.muted },
  evidence: { minHeight: 88, borderRadius: radii.lg, backgroundColor: colors.raisedSurface, padding: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.md },
  evidenceCopy: { flex: 1, gap: spacing.xs },
  caption: { ...typography.small, color: colors.muted },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  footer: { padding: spacing.md, gap: spacing.md, flexDirection: "row", backgroundColor: colors.surface },
  back: { flex: 1, minHeight: 48, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  disabled: { flex: 1, minHeight: 48, borderRadius: radii.sm, backgroundColor: colors.subduedFill, alignItems: "center", justifyContent: "center" },
  buttonText: { ...typography.label, color: colors.ink },
  disabledText: { ...typography.label, color: colors.muted },
});
