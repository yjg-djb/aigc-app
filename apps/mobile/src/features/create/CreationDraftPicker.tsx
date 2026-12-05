import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { DesignerDraftItem } from "../../shared/ai/designerWorkspaceClient.ts";
import { creationDraftCopy as copy } from "../../shared/messages/creationDrafts.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { draftTime } from "./draftTime.ts";
import type { CreationWorkspaceRegistry } from "./creationWorkspaceRegistry.ts";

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
    <View style={styles.header}><Text accessibilityRole="header" style={styles.title}>{copy.open}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><OutlineIcon name="close" size={20} /></Pressable></View>
    <FlatList data={state.items} keyExtractor={item => item.sessionId} contentContainerStyle={styles.list}
      renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={`${item.template.title}，${item.summary}`} onPress={() => onSelect(item)} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
        {item.coverUrl ? <RemoteImage uri={item.coverUrl} label={`${item.template.title}商品图`} usage="thumbnail" resizeMode="cover" style={styles.thumb} /> : <OutlineIcon name="draft" />}<View style={styles.body}><Text style={styles.label}>{item.template.title}</Text><Text numberOfLines={2} style={styles.meta}>{item.summary || copy.unnamed}</Text>
          <Text style={styles.meta}>{draftTime(item.updatedAt)}{registry.error(item.sessionId) ? ` · ${copy.local}` : ""}</Text></View>
      </Pressable>}
      ListEmptyComponent={<Text style={styles.meta}>{state.loading ? copy.loading : !state.error ? copy.empty : ""}</Text>}
      ListFooterComponent={<View>{state.loading ? <ActivityIndicator color={colors.teal} /> : state.error ? <Pressable accessibilityRole="button" onPress={() => { setState(prior => ({ ...prior, loading: true, error: false })); setRevision(value => value + 1); }} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.meta}>{copy.error} · {copy.retry}</Text></Pressable>
        : state.nextCursor ? <Pressable accessibilityRole="button" onPress={() => { setState(prior => ({ ...prior, loading: true, error: false })); setCursor(state.nextCursor!); }} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.meta}>{copy.more}</Text></Pressable> : null}</View>} />
  </View>;
}
const styles = StyleSheet.create({
  pressed: { opacity: 0.65 }, thumb: { width: 48, height: 48, borderRadius: radii.sm, backgroundColor: colors.softFill },
  screen: { flex: 1, backgroundColor: colors.canvas, padding: spacing.md }, header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.md },
  title: { ...typography.title, color: colors.ink }, label: { ...typography.body, color: colors.ink, fontWeight: "700" }, meta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  list: { gap: spacing.sm, paddingBottom: spacing.lg }, body: { flex: 1, minWidth: 0 }, card: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface },
  action: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
});
