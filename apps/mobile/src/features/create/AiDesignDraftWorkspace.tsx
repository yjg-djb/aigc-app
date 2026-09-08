import { useLayoutEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { normalizedAiTaskReference } from "./aiTaskPresentation.ts";
import { presentAiDesignDraft } from "./aiDesignDraftPresentation.ts";
import { useAiDesignDraft } from "./useAiDesignDraft.ts";
import { AiDesignSavedList } from "./AiDesignSavedList.tsx";
import type { CanvasDraftInput } from "./ConnectedCreateScreen.tsx";

const copy = zhCN.aiDraft;
type Editor = { readonly id: string | null; readonly version: number | null; readonly prompt: string; readonly dirty: boolean };

export function AiDesignDraftWorkspace({ binding, onBack, canvasDraft }: { readonly binding: string; readonly onBack: () => void; readonly canvasDraft?: CanvasDraftInput }) {
  const draft = useAiDesignDraft(binding), state = draft.state, view = presentAiDesignDraft(state);
  const [name, setName] = useState(canvasDraft?.name ?? ""), [productType, setProductType] = useState(canvasDraft?.productType ?? ""), [reference, setReference] = useState(""), [invalid, setInvalid] = useState(false);
  const [editor, setEditor] = useState<Editor>({ id: null, version: null, prompt: "", dirty: false });
  useLayoutEffect(() => {
    setEditor(previous => {
      if (previous.id !== state.sessionId || !previous.dirty || previous.prompt === view.prompt) {
        if (previous.id === state.sessionId && previous.version === view.version && previous.prompt === view.prompt && !previous.dirty) return previous;
        return { id: state.sessionId, version: view.version, prompt: view.prompt, dirty: false };
      }
      return previous;
    });
  }, [state.sessionId, view.version, view.prompt]);
  const localConflict = editor.dirty && editor.version !== view.version;
  const loadAuthority = () => setEditor({ id: state.sessionId, version: view.version, prompt: view.prompt, dirty: false });
  const open = () => { const id = normalizedAiTaskReference(reference); setInvalid(id === null); if (id) void draft.restore(id); };
  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.screen}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <Action label={copy.back} onPress={onBack} disabled={!view.canLeave} secondary />
      <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text><Text style={styles.body}>{copy.body}</Text>
      {view.busy ? <Text accessibilityLiveRegion="polite" style={styles.body}>{state.phase === "writing" ? copy.writing : copy.reading}</Text> : null}
      {state.failure ? <Text accessibilityRole="alert" style={styles.error}>{state.failure.message}</Text> : null}
      {state.pending ? <View accessibilityLiveRegion="polite" style={styles.card}>
        <Text style={styles.body}>{copy.pending}</Text>
        {view.canReadCreation ? <Action label={copy.readCreation} onPress={() => void draft.readUnconfirmedCreation()} /> : null}
        {view.canRetry ? <Action label={copy.retry} onPress={() => void draft.retryUnconfirmed()} /> : null}
        {view.canUseLatest ? <Action label={copy.latest} onPress={() => { if (draft.useLatestVersion()) loadAuthority(); }} secondary /> : null}
      </View> : null}
      {state.session ? <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.heading}>{view.title}</Text>
        <Text selectable style={styles.small}>{copy.sessionId} · {state.sessionId}</Text>
        <Text style={styles.small}>{copy.version} · {view.version}</Text>
        <Field label={copy.prompt} value={editor.id === state.sessionId ? editor.prompt : view.prompt} onChange={prompt => setEditor({ id: state.sessionId, version: editor.version, prompt, dirty: true })} disabled={!view.canSave} multiline maximum={5001} placeholder={copy.promptPlaceholder} />
        <Text style={styles.small}>{editor.prompt.length} / 5000</Text>
        {canvasDraft?.prompt.trim() ? <Action label={zhCN.createCanvas.useCanvasPrompt} disabled={!view.canSave || localConflict} onPress={() => setEditor({ id: state.sessionId, version: view.version, prompt: canvasDraft.prompt, dirty: true })} secondary /> : null}
        {localConflict ? <><Text accessibilityRole="alert" style={styles.body}>{copy.localConflict}</Text><Action label={copy.loadLatest} onPress={loadAuthority} disabled={view.busy || state.pending !== null} secondary /></> : null}
        {!view.canSave && !view.busy && !state.pending && state.phase === "ready" ? <Text style={styles.body}>{copy.readOnly}</Text> : null}
        {state.lastResolution === "using-latest-authority" ? <Text style={styles.body}>{copy.latestBody}</Text> : !editor.dirty && state.lastResolution !== null ? <Text style={styles.body}>{copy.saved}</Text> : null}
        <Action label={copy.save} onPress={() => void draft.saveIntent(editor.prompt)} disabled={!view.canSave || !editor.dirty || localConflict || !editor.prompt.trim() || editor.prompt.length > 5000} />
        <Action label={copy.refresh} onPress={() => void draft.refresh()} disabled={!view.canRefresh} secondary />
      </View> : !state.sessionId ? <>
        <AiDesignSavedList binding={binding} disabled={!view.canCreate} onOpen={id => void draft.restore(id)} />
        <View style={styles.card}><Text accessibilityRole="header" style={styles.heading}>{copy.createTitle}</Text>
          <Field label={copy.name} value={name} onChange={setName} disabled={!view.canCreate} maximum={161} />
          <Text style={styles.small}>{name.length} / 160</Text>
          <Field label={copy.productType} value={productType} onChange={setProductType} disabled={!view.canCreate} maximum={121} />
          <Text style={styles.small}>{productType.length} / 120</Text>
          <Action label={copy.create} onPress={() => void draft.createDraft({ template: { title: name, productType }, manufacturingProfile: {} })} disabled={!view.canCreate || !name.trim() || name.trim().length > 160 || !productType.trim() || productType.trim().length > 120} />
        </View>
        <View style={styles.card}><Text accessibilityRole="header" style={styles.heading}>{copy.restoreTitle}</Text>
          <Field label={copy.reference} value={reference} onChange={value => { setReference(value); setInvalid(false); }} disabled={!view.canCreate} maximum={64} />
          {invalid ? <Text accessibilityRole="alert" style={styles.error}>{copy.invalidReference}</Text> : null}
          <Action label={copy.restore} onPress={open} disabled={!view.canCreate || !reference.trim()} secondary />
        </View>
      </> : <Action label={copy.refresh} onPress={() => void draft.refresh()} disabled={!view.canRefresh} />}
      <Text style={styles.small}>{copy.localOnly}</Text>
    </ScrollView>
  </KeyboardAvoidingView>;
}

