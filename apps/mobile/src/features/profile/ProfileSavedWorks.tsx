import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { createPublicContentRepository } from "../../shared/content/publicContentRepository.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { cleanPublicContentBody, cleanPublicContentTitle } from "../../shared/content/storyBody.ts";
import { useProductGrid } from "../../shared/layout/useProductGrid";
import { savedWorksCopy as copy } from "../../shared/messages/productFavorites.zh-CN.ts";
import { colors, productCards, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { CardsSkeleton } from "../../shared/ui/Skeleton.tsx";
import { useDelayedFlag } from "../../shared/ui/useDelayedFlag.ts";
import { ProfileEmptyState } from "./ProfileEmptyState.tsx";

type State = {
  binding: string | null;
  items: PublicContent[];
  cursor: string | null;
  busy: boolean;
  error: boolean;
};

export function ProfileSavedWorks({
  onOpenWork,
  onOpenAccount,
  onExplore,
  dismissOverlaySignal,
  onOverlayActiveChange,
  onOverlayTouchStart,
}: {
  readonly onOpenWork?: (id: string) => void;
  readonly onOpenAccount: () => void;
  readonly onExplore: () => void;
  readonly dismissOverlaySignal?: number;
  readonly onOverlayActiveChange?: (active: boolean) => void;
  readonly onOverlayTouchStart?: () => void;
}) {
  const viewport = useWindowDimensions();
  const grid = useProductGrid(viewport.fontScale >= 1.6 || viewport.width < 360 ? 1 : 2);
  const session = useMobileSession();
  const binding = resolveCommerceReadSession(session).binding;
  const { active, revision, client, isActive } = useScreenRequestGate(!!binding);
  const [retry, setRetry] = useState(0);
  const [activeAction, setActiveAction] = useState<{ readonly id: string; readonly binding: string | null; readonly revision: number; readonly dismissSignal: number | undefined } | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [state, setState] = useState<State>({ binding, items: [], cursor: null, busy: true, error: false });
  const loadNext = useRef<(() => void) | null>(null);
  const removedIdsRef = useRef<Set<string>>(new Set());
  const activeActionId = active && activeAction && activeAction.binding === binding && activeAction.revision === revision && activeAction.dismissSignal === dismissOverlaySignal
    ? activeAction.id
    : null;

  useEffect(() => {
    onOverlayActiveChange?.(activeActionId !== null);
    return () => { onOverlayActiveChange?.(false); };
  }, [activeActionId, onOverlayActiveChange]);

  useLayoutEffect(() => {
    if (!binding || !active) return;
    removedIdsRef.current = new Set();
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
      items = items.filter(item => !removedIdsRef.current.has(item.id));
      setState({ binding, items, cursor, busy: true, error: false });
      try {
        const read = await repository.listSaved({ cursor, limit: 20 });
        fence();
        items = items.filter(item => !removedIdsRef.current.has(item.id));
        const known = new Set(items.map(item => item.id));
        items = [...items, ...read.value.items.filter(item => !known.has(item.id) && !removedIdsRef.current.has(item.id))];
        cursor = read.value.nextCursor;
        setState({ binding, items, cursor, busy: false, error: false });
      } catch {
        if (live && isActive()) setState({ binding, items: items.filter(item => !removedIdsRef.current.has(item.id)), cursor, busy: false, error: true });
      } finally {
        busy = false;
      }
    }
    loadNext.current = () => { void load(); };
    void load();
    return () => { live = false; loadNext.current = null; };
  }, [binding, active, revision, retry, client, isActive]);

  async function removeSavedWork(contentId: string) {
    if (!binding || !active || removingId) return;
    setRemovingId(contentId);
    setRemoveError(null);
    try {
      const repository = createPublicContentRepository(client, {
        publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined,
      });
      const key = createSessionBoundIdempotencyKey(binding, "content-save");
      await repository.setReaction(contentId, "save", false, key);
      if (isActive()) {
        removedIdsRef.current.add(contentId);
        setState(prev => prev.binding === binding ? { ...prev, items: prev.items.filter(item => item.id !== contentId) } : prev);
        setActiveAction(current => current?.id === contentId ? null : current);
      }
    } catch {
      if (isActive()) {
        setRemoveError("取消收藏失败，请稍后重试。");
        setActiveAction(current => current?.id === contentId ? null : current);
      }
    } finally {
      if (isActive()) setRemovingId(null);
    }
  }

  const current = state.binding === binding ? state : { items: [], busy: true, error: false, cursor: null };
  const showInitialSkeleton = useDelayedFlag(Boolean(binding) && current.busy && !current.items.length, 220);

  if (!binding) {
    return (
      <Pressable accessibilityRole="button" onPress={onOpenAccount} style={styles.action}>
        <Text style={styles.body}>{copy.signIn}</Text>
      </Pressable>
    );
  }
  return (
    <View onLayout={grid.onLayout} style={styles.root}>
      {removeError ? <Text accessibilityRole="alert" style={styles.removeError}>{removeError}</Text> : null}
      {current.items.map(item => {
        const displayTitle = cleanPublicContentTitle(item.title) || cleanPublicContentBody(item.body) || "精选作品";
        const authorLabel = item.author.name.startsWith("@") ? item.author.name : `@${item.author.name}`;
        const isVideo = item.kind === "video" || Boolean(item.videoUrl);
        const overlayOpen = activeActionId === item.id;
        return (
          <View key={item.id} style={[styles.item, { width: grid.cardWidth }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.view(displayTitle)}
              accessibilityActions={[{ name: "remove", label: `取消收藏${displayTitle}` }]}
              onAccessibilityAction={(event) => {
                if (event.nativeEvent.actionName === "remove") void removeSavedWork(item.id);
              }}
              delayLongPress={350}
              onLongPress={() => setActiveAction({ id: item.id, binding, revision, dismissSignal: dismissOverlaySignal })}
              onPress={() => {
                if (activeActionId !== null) {
                  setActiveAction(null);
                  return;
                }
                onOpenWork?.(item.id);
              }}
              style={({ pressed }) => pressed && styles.pressed}
            >
              <View style={styles.imageWrap}>
                {item.coverUrl
                  ? <RemoteImage uri={item.coverUrl} label={displayTitle} usage="thumbnail" resizeMode="cover" style={styles.image} />
                  : <View style={styles.image} />}
                {isVideo ? (
                  <View pointerEvents="none" accessible={false} style={styles.videoBadge}>
                    <AppIcon color={colors.inverse} name="play" size={9} />
                  </View>
                ) : null}
              </View>
              <View style={styles.details}>
                <Text numberOfLines={1} style={styles.title}>{displayTitle}</Text>
                <Text numberOfLines={1} style={styles.author}>{authorLabel}</Text>
              </View>
            </Pressable>
            {overlayOpen ? (
              <View onTouchStart={onOverlayTouchStart} style={styles.actionOverlay}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`关闭${displayTitle}操作`}
                  disabled={removingId === item.id}
                  onPress={() => setActiveAction(null)}
                  style={styles.actionBackdrop}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`取消收藏${displayTitle}`}
                  disabled={removingId !== null}
                  hitSlop={touchTargets.compactIconHitSlop}
                  onPress={() => void removeSavedWork(item.id)}
                  style={({ pressed }) => [styles.actionPill, (pressed || removingId === item.id) && styles.dim]}
                >
                  <Text style={styles.actionPillText}>{removingId === item.id ? "移除中…" : "取消收藏"}</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        );
      })}
      {current.busy
        ? (current.items.length
          ? <View style={styles.action}><ActivityIndicator accessibilityLabel={copy.loading} /></View>
          : showInitialSkeleton ? <CardsSkeleton label={copy.loading} count={4} imageHeight={150} style={{ width: "100%" }} /> : null)
        : current.error
          ? <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)} style={styles.action}><Text style={styles.body}>{copy.listError}</Text></Pressable>
          : !current.items.length
            ? (
              <ProfileEmptyState
                icon="starOutline"
                title={copy.empty}
                body={copy.emptyBody}
                actionLabel={copy.explore}
                onAction={onExplore}
              />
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
  item: { position: "relative", minHeight: touchTargets.minimum, borderRadius: productCards.radius, overflow: "hidden", backgroundColor: colors.surface },
  imageWrap: { position: "relative" },
  image: { width: "100%", aspectRatio: productCards.imageAspectRatio, backgroundColor: colors.softFill },
  videoBadge: { position: "absolute", top: 8, right: 8, width: 24, height: 24, borderRadius: 12, backgroundColor: "rgba(17,19,24,0.52)", alignItems: "center", justifyContent: "center", paddingLeft: 2 },
  details: { paddingHorizontal: 10, paddingVertical: 8, gap: 3 },
  title: { ...typography.label, lineHeight: 18, color: colors.ink },
  author: { ...typography.caption, lineHeight: 18, color: colors.secondaryInk },
  actionOverlay: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(17,19,24,0.56)", alignItems: "center", justifyContent: "center" },
  actionBackdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  actionPill: { minHeight: 36, paddingHorizontal: 18, paddingVertical: 8, borderRadius: radii.xs, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", shadowColor: "#000000", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.16, shadowRadius: 10, elevation: 4 },
  actionPillText: { ...typography.label, color: colors.rose },
  removeError: { width: "100%", ...typography.small, color: colors.rose, paddingHorizontal: spacing.sm },
  body: { ...typography.body, color: colors.secondaryInk, flexShrink: 1 },
  action: { width: "100%", minHeight: touchTargets.minimum, justifyContent: "center", alignItems: "center", padding: spacing.md },
  pressed: { opacity: 0.68 },
  dim: { opacity: 0.5 },
});
