import { useState } from "react";
import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import type { SystemModel } from "../../shared/ai/agentClient/types.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";
import { studioModelsCopy as copy } from "../../shared/messages/studioModels.ts";
import { studioModelPresets, studioModelThumbnails, studioScenePresets, systemModelGender } from "../../shared/studio/studioPresets.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import type { PersonalPhotoController } from "./usePersonalPhoto.ts";

type Props = {
  client?: AgentWorkspaceClient | null; models: readonly SystemModel[]; modelId: string | null;
  onSelectModel: (id: string | null) => void; scene: string; onScene: (value: string) => void; disabled: boolean;
  personal?: PersonalPhotoController; credits?: number; moreModels?: () => void;
};
export function CanvasModelSettings({ client = null, models, modelId, onSelectModel, scene, onScene, disabled, personal, moreModels }: Props) {
  const [gender, setGender] = useState<"all" | "female" | "male">("all");
  const [uploadOpen, setUploadOpen] = useState(false), [customOpen, setCustomOpen] = useState(false);
  const [sceneRowWidth, setSceneRowWidth] = useState(0);
  const large = useWindowDimensions().fontScale >= 1.6;
  const locked = disabled || personal?.busy === true;
  const visibleModels = models.filter(model => gender === "all" || systemModelGender(model.id) === gender);
  const currentScene = studioScenePresets.find(item => item.prompt === scene);
  // Explicit square sizes from the measured row: on device, a percentage width with aspectRatio inside a
  // flexBasis-0 card fell back to each portrait asset's own height (2026-10-27, iOS build 25).
  const sceneWidth = sceneRowWidth <= 0 ? 0 : large ? sceneRowWidth
    : Math.floor((sceneRowWidth - spacing.xs * (studioScenePresets.length - 1)) / studioScenePresets.length);
  const sceneSize = { width: sceneWidth, height: large ? Math.round(sceneWidth / 2) : sceneWidth };
  return <View style={styles.root}>
    <View style={styles.heading}><Text style={styles.title}>{copy.model}</Text>
      {personal ? <Pressable accessibilityRole="button" accessibilityLabel={copy.upload} disabled={locked} onPress={() => setUploadOpen(value => !value)} style={styles.upload}>
        <OutlineIcon name="user" size={20} /><Text style={styles.label}>{copy.upload}</Text>
      </Pressable> : null}
    </View>
    <View accessibilityRole="tablist" style={styles.filters}>{(["all", "female", "male"] as const).map(value =>
      <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: gender === value }} onPress={() => setGender(value)} style={[styles.filter, gender === value && styles.activeFilter]}>
        <Text style={[styles.label, gender === value && styles.activeLabel]}>{copy[value]}</Text>
      </Pressable>)}</View>
    <FlatList horizontal data={visibleModels} keyExtractor={model => model.id} initialNumToRender={4} windowSize={3} showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.rail} renderItem={({ item }) => <ModelCard model={item} client={client} selected={modelId === item.id} disabled={locked} large={large} onPress={() => onSelectModel(item.id)} />}
      ListEmptyComponent={<View style={styles.empty}><Text style={styles.body}>{copy.modelEmpty}</Text></View>} />
    {moreModels ? <Pressable accessibilityRole="button" onPress={moreModels} disabled={locked} style={styles.action}><Text style={styles.label}>{copy.moreModels}</Text></Pressable> : null}
    <View style={styles.secondaryRow}>
      <Pressable accessibilityRole="button" accessibilityState={{ selected: modelId === null, disabled: locked }} disabled={locked} onPress={() => onSelectModel(null)} style={[styles.option, modelId === null && styles.selected]}><Text style={styles.label}>{copy.noModel}</Text></Pressable>
      {personal?.photo && personal.usable ? <Pressable accessibilityRole="button" accessibilityState={{ selected: modelId === personal.photo.id, disabled: locked }} disabled={locked} onPress={personal.use} style={[styles.option, modelId === personal.photo.id && styles.selected]}>
        <OutlineIcon name="user" size={18} /><Text style={styles.label}>{copy.self}</Text>
      </Pressable> : null}
    </View>
    {personal && (uploadOpen || personal.photo || personal.error || personal.busy) ? <View style={styles.personal}>
      {personal.image.preview ? <Image accessibilityLabel={copy.self} onError={personal.image.onImageError} source={{ uri: personal.image.preview.dataUri }} resizeMode="contain" style={styles.selfImage} /> : null}
      {!personal.photo ? <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: personal.accepted, disabled: locked }} disabled={locked} onPress={() => personal.setAccepted(!personal.accepted)} style={styles.consent}>
        <View style={[styles.checkbox, personal.accepted && styles.activeFilter]}>{personal.accepted ? <OutlineIcon name="check" size={14} color={colors.inverse} /> : null}</View><Text style={[styles.body, styles.flex]}>{copy.consent}</Text>
      </Pressable> : null}
      {personal.busy ? <Text accessibilityLiveRegion="polite" style={styles.body}>{copy.uploading}</Text> : null}
      {personal.photo && copy[personal.photo.state] ? <Text accessibilityLiveRegion="polite" style={styles.body}>{copy[personal.photo.state]}</Text> : null}
      {personal.error || personal.image.error ? <Text accessibilityRole="alert" style={styles.body}>{personal.error || personal.image.error}</Text> : null}
      <View style={styles.secondaryRow}>
        {!personal.photo && !personal.hasPending ? <Pressable accessibilityRole="button" disabled={locked || !personal.accepted} onPress={() => { void personal.choose(); }} style={[styles.option, (locked || !personal.accepted) && styles.disabled]}><Text style={styles.label}>{copy.choose}</Text></Pressable> : null}
        {personal.error && !personal.deleting ? <Pressable accessibilityRole="button" disabled={locked} onPress={() => { void personal.retry(); }} style={styles.option}><Text style={styles.label}>{copy.retry}</Text></Pressable> : null}
        {personal.photo ? <Pressable accessibilityRole="button" disabled={locked} onPress={() => { if (modelId === personal.photo?.id) onSelectModel(models[0]?.id ?? null); void personal.remove(); }} style={styles.option}><OutlineIcon name="trash" size={18} /><Text style={styles.label}>{copy.remove}</Text></Pressable> : null}
        {personal.photo && !personal.usable && !personal.deleting ? <Pressable accessibilityRole="button" disabled={locked} onPress={() => { void personal.refresh(); }} style={styles.option}><Text style={styles.label}>{copy.refresh}</Text></Pressable> : null}
        {personal.image.error ? <Pressable accessibilityRole="button" disabled={locked} onPress={personal.image.retry} style={styles.option}><Text style={styles.label}>{copy.refresh}</Text></Pressable> : null}
      </View>
    </View> : null}
    <Text style={styles.title}>{copy.scene}</Text>
    <View onLayout={event => setSceneRowWidth(event.nativeEvent.layout.width)} style={[styles.scenes, large && styles.scenesLarge]}>{studioScenePresets.map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: scene === item.prompt, disabled: locked }} disabled={locked} onPress={() => { setCustomOpen(false); onScene(item.prompt); }} style={[styles.sceneCard, { width: sceneWidth }]}>
      <Image accessible={false} source={item.source} resizeMode="cover" style={sceneSize} /><Text style={styles.sceneTitle}>{item.title}</Text>
      <View pointerEvents="none" style={[styles.outline, scene === item.prompt && styles.selected]} />
    </Pressable>)}</View>
    <Pressable accessibilityRole="button" disabled={locked} onPress={() => setCustomOpen(value => !value)} style={styles.custom}><Text style={styles.body}>{copy.sceneCustom}</Text></Pressable>
    {customOpen || !currentScene ? <TextInput accessibilityLabel={copy.scene} value={scene} onChangeText={onScene} editable={!locked} multiline maxLength={1000} style={styles.input} /> : null}
  </View>;
}
function ModelCard({ model, client, selected, disabled, onPress, large }: { model: SystemModel; client: AgentWorkspaceClient | null; selected: boolean; disabled: boolean; onPress: () => void; large: boolean }) {
  const preset = studioModelPresets.find(item => item.id === model.id && item.title === model.title);
  const thumbnail = preset ? studioModelThumbnails[preset.id] : undefined;
  const image = useCanvasImage(thumbnail ? null : client, undefined, undefined, thumbnail ? undefined : model, true);
  return <View style={[styles.modelCard, large && styles.modelLarge]}>
    <Pressable accessibilityRole="button" accessibilityLabel={model.title} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress}>
      <View style={styles.modelImage}>{thumbnail || image.preview ? <Image source={thumbnail ?? { uri: image.preview!.dataUri }} onError={image.onImageError} resizeMode="contain" accessible={false} style={styles.fill} />
        : image.loading ? <ActivityIndicator accessibilityLabel={copy.modelLoading} /> : <OutlineIcon name="user" size={32} />}</View>
      <Text style={styles.modelTitle}>{model.title}</Text>
    </Pressable>
    <View pointerEvents="none" style={[styles.outline, selected && styles.selected]} />
    {image.error ? <Pressable accessibilityRole="button" accessibilityLabel={`${copy.retry} ${model.title}`} onPress={image.retry} style={styles.action}><Text style={styles.body}>{copy.modelError}</Text></Pressable> : null}
  </View>;
}
const styles = StyleSheet.create({
  root: { gap: spacing.sm, paddingVertical: spacing.sm }, heading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, flexWrap: "wrap" },
  title: { ...typography.heading, color: colors.ink }, label: { ...typography.label, color: colors.ink }, body: { ...typography.small, color: colors.muted },
  upload: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs }, filter: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radii.sm, backgroundColor: colors.raisedSurface, justifyContent: "center" },
  activeFilter: { backgroundColor: colors.ink }, activeLabel: { color: colors.inverse }, rail: { gap: spacing.sm, paddingVertical: spacing.xxs },
  modelCard: { width: 112, backgroundColor: colors.raisedSurface, borderRadius: radii.md, overflow: "hidden" }, modelLarge: { width: 176 },
  modelImage: { width: "100%", aspectRatio: 2 / 3, alignItems: "center", justifyContent: "center", backgroundColor: colors.softFill }, fill: { width: "100%", height: "100%" },
  modelTitle: { ...typography.label, color: colors.ink, textAlign: "center", padding: spacing.sm }, outline: { ...StyleSheet.absoluteFill, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line }, selected: { borderColor: colors.ink, borderWidth: 2 },
  secondaryRow: { flexDirection: "row", gap: spacing.xs, flexWrap: "wrap" }, option: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.line, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  personal: { padding: spacing.sm, borderRadius: radii.md, backgroundColor: colors.raisedSurface, gap: spacing.sm }, selfImage: { width: 100, height: 150, borderRadius: radii.sm },
  consent: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.xs }, flex: { flex: 1 }, checkbox: { width: 20, height: 20, borderRadius: radii.xs, borderWidth: 1, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  // One row of three equal square cards (large text: one per row); sizes come from the measured row width.
  scenes: { flexDirection: "row", gap: spacing.xs }, scenesLarge: { flexWrap: "wrap" },
  sceneCard: { borderRadius: radii.md, backgroundColor: colors.raisedSurface, overflow: "hidden" }, sceneTitle: { ...typography.label, color: colors.ink, textAlign: "center", paddingVertical: spacing.sm },
  custom: { minHeight: touchTargets.minimum, justifyContent: "center", alignSelf: "flex-start" }, input: { ...typography.input, color: colors.ink, textAlignVertical: "top", minHeight: 72, padding: spacing.sm, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line },
  action: { minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", padding: spacing.xs }, empty: { minHeight: 80, justifyContent: "center" }, disabled: { opacity: 0.4 },
});