function Field({ label, value, onChange, disabled, maximum, multiline = false, placeholder }: { readonly label: string; readonly value: string; readonly onChange: (value: string) => void; readonly disabled: boolean; readonly maximum: number; readonly multiline?: boolean; readonly placeholder?: string }) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput accessibilityLabel={label} accessibilityState={{ disabled }} editable={!disabled} value={value} onChangeText={onChange} maxLength={maximum} multiline={multiline} placeholder={placeholder} placeholderTextColor={colors.quiet} autoCapitalize="none" autoCorrect={false} style={[styles.input, multiline && styles.multiline]} /></View>;
}
function Action({ label, onPress, disabled = false, secondary = false }: { readonly label: string; readonly onPress: () => void; readonly disabled?: boolean; readonly secondary?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.action, secondary && styles.secondary, disabled && styles.disabled, pressed && styles.pressed]}><Text style={[styles.actionText, secondary && styles.secondaryText]}>{label}</Text></Pressable>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas }, content: { padding: spacing.md, paddingBottom: spacing.xxl, gap: spacing.md },
  title: { ...typography.display, color: colors.ink }, heading: { ...typography.heading, color: colors.ink }, body: { ...typography.body, color: colors.muted },
  small: { ...typography.small, color: colors.muted }, label: { ...typography.label, color: colors.ink }, error: { ...typography.body, color: colors.rose },
  card: { padding: spacing.lg, gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radii.xl }, field: { gap: spacing.xs },
  input: { ...typography.body, color: colors.ink, minHeight: touchTargets.minimum, borderWidth: 1, borderColor: colors.strongLine, borderRadius: radii.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
  multiline: { minHeight: 144, textAlignVertical: "top" }, action: { minHeight: touchTargets.minimum, padding: spacing.sm, alignItems: "center", justifyContent: "center", backgroundColor: colors.ink, borderRadius: radii.pill },
  actionText: { ...typography.body, color: colors.inverse, fontWeight: "700", textAlign: "center" }, secondary: { backgroundColor: colors.softFill }, secondaryText: { color: colors.ink }, disabled: { opacity: 0.45 }, pressed: { opacity: 0.78 },
});
