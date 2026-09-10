import { useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { AgentTask, SystemModel } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";

function DesignChoice({ client, task, selected, disabled, onSelect }: {
  client: AgentWorkspaceClient | null; task: AgentTask; selected: boolean; disabled: boolean; onSelect: () => void;
}) {
  const image = useCanvasImage(selected ? client : null, task, task.assets.find(asset => asset.kind === "design")?.id);
  return <Pressable accessibilityRole="button" accessibilityLabel={`${copy.selectDesign} · ${task.updatedAt}`} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={() => { onSelect(); if (image.error) image.retry(); }} style={[styles.work, selected && styles.selected]}>
    {image.preview ? <Image accessibilityLabel={copy.design} source={{ uri: image.preview.dataUri }} resizeMode="contain" style={styles.workImage} /> : <View style={styles.workImage}><Text style={styles.body}>{selected ? image.error ?? copy.imageLoading : copy.selectDesign}</Text></View>}
    <Text style={styles.title}>{copy.design} {selected ? `· ${copy.selected}` : ""}</Text>
  </Pressable>;
}

/** Settings and server-backed works stay below the original studio canvas. */
export function CanvasDisplayControls({ client, designs, selectedDesign, onSelectDesign, disabled, moreWorks, onCreate }: {
  client: AgentWorkspaceClient | null; designs: readonly AgentTask[]; selectedDesign: AgentTask | null; onSelectDesign: (id: string) => void;
  disabled: boolean; moreWorks?: () => void; onCreate: () => void;
}) {
  const [tab, setTab] = useState(0);
  return <><View accessibilityRole="tablist" style={styles.tabs}>{[copy.source, copy.favorites].map((name, index) => <Pressable key={name} accessibilityRole="tab" accessibilityState={{ selected: tab === index }} onPress={() => setTab(index)} style={[styles.tab, tab === index && styles.activeTab]}><Text style={[styles.title, tab === index && styles.activeText]}>{name}</Text></Pressable>)}</View>
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {tab === 1 ? <Text style={styles.body}>{copy.noFavorites}</Text> : <>
        {!designs.length ? <View style={styles.settings}><Text style={styles.body}>{copy.noDesign}</Text><Pressable accessibilityRole="button" onPress={onCreate} style={styles.choice}><Text style={styles.title}>{copy.create}</Text></Pressable></View> :
          <View style={styles.works}>{designs.map(task => <DesignChoice key={task.id} client={client} task={task} selected={selectedDesign?.id === task.id} disabled={disabled} onSelect={() => onSelectDesign(task.id)} />)}</View>}
        {moreWorks ? <Pressable accessibilityRole="button" onPress={moreWorks} style={styles.choice}><Text style={styles.body}>{copy.moreWorks}</Text></Pressable> : null}
      </>}
    </ScrollView></>;
}

export function CanvasModelSettings({ models, modelId, onSelectModel, scene, onScene, disabled, credits, moreModels }: {
  models: readonly SystemModel[]; modelId: string | null; onSelectModel: (id: string | null) => void;
  scene: string; onScene: (value: string) => void; disabled: boolean; credits?: number;
  moreModels?: () => void;
}) {
  return <View style={styles.settings}>
      <Text style={styles.title}>{copy.model}</Text>
      <View style={styles.choices}>{models.map(model => <Pressable accessibilityRole="button" accessibilityState={{ selected: modelId === model.id, disabled }} disabled={disabled} key={model.id} onPress={() => onSelectModel(model.id)} style={[styles.choice, modelId === model.id && styles.selected]}><Text style={styles.body}>{model.title}</Text></Pressable>)}
        <Pressable accessibilityRole="button" accessibilityState={{ selected: modelId === null, disabled }} disabled={disabled} onPress={() => onSelectModel(null)} style={[styles.choice, modelId === null && styles.selected]}><Text style={styles.body}>{copy.noModel}</Text></Pressable>
      </View>
      {moreModels ? <Pressable accessibilityRole="button" onPress={moreModels} style={styles.choice}><Text style={styles.body}>{copy.moreModels}</Text></Pressable> : null}
      <Text style={styles.title}>{copy.scene}</Text>
      <TextInput accessibilityLabel={copy.scene} value={scene} onChangeText={onScene} editable={!disabled} multiline maxLength={1000} placeholder={copy.scenePlaceholder} placeholderTextColor={colors.muted} style={styles.input} />
      {credits !== undefined ? <Text style={styles.body}>{copy.price(credits)}</Text> : null}
    </View>;
}
const styles = StyleSheet.create({
  scroll: { flex: 1 }, content: { gap: spacing.xs, paddingVertical: spacing.xs },
  tabs: { flexDirection: "row", backgroundColor: colors.surface, borderRadius: radii.pill, padding: spacing.xxs, marginTop: spacing.xs },
  tab: { flex: 1, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", borderRadius: radii.pill },
  activeTab: { backgroundColor: colors.ink }, activeText: { color: colors.inverse },
  settings: { borderRadius: radii.xl, backgroundColor: colors.surface, padding: spacing.sm, gap: spacing.xs },
  title: { ...typography.small, fontWeight: "800", color: colors.ink }, heading: { ...typography.heading, color: colors.ink },
  body: { ...typography.small, color: colors.secondaryInk }, choices: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  choice: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, justifyContent: "center", borderWidth: 1, borderColor: colors.line, borderRadius: radii.pill, backgroundColor: colors.surface },
  selected: { borderColor: colors.ink, borderWidth: 2 },
  input: { ...typography.small, color: colors.ink, textAlignVertical: "top", minHeight: 64, borderRadius: radii.md, padding: spacing.xs, borderWidth: 1, borderColor: colors.line },
  works: { gap: spacing.xs }, work: { borderRadius: radii.xl, backgroundColor: colors.surface, padding: spacing.sm, borderWidth: 1, borderColor: colors.line, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  workImage: { width: 80, height: 92, borderRadius: radii.md, backgroundColor: colors.softFill },
});
