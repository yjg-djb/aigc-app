import { useState } from "react";
import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import type { SystemModel } from "../../shared/ai/agentClient/types.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";
import { studioModelsCopy as copy } from "../../shared/messages/studioModels.ts";
import { studioModelPresets, studioModelThumbnails, studioScenePresets, systemModelGender } from "../../shared/studio/studioPresets.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import type { PersonalPhotoController } from "./usePersonalPhoto.ts";

function modelCardDisplayTitle(title: string): string {
  return title === "数字人模特 · 灰衣正面" ? "经典灰衣" : title;
}

type Props = {
  client?: AgentWorkspaceClient | null; models: readonly SystemModel[]; modelId: string | null;
  onSelectModel: (id: string | null) => void; scene: string; onScene: (value: string) => void; disabled: boolean;
  personal?: PersonalPhotoController; credits?: number; moreModels?: () => void; sceneOnlyMode?: boolean;
};
export function CanvasModelSettings({ client = null, models, modelId, onSelectModel, scene, onScene, disabled, personal, moreModels, sceneOnlyMode = false }: Props) {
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
  const sceneSize = { width: sceneWidth, height: large ? Math.round(sceneWidth / 2) : Math.round(sceneWidth * 0.84) };
  const noModelSelected = modelId === null;

  return <View style={styles.root}>
    {!sceneOnlyMode ? <>
    <View style={styles.topControls}>
      <View accessibilityRole="tablist" style={styles.filterTrack}>
        {(["all", "female", "male"] as const).map(value => {
          const active = gender === value;
          return (
            <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: active }} onPress={() => setGender(value)}
              style={({ pressed }) => [styles.filterTab, active && styles.filterTabActive, pressed && styles.pressed]}>
              <Text style={[styles.filterText, active && styles.filterTextActive]}>{copy[value]}</Text>
            </Pressable>
          );
        })}
      </View>
      {personal ? (
        <Pressable accessibilityRole="button" accessibilityLabel={copy.upload} disabled={locked} onPress={() => setUploadOpen(value => !value)}
          style={({ pressed }) => [styles.uploadPill, pressed && styles.pressed, locked && styles.disabled]}>
          <OutlineIcon name="user" size={16} color={colors.ink} />
          <Text style={styles.uploadLabel}>{copy.upload}</Text>
        </Pressable>
      ) : null}
    </View>

    <FlatList horizontal data={visibleModels} keyExtractor={model => model.id} initialNumToRender={4} windowSize={3} showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.rail} renderItem={({ item }) => <ModelCard model={item} client={client} selected={modelId === item.id} disabled={locked} large={large} onPress={() => onSelectModel(item.id)} />}
      ListEmptyComponent={<View style={styles.empty}><Text style={styles.body}>{copy.modelEmpty}</Text></View>} />
    {moreModels ? <Pressable accessibilityRole="button" onPress={moreModels} disabled={locked} style={styles.action}><Text style={styles.label}>{copy.moreModels}</Text></Pressable> : null}

    {personal?.photo && personal.usable ? (
      <View style={styles.secondaryRow}>
        <Pressable accessibilityRole="button" accessibilityState={{ selected: modelId === personal.photo.id, disabled: locked }} disabled={locked} onPress={personal.use}
          style={({ pressed }) => [styles.option, modelId === personal.photo?.id && styles.optionSelected, pressed && styles.pressed]}>
          <OutlineIcon name="user" size={16} color={colors.ink} /><Text style={styles.label}>{copy.self}</Text>
        </Pressable>
      </View>
    ) : null}

    {personal && (uploadOpen || personal.photo || personal.error || personal.busy) ? <View style={styles.personal}>
      {personal.image.preview ? <Image accessibilityLabel={copy.self} onError={personal.image.onImageError} source={{ uri: personal.image.preview.dataUri }} resizeMode="contain" style={styles.selfImage} /> : null}
      {!personal.photo ? <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: personal.accepted, disabled: locked }} disabled={locked} onPress={() => personal.setAccepted(!personal.accepted)} style={styles.consent}>
        <View style={[styles.checkbox, personal.accepted && styles.checkboxChecked]}>{personal.accepted ? <OutlineIcon name="check" size={14} color={colors.inverse} /> : null}</View><Text style={[styles.body, styles.flex]}>{copy.consent}</Text>
      </Pressable> : null}
      {personal.busy ? <Text accessibilityLiveRegion="polite" style={styles.body}>{copy.uploading}</Text> : null}
      {personal.photo && copy[personal.photo.state] ? <Text accessibilityLiveRegion="polite" style={styles.body}>{copy[personal.photo.state]}</Text> : null}
      {personal.error || personal.image.error ? <Text accessibilityRole="alert" style={styles.body}>{personal.error || personal.image.error}</Text> : null}
      <View style={styles.secondaryRow}>
        {!personal.photo && !personal.hasPending ? <Pressable accessibilityRole="button" disabled={locked || !personal.accepted} onPress={() => { void personal.choose(); }} style={[styles.option, (locked || !personal.accepted) && styles.disabled]}><Text style={styles.label}>{copy.choose}</Text></Pressable> : null}
        {personal.error && !personal.deleting ? <Pressable accessibilityRole="button" disabled={locked || (personal.hasPending && !personal.accepted)} onPress={() => { void personal.retry(); }} style={styles.option}><Text style={styles.label}>{copy.retry}</Text></Pressable> : null}
        {personal.photo ? <Pressable accessibilityRole="button" disabled={locked} onPress={() => { if (modelId === personal.photo?.id) onSelectModel(models[0]?.id ?? null); void personal.remove(); }} style={styles.option}><OutlineIcon name="trash" size={18} /><Text style={styles.label}>{copy.remove}</Text></Pressable> : null}
        {personal.photo && !personal.usable && !personal.deleting ? <Pressable accessibilityRole="button" disabled={locked} onPress={() => { void personal.refresh(); }} style={styles.option}><Text style={styles.label}>{copy.refresh}</Text></Pressable> : null}
        {personal.image.error ? <Pressable accessibilityRole="button" disabled={locked} onPress={personal.image.retry} style={styles.option}><Text style={styles.label}>{copy.refresh}</Text></Pressable> : null}
      </View>
    </View> : null}
    </> : null}

    <View style={styles.sceneHeader}>
      <Text style={styles.sectionTitle}>{copy.scene}</Text>
      <View style={styles.sceneHeaderActions}>
        {!sceneOnlyMode ? <>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: noModelSelected, disabled: locked }} disabled={locked} onPress={() => onSelectModel(null)}
            style={({ pressed }) => [styles.inlineAction, pressed && styles.pressed]}>
            {noModelSelected ? <AppIcon name="check" size={12} color={colors.ink} /> : null}
            <Text style={[styles.inlineActionText, noModelSelected && styles.inlineActionActive]}>{copy.noModel}</Text>
          </Pressable>
          <View style={styles.inlineDivider} />
        </> : null}
        <Pressable accessibilityRole="button" accessibilityLabel={copy.sceneCustom} disabled={locked} onPress={() => setCustomOpen(value => !value)}
          style={({ pressed }) => [styles.inlineAction, pressed && styles.pressed]}>
          <AppIcon name="plus" size={11} color={(customOpen || !currentScene) ? colors.ink : colors.muted} />
          <Text style={[styles.inlineActionText, (customOpen || !currentScene) && styles.inlineActionActive]}>{copy.sceneCustom}</Text>
        </Pressable>
      </View>
    </View>

    <View onLayout={event => setSceneRowWidth(event.nativeEvent.layout.width)} style={[styles.scenes, large && styles.scenesLarge]}>{studioScenePresets.map(item => {
      const selected = scene === item.prompt;
      return (
        <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected, disabled: locked }} disabled={locked} onPress={() => { setCustomOpen(false); onScene(item.prompt); }} style={[styles.sceneCard, { width: sceneWidth }]}>
          <View style={styles.sceneImageWrap}>
            <Image accessible={false} source={item.source} resizeMode="cover" style={sceneSize} />
            {selected ? <View accessible={false} style={styles.checkBadge}><AppIcon name="check" size={10} color={colors.inverse} /></View> : null}
          </View>
          <Text numberOfLines={1} style={styles.sceneTitle}>{item.title}</Text>
          <View pointerEvents="none" style={[styles.outline, selected && styles.selected]} />
        </Pressable>
      );
    })}</View>

    {customOpen || !currentScene ? <TextInput accessibilityLabel={copy.scene} value={scene} onChangeText={onScene} editable={!locked} multiline maxLength={1000} style={styles.input} /> : null}
  </View>;
}
function ModelCard({ model, client, selected, disabled, onPress, large }: { model: SystemModel; client: AgentWorkspaceClient | null; selected: boolean; disabled: boolean; onPress: () => void; large: boolean }) {
  const preset = studioModelPresets.find(item => item.id === model.id && item.title === model.title);
  const thumbnail = preset ? studioModelThumbnails[preset.id] : undefined;
  const image = useCanvasImage(thumbnail ? null : client, undefined, undefined, thumbnail ? undefined : model, true);
  return <View style={[styles.modelCard, large && styles.modelLarge]}>
    <Pressable accessibilityRole="button" accessibilityLabel={model.title} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress}>
      <View style={styles.modelImage}>
        {thumbnail || image.preview ? <Image source={thumbnail ?? { uri: image.preview!.dataUri }} onError={image.onImageError} resizeMode="cover" accessible={false} style={styles.fill} />
          : image.loading ? <ActivityIndicator accessibilityLabel={copy.modelLoading} /> : <OutlineIcon name="user" size={32} />}
        {selected ? <View accessible={false} style={styles.checkBadge}><AppIcon name="check" size={10} color={colors.inverse} /></View> : null}
      </View>
      <View style={styles.modelTitleWrap}>
        <Text numberOfLines={large ? undefined : 1} style={styles.modelTitle}>{modelCardDisplayTitle(model.title)}</Text>
      </View>
    </Pressable>
    <View pointerEvents="none" style={[styles.outline, selected && styles.selected]} />
    {image.error ? <Pressable accessibilityRole="button" accessibilityLabel={`${copy.retry} ${model.title}`} onPress={image.retry} style={styles.action}><Text style={styles.body}>{copy.modelError}</Text></Pressable> : null}
  </View>;
}
const styles = StyleSheet.create({
  root: { gap: spacing.sm, paddingTop: spacing.xxs, paddingBottom: spacing.xs },
  topControls: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.xs, flexWrap: "wrap" },
  filterTrack: { flexDirection: "row", alignItems: "center", padding: 3, borderRadius: 12, backgroundColor: colors.softFill, gap: 2 },
  filterTab: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, paddingHorizontal: 12, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  filterTabActive: { backgroundColor: colors.surface, ...shadows.card },
  filterText: { ...typography.small, color: colors.muted, fontWeight: "700" },
  filterTextActive: { color: colors.ink, fontWeight: "800" },
  uploadPill: { minHeight: touchTargets.minimum, paddingHorizontal: 14, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.strongLine, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: 5 },
  uploadLabel: { ...typography.small, color: colors.ink, fontWeight: "700" },
  sectionTitle: { ...typography.heading, color: colors.ink },
  label: { ...typography.label, color: colors.ink },
  body: { ...typography.small, color: colors.muted },
  rail: { gap: spacing.xs, paddingVertical: 2 },
  modelCard: { width: 102, backgroundColor: colors.surface, borderRadius: radii.md, overflow: "hidden" },
  modelLarge: { width: 176 },
  modelImage: { width: "100%", aspectRatio: 2 / 3, alignItems: "center", justifyContent: "center", backgroundColor: colors.softFill, position: "relative" },
  fill: { width: "100%", height: "100%" },
  modelTitleWrap: { minHeight: 34, paddingHorizontal: spacing.xs, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  modelTitle: { ...typography.small, color: colors.ink, fontWeight: "700", textAlign: "center" },
  checkBadge: { position: "absolute", right: 6, top: 6, width: 18, height: 18, borderRadius: 9, backgroundColor: colors.ink, borderWidth: 1.5, borderColor: colors.surface, alignItems: "center", justifyContent: "center" },
  outline: { ...StyleSheet.absoluteFill, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  selected: { borderColor: colors.ink, borderWidth: 2 },
  secondaryRow: { flexDirection: "row", gap: spacing.xs, flexWrap: "wrap" },
  option: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.line, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  optionSelected: { borderColor: colors.ink, borderWidth: 2 },
  personal: { padding: spacing.sm, borderRadius: radii.md, backgroundColor: colors.raisedSurface, gap: spacing.sm },
  selfImage: { width: 100, height: 150, borderRadius: radii.sm },
  consent: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  flex: { flex: 1 },
  checkbox: { width: 20, height: 20, borderRadius: radii.xs, borderWidth: 1, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  checkboxChecked: { backgroundColor: colors.ink, borderColor: colors.ink },
  sceneHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.xs, flexWrap: "wrap", marginTop: spacing.xxs },
  sceneHeaderActions: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexWrap: "wrap" },
  inlineAction: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4, paddingHorizontal: spacing.xs },
  inlineActionText: { ...typography.small, color: colors.muted, fontWeight: "700" },
  inlineActionActive: { color: colors.ink, fontWeight: "800" },
  inlineDivider: { width: 1, height: 12, backgroundColor: colors.strongLine },
  // One row of three equal cards (large text: one per row); sizes come from the measured row width.
  scenes: { flexDirection: "row", gap: spacing.xs },
  scenesLarge: { flexWrap: "wrap" },
  sceneCard: { borderRadius: radii.md, backgroundColor: colors.surface, overflow: "hidden" },
  sceneImageWrap: { position: "relative" },
  sceneTitle: { ...typography.small, color: colors.ink, fontWeight: "700", textAlign: "center", paddingVertical: spacing.xs, paddingHorizontal: 4 },
  input: { ...typography.input, color: colors.ink, textAlignVertical: "top", minHeight: 72, padding: spacing.sm, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line },
  action: { minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", padding: spacing.xs },
  empty: { minHeight: 80, justifyContent: "center" },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.68 },
});
