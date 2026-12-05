import { useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { createPublicContentRepository } from "../../shared/content/publicContentRepository.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { useProductGrid } from "../../shared/layout/useProductGrid";
import { savedWorksCopy as copy } from "../../shared/messages/productFavorites.zh-CN.ts";
import { colors, productCards, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { CardsSkeleton } from "../../shared/ui/Skeleton.tsx";

type State = {
  binding: string | null;
  items: PublicContent[];
  cursor: string | null;
  busy: boolean;
  error: boolean;
};

export function ProfileSavedWorks({ onOpenWork, onOpenAccount, onExplore }: {
  readonly onOpenWork?: (id: string) => void;
  readonly onOpenAccount: () => void;
  readonly onExplore: () => void;
}) {
  const viewport = useWindowDimensions();
  const grid = useProductGrid(viewport.fontScale >= 1.6 || viewport.width < 360 ? 1 : 2);
  const session = useMobileSession();
  const binding = resolveCommerceReadSession(session).binding;
  const { active, revision, client, isActive } = useScreenRequestGate(!!binding);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<State>({ binding, items: [], cursor: null, busy: true, error: false });
  const loadNext = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    if (!binding || !active) return;
    let live = true;
    let busy = false;
    let items: PublicContent[] = [];
    let cursor: string | null = null;
    const fence = () => { if (!live || !isActive()) throw Error("SAVED_WORKS_SCREEN_INACTIVE"); };
    const repository = createPublicContentRepository(client, {
      publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined,
    });
    async function load() {
      if (busy) return;
      busy = true;
      setState({ binding, items, cursor, busy: true, error: false });
      try {
        const read = await repository.listSaved({ cursor, limit: 20 });
        fence();
        const known = new Set(items.map(item => item.id));
        items = [...items, ...read.value.items.filter(item => !known.has(item.id))];
        cursor = read.value.nextCursor;
        setState({ binding, items, cursor, busy: false, error: false });
      } catch {
        if (live && isActive()) setState({ binding, items, cursor, busy: false, error: true });
      } finally {
        busy = false;
      }
    }
    loadNext.current = () => { void load(); };
    void load();
    return () => { live = false; loadNext.current = null; };
  }, [binding, active, revision, retry, client, isActive]);

  if (!binding) {
    return (
      <Pressable accessibilityRole="button" onPress={onOpenAccount} style={styles.action}>
        <Text style={styles.body}>{copy.signIn}</Text>
      </Pressable>
    );
  }

  const current = state.binding === binding ? state : { items: [], busy: true, error: false, cursor: null };
  return (
    <View onLayout={grid.onLayout} style={styles.root}>
      {current.items.map(item => (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          accessibilityLabel={copy.view(item.title)}
          onPress={() => onOpenWork?.(item.id)}
          style={({ pressed }) => [styles.item, { width: grid.cardWidth }, pressed && styles.pressed]}
        >
          <View style={styles.imageWrap}>
            {item.coverUrl
              ? <RemoteImage uri={item.coverUrl} label={item.title} usage="thumbnail" resizeMode="cover" style={styles.image} />
              : <View style={styles.image} />}
            {item.kind === "video" ? <View style={styles.badge}><Text style={styles.badgeText}>{copy.video}</Text></View> : null}
          </View>
          <View style={styles.details}>
            <Text numberOfLines={2} style={styles.title}>{item.title}</Text>
            <Text numberOfLines={1} style={styles.author}>{item.author.name}</Text>
          </View>
        </Pressable>
      ))}
      {current.busy
        ? (current.items.length
          ? <View style={styles.action}><ActivityIndicator accessibilityLabel={copy.loading} /></View>
          : <CardsSkeleton label={copy.loading} count={4} imageHeight={150} style={{ width: "100%" }} />)
        : current.error
          ? <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)} style={styles.action}><Text style={styles.body}>{copy.listError}</Text></Pressable>
          : !current.items.length
            ? (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>{copy.empty}</Text>
                <Pressable accessibilityRole="button" onPress={onExplore} style={({ pressed }) => [styles.exploreButton, pressed && styles.pressed]}>
                  <Text style={styles.exploreButtonText}>{copy.explore}</Text>
                </Pressable>
              </View>
            )
            : null}
      {current.cursor && !current.error
        ? <Pressable accessibilityRole="button" disabled={current.busy} onPress={() => loadNext.current?.()} style={styles.action}><Text style={styles.body}>{copy.more}</Text></Pressable>
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flexDirection: "row", flexWrap: "wrap", gap: productCards.gap, marginHorizontal: productCards.gutter - spacing.md },
  item: { minHeight: touchTargets.minimum, borderRadius: productCards.radius, overflow: "hidden", backgroundColor: colors.surface },
  imageWrap: { position: "relative" },
  image: { width: "100%", aspectRatio: productCards.imageAspectRatio, backgroundColor: colors.softFill },
  badge: { position: "absolute", left: 6, top: 6, borderRadius: radii.pill, backgroundColor: colors.glass, paddingHorizontal: spacing.xs, paddingVertical: 2 },
  badgeText: { ...typography.utility, color: colors.ink, fontWeight: "800" },
  details: { padding: spacing.sm, gap: spacing.xxs },
  title: { ...typography.label, color: colors.ink },
  author: { ...typography.utility, color: colors.secondaryInk },
  body: { ...typography.body, color: colors.secondaryInk, flexShrink: 1 },
  action: { width: "100%", minHeight: touchTargets.minimum, justifyContent: "center", alignItems: "center", padding: spacing.md },
  empty: { width: "100%", minHeight: 200, alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.lg },
  emptyTitle: { ...typography.heading, color: colors.ink },
  exploreButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  exploreButtonText: { ...typography.small, color: colors.inverse, fontWeight: "800" },
  pressed: { opacity: 0.68 },
});
