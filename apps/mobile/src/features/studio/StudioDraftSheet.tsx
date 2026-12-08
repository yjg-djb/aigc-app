import { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, View } from "react-native";
import type { AgentTask } from "../../shared/ai/agentClient";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace";
import { useCanvasImage } from "../agents/useCanvasImage";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet";
import { AppIcon } from "../../shared/ui/AppIcon";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { studioDraftCopy as copy } from "../../shared/messages/studioDrafts";
import { aiCanvasCopy } from "../../shared/messages/aiCanvas.ts";
import { draftTime } from "../create/draftTime.ts";
import { useStudioDrafts } from "./useStudioDrafts";

function isTaskAvailable(task: AgentTask): boolean {
  const inProgress = ["queued", "processing", "delivering", "needs_review"].includes(task.state);
  return (task.state === "completed" && Boolean(task.assets[0])) || inProgress;
}

function DraftRow({ client, task, disabled, onOpen }: { client: AgentWorkspaceClient | null; task: AgentTask; disabled: boolean; onOpen: () => void }) {
  const asset = task.assets[0], image = useCanvasImage(client, task, asset?.id);
  const inProgress = ["queued", "processing", "delivering", "needs_review"].includes(task.state);
  const available = task.state === "completed" && !!asset || inProgress;
  const title = task.tryOn?.scene || (asset?.kind === "scene" ? copy.scene : copy.result);
  const formattedTime = draftTime(task.updatedAt) || new Date(task.updatedAt).toLocaleDateString("zh-CN");
  const statusLabel = inProgress ? (task.state === "needs_review" ? aiCanvasCopy.needs_review : copy.generating) : copy.readyBadge;
  return <View style={styles.row}>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.openWork(title)} disabled={disabled || !available}
      accessibilityState={{ disabled: disabled || !available }} onPress={onOpen} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      {image.preview ? <Image source={{ uri: image.preview.dataUri }} onError={image.onImageError} resizeMode="cover" style={styles.image} />
        : <View style={styles.image}>{image.loading ? <ActivityIndicator color={colors.muted} /> : <OutlineIcon name="draft" size={22} color={colors.muted} />}</View>}
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text numberOfLines={2} style={styles.title}>{title}</Text>
        </View>
        <View style={styles.metaRow}>
          <View style={[styles.badge, inProgress ? styles.badgeProgress : styles.badgeReady]}>
            <Text style={[styles.badgeText, inProgress ? styles.badgeProgressText : styles.badgeReadyText]}>{statusLabel}</Text>
          </View>
          <Text style={styles.meta}>{formattedTime}</Text>
        </View>
      </View>
      <AppIcon name="chevron-right" size={16} color={colors.signal} />
    </Pressable>
    {available && image.error ? <Pressable accessibilityRole="button" accessibilityLabel={`${copy.retry} · ${title}`} onPress={image.retry} style={styles.retryInline}><Text style={styles.retryInlineText}>{copy.retry}</Text></Pressable> : null}
  </View>;
}

function ExpiredDraftRow({ task }: { task: AgentTask }) {
  const asset = task.assets[0];
  const title = task.tryOn?.scene || (asset?.kind === "scene" ? copy.scene : copy.result);
  const formattedTime = draftTime(task.updatedAt) || new Date(task.updatedAt).toLocaleDateString("zh-CN");
  return <View style={styles.expiredRow}>
    <View style={styles.expiredThumb}><OutlineIcon name="draft" size={18} color={colors.signal} /></View>
    <View style={styles.body}>
      <Text numberOfLines={1} style={styles.expiredTitle}>{title}</Text>
      <Text style={styles.expiredMeta}>{formattedTime} · {copy.unavailable}</Text>
    </View>
    <View style={styles.badgeExpired}><Text style={styles.badgeExpiredText}>{copy.expiredBadge}</Text></View>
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
  const [showExpired, setShowExpired] = useState(false);
  const { availableItems, expiredItems } = useMemo(() => {
    const available: AgentTask[] = [], expired: AgentTask[] = [];
    for (const item of drafts.items) {
      if (isTaskAvailable(item)) available.push(item);
      else expired.push(item);
    }
    return { availableItems: available, expiredItems: expired };
  }, [drafts.items]);

  const showEmpty = !drafts.loading && !drafts.error && !loading && !readError && availableItems.length === 0;
  return <FlatList data={availableItems} keyExtractor={item => item.id} contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}
    renderItem={({ item }) => <DraftRow client={client} task={item} disabled={disabled} onOpen={() => onOpen(item)} />}
    ListEmptyComponent={showEmpty ? (
      expiredItems.length > 0 ? (
        <View style={styles.empty}>
          <View style={styles.emptyIcon}><OutlineIcon name="draft" size={26} color={colors.muted} /></View>
          <Text style={styles.emptyHeading}>{copy.noAvailable}</Text>
          <Text style={styles.emptyHint}>{copy.noAvailableHint}</Text>
        </View>
      ) : (
        <View style={styles.empty}>
          <View style={styles.emptyIcon}><OutlineIcon name="draft" size={26} color={colors.muted} /></View>
          <Text style={styles.emptyHint}>{localPreview ? copy.previewOnly : client ? copy.empty : copy.signIn}</Text>
          {!localPreview && !client ? <Pressable accessibilityRole="button" onPress={onOpenAccount} style={styles.actionButton}><Text style={styles.actionButtonText}>{copy.signIn}</Text></Pressable> : null}
        </View>
      )
    ) : null}
    ListFooterComponent={<View style={styles.footer}>
      {expiredItems.length > 0 ? (
        <View style={styles.expiredSection}>
          <Pressable accessibilityRole="button" accessibilityLabel={copy.expiredToggle(expiredItems.length, showExpired)} accessibilityState={{ expanded: showExpired }} onPress={() => setShowExpired(current => !current)}
            style={({ pressed }) => [styles.expiredToggle, pressed && styles.pressed]}>
            <Text style={styles.expiredToggleText}>{copy.expiredToggle(expiredItems.length, showExpired)}</Text>
            <Text accessible={false} style={styles.expiredToggleChevron}>{showExpired ? "▴" : "▾"}</Text>
          </Pressable>
          {showExpired ? <View style={styles.expiredList}>{expiredItems.map(item => <ExpiredDraftRow key={item.id} task={item} />)}</View> : null}
        </View>
      ) : null}
      {drafts.loading || loading ? <ActivityIndicator accessibilityLabel={copy.loading} color={colors.ink} style={styles.spinner} />
        : drafts.error || readError ? (
          <View style={styles.errorBox}>
            <Text accessibilityLiveRegion="polite" style={styles.errorText}>{drafts.error ?? readError}</Text>
            <Pressable accessibilityRole="button" onPress={drafts.error ? drafts.retry : onRetry} style={styles.actionButton}><Text style={styles.actionButtonText}>{copy.retry}</Text></Pressable>
          </View>
        ) : drafts.nextAfter ? (
          <Pressable accessibilityRole="button" onPress={drafts.more} style={styles.moreButton}><Text style={styles.moreButtonText}>{copy.more}</Text></Pressable>
        ) : null}
    </View>} />;
}

