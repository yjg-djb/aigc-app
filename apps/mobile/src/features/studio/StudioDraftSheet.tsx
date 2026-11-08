import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, View } from "react-native";
import type { AgentTask } from "../../shared/ai/agentClient";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace";
import { useCanvasImage } from "../agents/useCanvasImage";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { studioDraftCopy as copy } from "../../shared/messages/studioDrafts";
import { aiCanvasCopy } from "../../shared/messages/aiCanvas.ts";
import { useStudioDrafts } from "./useStudioDrafts";

function DraftRow({ client, task, disabled, onOpen }: { client: AgentWorkspaceClient | null; task: AgentTask; disabled: boolean; onOpen: () => void }) {
  const asset = task.assets[0], image = useCanvasImage(client, task, asset?.id);
  const inProgress = ["queued", "processing", "delivering", "needs_review"].includes(task.state);
  const available = task.state === "completed" && !!asset || inProgress;
  const title = task.tryOn?.scene || (asset?.kind === "scene" ? copy.scene : copy.result);
  return <View style={styles.row}>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.openWork(title)} disabled={disabled || !available}
      accessibilityState={{ disabled: disabled || !available }} onPress={onOpen} style={({ pressed }) => [styles.card, (pressed || !available) && styles.dimmed]}>
      {image.preview ? <Image source={{ uri: image.preview.dataUri }} onError={image.onImageError} resizeMode="cover" style={styles.image} />
        : <View style={styles.image}>{image.loading ? <ActivityIndicator color={colors.muted} /> : <OutlineIcon name="draft" />}</View>}
      <View style={styles.body}><Text style={styles.title}>{title}</Text><Text style={styles.meta}>{new Date(task.updatedAt).toLocaleString("zh-CN")}</Text>
        {inProgress ? <Text style={styles.meta}>{task.state === "needs_review" ? aiCanvasCopy.needs_review : copy.generating}</Text> : !available ? <Text style={styles.meta}>{copy.unavailable}</Text> : null}</View>
    </Pressable>
    {available && image.error ? <Pressable accessibilityRole="button" accessibilityLabel={`${copy.retry} · ${title}`} onPress={image.retry} style={styles.action}><Text style={styles.meta}>{copy.retry}</Text></Pressable> : null}
  </View>;
}

export function StudioDraftSheet({ client, visible, disabled, localPreview, onClose, onOpen, onOpenAccount, loading = false, readError, onRetry }: {
  client: AgentWorkspaceClient | null; visible: boolean; disabled: boolean; localPreview: boolean;
  loading?: boolean; readError?: string | null; onRetry: () => void;
  onClose: () => void; onOpen: (task: AgentTask) => void; onOpenAccount: () => void;
}) {
  return <ConsumerSheet title={copy.open} visible={visible} onClose={onClose}>
    {visible ? <DraftList loading={loading} readError={readError} onRetry={onRetry} client={client} disabled={disabled} localPreview={localPreview} onOpen={onOpen} onOpenAccount={onOpenAccount} /> : null}
  </ConsumerSheet>;
}
function DraftList({ client, disabled, localPreview, onOpen, onOpenAccount, loading, readError, onRetry }: Omit<Parameters<typeof StudioDraftSheet>[0], "visible" | "onClose">) {
  const drafts = useStudioDrafts(localPreview ? null : client);
  return <FlatList data={drafts.items} keyExtractor={item => item.id} contentContainerStyle={styles.list}
    renderItem={({ item }) => <DraftRow client={client} task={item} disabled={disabled} onOpen={() => onOpen(item)} />}
    ListEmptyComponent={!drafts.loading && !drafts.error && !loading && !readError ? <View style={styles.empty}><OutlineIcon name="draft" size={32} />
      <Text style={styles.meta}>{localPreview ? copy.previewOnly : client ? copy.empty : copy.signIn}</Text>
      {!localPreview && !client ? <Pressable accessibilityRole="button" onPress={onOpenAccount} style={styles.action}><Text style={styles.title}>{copy.signIn}</Text></Pressable> : null}</View> : null}
    ListFooterComponent={<View>{drafts.loading || loading ? <ActivityIndicator accessibilityLabel={copy.loading} color={colors.ink} /> : drafts.error || readError ? <View>
      <Text accessibilityLiveRegion="polite" style={styles.meta}>{drafts.error ?? readError}</Text><Pressable accessibilityRole="button" onPress={drafts.error ? drafts.retry : onRetry} style={styles.action}><Text style={styles.title}>{copy.retry}</Text></Pressable>
    </View> : drafts.nextAfter ? <Pressable accessibilityRole="button" onPress={drafts.more} style={styles.action}><Text style={styles.title}>{copy.more}</Text></Pressable> : null}</View>} />;
}
const styles = StyleSheet.create({
  list: { padding: spacing.md, gap: spacing.sm }, row: { borderRadius: radii.md, backgroundColor: colors.raisedSurface },
  card: { flexDirection: "row", alignItems: "center", padding: spacing.sm, gap: spacing.sm },
  image: { width: 72, height: 88, borderRadius: radii.sm, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  body: { flex: 1, minWidth: 0 }, title: { ...typography.label, color: colors.ink }, meta: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  action: { minHeight: touchTargets.minimum, padding: spacing.sm, alignItems: "center", justifyContent: "center" },
  empty: { alignItems: "center", padding: spacing.lg }, dimmed: { opacity: 0.55 },
});
