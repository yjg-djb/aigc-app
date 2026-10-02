import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text } from "react-native";
import type { AgentTask } from "../../shared/ai/agentClient/index.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { savedWorkGestures } from "./savedWorkGestures.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";

export function sceneWorks(history: readonly AgentTask[]) {
  return history.filter(task => task.agent === "creative" && task.state === "completed" && task.design
    && task.assets.some(asset => asset.kind === "design" && Date.parse(asset.expiresAt) > Date.now()));
}
function SceneWork({ client, task, selected, disabled, onSelect, onManageWork }: { client: AgentWorkspaceClient | null; task: AgentTask;
  selected: boolean; disabled: boolean; onSelect: () => void; onManageWork?: (id: string, title: string) => void }) {
  const asset = task.assets.find(value => value.kind === "design"), image = useCanvasImage(client, task, asset?.id);
  const label = copy.sceneWork(new Date(task.updatedAt).toLocaleString());
  return <Pressable accessibilityRole="button" {...savedWorkGestures(!disabled && onManageWork ? () => onManageWork(task.id, label) : undefined)} accessibilityLabel={`${copy.sceneChoose} · ${label}`}
    accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onSelect}
    style={({ pressed }) => [styles.card, selected && styles.selected, pressed && { opacity: 0.72 }]}>
    {image.preview ? <Image accessibilityLabel={label} source={{ uri: image.preview.dataUri }} onError={image.onImageError} style={styles.image} resizeMode="contain" />
      : image.loading ? <ActivityIndicator /> : image.error ? <Pressable accessibilityRole="button" accessibilityLabel={`${copy.retryImage} · ${label}`}
        onPress={event => { event.stopPropagation(); image.retry(); }} style={styles.action}><Text style={styles.body}>{copy.retryImage}</Text></Pressable> : <Text style={styles.body}>{copy.imageLoading}</Text>}
    <Text style={styles.body}>{label}</Text><Text style={styles.body}>{selected ? copy.selected : copy.sceneChoose}</Text>
  </Pressable>;
}
/** Uses completed design tasks, not garment-slot metadata: a ring can be a scene source. */
export function StudioSceneSources({ client, works, selectedId, disabled, loading, onSelect, onManageWork, onCreate, onMore, onRetry }: {
  client: AgentWorkspaceClient | null; works: readonly AgentTask[]; selectedId?: string; disabled: boolean; loading: boolean;
  onManageWork?: (id: string, title: string) => void;
  onSelect: (task: AgentTask) => void; onCreate: () => void; onMore?: () => void; onRetry: () => void;
}) {
  return <FlatList style={styles.list} contentContainerStyle={styles.content} data={works} keyExtractor={task => task.id}
    ListHeaderComponent={<Text style={styles.body}>{copy.sceneWorks}</Text>}
    renderItem={({ item }) => <SceneWork client={client} task={item} selected={item.id === selectedId} disabled={disabled} onManageWork={onManageWork} onSelect={() => onSelect(item)} />}
    ListEmptyComponent={loading ? <ActivityIndicator /> : <Pressable accessibilityRole="button" onPress={client ? onCreate : onRetry} style={styles.action}>
      <Text style={styles.body}>{client ? copy.noDesign : copy.retryRead}</Text></Pressable>}
    ListFooterComponent={onMore ? <Pressable accessibilityRole="button" disabled={disabled} onPress={onMore} style={styles.action}><Text style={styles.body}>{copy.moreWorks}</Text></Pressable> : null} />;
}
const styles = StyleSheet.create({
  list: { flex: 1 }, content: { padding: spacing.sm, gap: spacing.sm }, body: { ...typography.body, color: colors.ink },
  card: { padding: spacing.sm, gap: spacing.xs, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  selected: { borderColor: colors.ink }, image: { width: "100%", height: 150 },
  action: { minHeight: touchTargets.minimum, justifyContent: "center", padding: spacing.sm },
});