const styles = StyleSheet.create({
  list: { padding: spacing.md, gap: spacing.sm, paddingBottom: spacing.xl },
  row: { borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  card: { flexDirection: "row", alignItems: "center", padding: spacing.sm + 2, gap: spacing.sm },
  pressed: { opacity: 0.7 },
  image: { width: 68, height: 84, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  body: { flex: 1, minWidth: 0, gap: spacing.xs },
  titleRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.xs },
  title: { ...typography.body, fontWeight: "700", color: colors.ink },
  metaRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexWrap: "wrap" },
  meta: { ...typography.caption, color: colors.muted },
  badge: { borderRadius: radii.pill, paddingHorizontal: 8, paddingVertical: 2 },
  badgeReady: { backgroundColor: colors.successSoft },
  badgeReadyText: { fontSize: 11, lineHeight: 14, fontWeight: "700", color: colors.success },
  badgeProgress: { backgroundColor: colors.tealSoft },
  badgeProgressText: { fontSize: 11, lineHeight: 14, fontWeight: "700", color: colors.teal },
  badgeText: { fontSize: 11, lineHeight: 14, fontWeight: "700" },
  retryInline: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingVertical: spacing.xs, alignItems: "center" },
  retryInlineText: { ...typography.small, color: colors.teal, fontWeight: "700" },
  empty: { alignItems: "center", paddingVertical: spacing.xl, paddingHorizontal: spacing.md, gap: spacing.xs },
  emptyIcon: { width: 54, height: 54, borderRadius: 27, backgroundColor: colors.raisedSurface, alignItems: "center", justifyContent: "center", marginBottom: spacing.xxs },
  emptyHeading: { ...typography.body, fontWeight: "700", color: colors.ink, textAlign: "center" },
  emptyHint: { ...typography.small, color: colors.muted, textAlign: "center" },
  footer: { gap: spacing.sm, marginTop: spacing.xs },
  expiredSection: { borderRadius: radii.lg, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, overflow: "hidden" },
  expiredToggle: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  expiredToggleText: { ...typography.small, fontWeight: "700", color: colors.muted },
  expiredToggleChevron: { fontSize: 14, color: colors.muted },
  expiredList: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, padding: spacing.xs, gap: spacing.xs },
  expiredRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs + 2, borderRadius: radii.md, backgroundColor: colors.surface },
  expiredThumb: { width: 42, height: 50, borderRadius: radii.xs, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  expiredTitle: { ...typography.small, fontWeight: "600", color: colors.muted },
  expiredMeta: { ...typography.caption, color: colors.quiet },
  badgeExpired: { borderRadius: radii.pill, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: colors.softFill },
  badgeExpiredText: { fontSize: 11, lineHeight: 14, fontWeight: "600", color: colors.muted },
  spinner: { paddingVertical: spacing.md },
  errorBox: { alignItems: "center", gap: spacing.xs, paddingVertical: spacing.sm },
  errorText: { ...typography.small, color: colors.rose, textAlign: "center" },
  actionButton: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginTop: spacing.xs },
  actionButtonText: { ...typography.label, color: colors.inverse },
  moreButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  moreButtonText: { ...typography.label, color: colors.ink },
});
