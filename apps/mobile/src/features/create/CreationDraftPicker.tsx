import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { DesignerDraftItem } from "../../shared/ai/designerWorkspaceClient.ts";
import { creationDraftCopy as copy } from "../../shared/messages/creationDrafts.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { draftTime } from "./draftTime.ts";
import type { CreationWorkspaceRegistry } from "./creationWorkspaceRegistry.ts";

function cleanSummary(item: DesignerDraftItem): string {
  const summary = item.summary.trim();
  return !summary || summary === copy.unnamed ? "" : summary;
}

export function CreationDraftPicker({ registry, onSelect, onClose }: { registry: CreationWorkspaceRegistry; onSelect: (item: DesignerDraftItem) => void; onClose: () => void }) {
  const [revision, setRevision] = useState(0);
  const [cursor, setCursor] = useState<string>();
  const [state, setState] = useState({ items: registry.localDrafts(), nextCursor: null as string | null, loading: true, error: false });
  useEffect(() => {
    let owned = true;
    void registry.retryPending().then(() => registry.storage.drafts(cursor)).then(page => {
      if (!owned) return;
      setState(prior => {
        const all = new Map((cursor ? prior.items : []).map(item => [item.sessionId, item]));
        for (const item of [...page.items, ...registry.localDrafts()]) all.set(item.sessionId, item);
        return { items: [...all.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), nextCursor: page.nextCursor, loading: false, error: false };
      });
    }).catch(() => { if (owned) setState(prior => ({ ...prior, items: cursor ? prior.items : registry.localDrafts(), loading: false, error: true })); });
    return () => { owned = false; };
  }, [registry, cursor, revision]);

  return <View style={styles.screen} accessibilityViewIsModal>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>{copy.open}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}>
        <OutlineIcon name="close" size={20} />
      </Pressable>
    </View>

    <FlatList data={state.items} keyExtractor={item => item.sessionId} contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}
      renderItem={({ item }) => {
        const summary = cleanSummary(item);
        const unsynced = Boolean(registry.error(item.sessionId));
        const time = draftTime(item.updatedAt);
        const footerMeta = [item.storeName, time, unsynced ? copy.local : ""].filter(Boolean).join(" · ");
        return <Pressable accessibilityRole="button" accessibilityLabel={summary ? `${item.template.title}，${summary}` : item.template.title} onPress={() => onSelect(item)}
          style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
          {item.coverUrl ? (
            <RemoteImage uri={item.coverUrl} label={`${item.template.title}商品图`} usage="thumbnail" resizeMode="cover" style={styles.thumb} />
          ) : (
            <View style={styles.thumbPlaceholder}><OutlineIcon name="draft" size={22} color={colors.muted} /></View>
          )}
          <View style={styles.body}>
            <Text numberOfLines={1} style={styles.label}>{item.template.title}</Text>
            {summary ? <Text numberOfLines={2} style={styles.summary}>{summary}</Text> : null}
            <Text numberOfLines={1} style={[styles.meta, unsynced && styles.metaWarn]}>{footerMeta || time}</Text>
          </View>
          <View style={styles.chevron}><AppIcon name="chevron-right" size={16} color={colors.signal} /></View>
        </Pressable>;
      }}
      ListEmptyComponent={
        state.loading ? <View style={styles.emptyState}><ActivityIndicator color={colors.ink} /><Text style={styles.emptyMeta}>{copy.loading}</Text></View>
          : !state.error ? <View style={styles.emptyState}>
            <View style={styles.emptyIcon}><OutlineIcon name="draft" size={26} color={colors.muted} /></View>
            <Text style={styles.emptyTitle}>{copy.empty}</Text>
          </View> : null
      }
      ListFooterComponent={<View style={styles.footer}>
        {state.loading && state.items.length > 0 ? <ActivityIndicator color={colors.teal} /> : null}
        {state.error ? (
          <Pressable accessibilityRole="button" onPress={() => { setState(prior => ({ ...prior, loading: true, error: false })); setRevision(value => value + 1); }}
            style={({ pressed }) => [styles.footerButton, pressed && styles.pressed]}>
            <Text style={styles.footerButtonText}>{copy.error} · {copy.retry}</Text>
          </Pressable>
        ) : state.nextCursor ? (
          <Pressable accessibilityRole="button" onPress={() => { setState(prior => ({ ...prior, loading: true, error: false })); setCursor(state.nextCursor!); }}
            style={({ pressed }) => [styles.footerButton, pressed && styles.pressed]}>
            <Text style={styles.footerButtonText}>{copy.more}</Text>
          </Pressable>
        ) : null}
      </View>} />
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: spacing.md, paddingTop: spacing.md },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.md },
  title: { ...typography.title, color: colors.ink },
  closeBtn: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  list: { gap: spacing.sm, paddingBottom: spacing.xl },
  card: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.sm + 2, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadows.card },
  thumb: { width: 58, height: 58, borderRadius: radii.md, backgroundColor: colors.softFill },
  thumbPlaceholder: { width: 58, height: 58, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  body: { flex: 1, minWidth: 0, gap: 3 },
  label: { ...typography.body, color: colors.ink, fontWeight: "700" },
  summary: { ...typography.small, color: colors.secondaryInk },
  meta: { ...typography.caption, color: colors.muted },
  metaWarn: { color: colors.rose },
  chevron: { paddingLeft: 2 },
  emptyState: { alignItems: "center", justifyContent: "center", paddingVertical: spacing.xxl, gap: spacing.sm },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  emptyTitle: { ...typography.body, color: colors.muted, fontWeight: "600" },
  emptyMeta: { ...typography.small, color: colors.muted },
  footer: { paddingVertical: spacing.sm, alignItems: "center" },
  footerButton: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  footerButtonText: { ...typography.small, color: colors.ink, fontWeight: "700" },
  pressed: { opacity: 0.68 },
});
