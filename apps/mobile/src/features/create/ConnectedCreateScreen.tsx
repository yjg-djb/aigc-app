import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { normalizedAiTaskReference, presentAiTask, resolveAiTaskSession } from "./aiTaskPresentation.ts";
import { useAiTaskRecovery } from "./useAiTaskRecovery.ts";
import { AiDesignDraftWorkspace } from "./AiDesignDraftWorkspace.tsx";
import { AiPrivateResultPanel } from "./AiPrivateResultPanel.tsx";
import { privateResultContentPath } from "../../shared/ai/aiPrivateResultController.ts";

const copy = zhCN.aiWorkspace;

export type CanvasDraftInput = { readonly name: string; readonly productType: string; readonly prompt: string };

export function ConnectedCreateScreen({ onOpenAccount, onBack, canvasDraft }: { readonly onOpenAccount: () => void; readonly onBack?: () => void; readonly canvasDraft?: CanvasDraftInput }) {
  const session = useMobileSession();
  const boundary = resolveAiTaskSession(session);
  const configured = mobileApiConfiguration.status === "configured";
  const [draftBinding, setDraftBinding] = useState<string | null>(null);
  if (draftBinding !== null && draftBinding !== boundary.binding) setDraftBinding(null);
  const draftOpen = configured && boundary.binding !== null && draftBinding === boundary.binding;
  // Opening the workspace hides the task view without discarding its authoritative reference.
  const tasks = useAiTaskRecovery(configured ? boundary.binding : null, !draftOpen);
  const [form, setForm] = useState<{ binding: string | null; input: string; invalid: boolean }>({ binding: null, input: "", invalid: false });
  const input = form.binding === boundary.binding ? form.input : "";
  const invalid = form.binding === boundary.binding && form.invalid;
  const presentation = presentAiTask(tasks.state);
  const openTask = () => {
    const reference = normalizedAiTaskReference(input);
    setForm({ binding: boundary.binding, input, invalid: reference === null });
    if (reference) tasks.openTask(reference);
  };
  const openDraft = () => { setDraftBinding(boundary.binding); };
  if (draftOpen && boundary.binding) {
    return <AiDesignDraftWorkspace key={boundary.binding} binding={boundary.binding} canvasDraft={canvasDraft} onBack={() => setDraftBinding(null)} />;
  }

  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.screen}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      {onBack ? <Action label={zhCN.createCanvas.back} onPress={onBack} secondary /> : null}
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
        <Text style={styles.body}>{copy.subtitle}</Text>
      </View>
      {!tasks.state.generationId ? <AvailabilityNotice /> : null}

      {!configured ? <View accessibilityRole="alert" style={styles.card}><Text style={styles.cardTitle}>{copy.configurationTitle}</Text><Text style={styles.body}>{copy.configurationBody}</Text></View>
        : boundary.status !== "ready" ? <View accessibilityLiveRegion="polite" style={styles.card}>
          <Text style={styles.cardTitle}>{boundary.title}</Text><Text style={styles.body}>{boundary.body}</Text>
          {boundary.action ? <Action label={boundary.action === "account" && session.status === "signed-out" ? copy.signIn : boundary.action === "verify" ? copy.verify : copy.openAccount} onPress={boundary.action === "verify" ? () => void session.verify() : onOpenAccount} /> : null}
        </View>
          : <>
            {!tasks.state.generationId ? <Action label={zhCN.aiDraft.open} onPress={openDraft} secondary /> : null}
            {tasks.state.generationId ? <View accessibilityLiveRegion="polite" style={styles.card}>
              <Text style={styles.label}>{copy.statusLabel}</Text>
              <Text accessibilityRole="header" style={styles.taskTitle}>{presentation.title}</Text>
              <Text style={styles.body}>{presentation.body}</Text>
              {presentation.activity ? <Text style={styles.activity}>{presentation.activity}</Text> : null}
              {presentation.pauseBody ? <Text style={styles.body}>{presentation.pauseBody}</Text> : null}
              {presentation.failure ? <View accessibilityRole="alert" style={styles.errorBlock}>
                <Text style={styles.errorText}>{presentation.failure.message}</Text>
              </View> : null}
              <View style={styles.actions}>
                <Action label={copy.readAgain} onPress={tasks.resume} disabled={presentation.reading} />
                {presentation.observing || presentation.reading ? <Action label={copy.pause} onPress={tasks.pause} secondary /> : null}
              </View>
            </View> : null}
            {boundary.binding && session.account?.profile.accountStatus === "active" && tasks.state.phase === "terminal" && tasks.state.job?.status === "succeeded" && tasks.state.job.imageUrl === privateResultContentPath(tasks.state.job.id)
              ? <AiPrivateResultPanel key={`${boundary.binding}:${tasks.state.job.id}`} binding={boundary.binding} generationId={tasks.state.job.id} /> : null}
            <View style={styles.card}>
              <Text accessibilityRole="header" style={styles.cardTitle}>{copy.taskTitle}</Text>
              <Text style={styles.body}>{copy.taskBody}</Text>
              {!tasks.state.generationId ? <>
                <Text style={styles.label}>{copy.taskId}</Text>
                <TextInput accessibilityLabel={copy.taskId} autoCapitalize="none" autoCorrect={false} maxLength={64} value={input} onChangeText={value => setForm({ binding: boundary.binding, input: value, invalid: false })} onSubmitEditing={openTask} placeholder={copy.taskPlaceholder} placeholderTextColor={colors.quiet} returnKeyType="search" style={styles.input} />
                {invalid ? <Text accessibilityRole="alert" style={styles.errorText}>{copy.taskInvalid}</Text> : null}
                <Action label={copy.openTask} onPress={openTask} disabled={!input.trim()} />
              </> : <>
                <Text accessibilityLabel={`${copy.taskLabel} ${tasks.state.generationId}`} style={styles.reference}>{copy.taskLabel} · {tasks.state.generationId.slice(0, 8)}…{tasks.state.generationId.slice(-8)}</Text>
                <Action label={copy.anotherTask} onPress={() => { tasks.clear(); setForm({ binding: boundary.binding, input: "", invalid: false }); }} secondary />
              </>}
            </View>
            {tasks.state.generationId ? <Action label={zhCN.aiDraft.open} onPress={openDraft} secondary /> : null}
          </>}
      {tasks.state.generationId ? <AvailabilityNotice /> : null}
    </ScrollView>
  </KeyboardAvoidingView>;
}

