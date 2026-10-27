import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, View } from "react-native";
import type { AgentTask } from "../../shared/ai/agentClient/index.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { AppIcon } from "../../shared/ui/AppIcon";
import { studioProductCopy } from "../../shared/messages/studioProducts.ts";
import { savedWorkGestures } from "./savedWorkGestures.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";

import { useStudioWorkProduct } from "./useStudioWorkProduct.ts";
import { StudioProductInformation } from "./StudioProductInformation.tsx";
import { formatMoneyMinor } from "../../shared/commerce/money.ts";

export function sceneWorks(history: readonly AgentTask[]) {
  return history.filter(task => task.agent === "creative" && task.state === "completed" && task.design
    && task.assets.some(asset => asset.kind === "design" && Date.parse(asset.expiresAt) > Date.now()));
}
function SceneWork({ client, task, selected, disabled, onSelect, onOpen, onManageWork }: { client: AgentWorkspaceClient | null; task: AgentTask;
  selected: boolean; disabled: boolean; onSelect: () => void; onOpen?: () => void; onManageWork?: (id: string, title: string) => void }) {
  const asset = task.assets.find(value => value.kind === "design"), image = useCanvasImage(client, task, asset?.id);
  const product = useStudioWorkProduct(client, task.id);
  const label = product.name ?? copy.sceneWork(new Date(task.updatedAt).toLocaleString());
  return <View style={[styles.card, selected && styles.selected]}><Pressable accessibilityRole="button" {...savedWorkGestures(!disabled && onManageWork ? () => onManageWork(task.id, label) : undefined)} accessibilityLabel={studioProductCopy.view(label)}
    accessibilityState={{ selected, disabled }} disabled={disabled || !onOpen} onPress={onOpen}
    style={({ pressed }) => pressed && { opacity: 0.72 }}>
    {image.preview ? <Image accessibilityLabel={label} source={{ uri: image.preview.dataUri }} onError={image.onImageError} style={styles.image} resizeMode="contain" />
      : image.loading ? <ActivityIndicator /> : image.error ? <Pressable accessibilityRole="button" accessibilityLabel={`${copy.retryImage} · ${label}`}
        onPress={event => { event.stopPropagation(); image.retry(); }} style={styles.action}><Text style={styles.body}>{copy.retryImage}</Text></Pressable> : <Text style={styles.body}>{copy.imageLoading}</Text>}
    <StudioProductInformation title={label} storeName={product.storeName} price={product.priceMinor !== undefined ? formatMoneyMinor(product.priceMinor) : undefined}
      loading={product.loading} error={product.error || product.priceError} onRetry={product.retry} />
  </Pressable><Pressable accessibilityRole="checkbox" accessibilityLabel={studioProductCopy.select(label)} accessibilityState={{ checked: selected, disabled }}
    disabled={disabled} onPress={onSelect} style={styles.select}><AppIcon name={selected ? "check" : "plus"} size={20} color={colors.ink} /></Pressable></View>;
}
/** Uses completed design tasks, not garment-slot metadata: a ring can be a scene source. */
export function StudioSceneSources({ client, works, selectedId, disabled, loading, onSelect, onOpen, onManageWork, onCreate, onMore, onRetry }: {
  client: AgentWorkspaceClient | null; works: readonly AgentTask[]; selectedId?: string; disabled: boolean; loading: boolean;
  onManageWork?: (id: string, title: string) => void;
  onOpen?: (task: AgentTask) => void;
  onSelect: (task: AgentTask) => void; onCreate: () => void; onMore?: () => void; onRetry: () => void;
}) {
  return <FlatList style={styles.list} contentContainerStyle={styles.content} data={works} keyExtractor={task => task.id}
    ListHeaderComponent={<Text style={styles.body}>{copy.sceneWorks}</Text>}
    renderItem={({ item }) => <SceneWork client={client} task={item} selected={item.id === selectedId} disabled={disabled} onManageWork={onManageWork} onSelect={() => onSelect(item)} onOpen={onOpen ? () => onOpen(item) : undefined} />}
    ListEmptyComponent={loading ? <ActivityIndicator /> : <Pressable accessibilityRole="button" onPress={client ? onCreate : onRetry} style={styles.action}>
      <Text style={styles.body}>{client ? copy.noDesign : copy.retryRead}</Text></Pressable>}
    ListFooterComponent={onMore ? <Pressable accessibilityRole="button" disabled={disabled} onPress={onMore} style={styles.action}><Text style={styles.body}>{copy.moreWorks}</Text></Pressable> : null} />;
}
const styles = StyleSheet.create({
  list: { flex: 1 }, content: { padding: spacing.sm, gap: spacing.sm }, body: { ...typography.body, color: colors.ink },
  card: { padding: spacing.sm, gap: spacing.xs, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  label: { ...typography.body, color: colors.ink, minHeight: touchTargets.minimum, paddingRight: touchTargets.minimum },
  select: { position: "absolute", right: spacing.xs, bottom: spacing.xs, minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  selected: { borderColor: colors.ink }, image: { width: "100%", height: 150 },
  action: { minHeight: touchTargets.minimum, justifyContent: "center", padding: spacing.sm },
});