function AvailabilityNotice() {
  return <View style={styles.availability}><Text style={styles.eyebrow}>AI</Text><Text style={styles.cardTitle}>{copy.creationTitle}</Text><Text style={styles.body}>{copy.creationBody}</Text></View>;
}

function Action({ label, onPress, disabled = false, secondary = false }: { readonly label: string; readonly onPress: () => void; readonly disabled?: boolean; readonly secondary?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.action, secondary && styles.secondaryAction, disabled && styles.disabled, pressed && styles.pressed]}><Text style={[styles.actionText, secondary && styles.secondaryActionText]}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.md, paddingBottom: spacing.xxl, gap: spacing.md },
  heading: { paddingVertical: spacing.sm, gap: spacing.xs },
  title: { ...typography.display, color: colors.ink },
  body: { ...typography.body, color: colors.muted },
  availability: { padding: spacing.lg, gap: spacing.sm, backgroundColor: colors.raisedSurface, borderRadius: radii.xl, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine },
  eyebrow: { ...typography.label, color: colors.teal },
  card: { padding: spacing.lg, gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radii.xl },
  cardTitle: { ...typography.heading, color: colors.ink },
  taskTitle: { ...typography.title, color: colors.ink },
  label: { ...typography.label, color: colors.muted },
  input: { ...typography.body, color: colors.ink, minHeight: touchTargets.minimum, borderWidth: 1, borderColor: colors.strongLine, borderRadius: radii.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
  reference: { ...typography.small, color: colors.secondaryInk, flexShrink: 1 },
  activity: { ...typography.label, color: colors.teal },
  errorBlock: { padding: spacing.sm, borderRadius: radii.sm, backgroundColor: colors.roseSoft, gap: spacing.xs },
  errorText: { ...typography.body, color: colors.rose },
  actions: { gap: spacing.sm },
  action: { minHeight: touchTargets.minimum, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, justifyContent: "center", alignItems: "center", borderRadius: radii.pill, backgroundColor: colors.ink },
  actionText: { ...typography.body, color: colors.inverse, fontWeight: "700", textAlign: "center" },
  secondaryAction: { backgroundColor: colors.softFill },
  secondaryActionText: { color: colors.ink },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.78 },
});
