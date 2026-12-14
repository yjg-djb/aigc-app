import { productFavoritesCopy as copy } from "../../shared/messages/productFavorites.zh-CN.ts";
import { CardsSkeleton } from "../../shared/ui/Skeleton.tsx";
import { touchProduct } from "../market/usePublicProductDetail.ts";
import { useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { createProductFavorites } from "../../shared/commerce/productFavorites.ts";
import { createPublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { useProductGrid } from "../../shared/layout/useProductGrid";
import { colors, productCards, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";

type Item = { id: string; name: string; cover: string | null; unavailable?: boolean };
export function ProfileProductFavorites({ onOpenProduct, onOpenAccount, onExplore }: { onOpenProduct: (id: string) => void; onOpenAccount: () => void; onExplore?: () => void }) {
  const viewport = useWindowDimensions();
  const grid = useProductGrid(viewport.fontScale >= 1.6 || viewport.width < 360 ? 1 : 2);
  const session = useMobileSession(), binding = resolveCommerceReadSession(session).binding;
  const { active, revision, client, isActive } = useScreenRequestGate(!!binding);
  const [retry, setRetry] = useState(0);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [state, setState] = useState<{ binding: string | null; items: Item[]; cursor: string | null; busy: boolean; error: boolean }>({ binding, items: [], cursor: null, busy: true, error: false });
  const loadNext = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!binding || !active) return;
    let live = true, busy = false, items: Item[] = [], cursor: string | null = null;
    const fence = () => { if (!live || !isActive()) throw Error("FAVORITES_SCREEN_INACTIVE"); };
    const favorites = createProductFavorites(client, binding, fence);
    const catalog = createPublicCatalogRepository(client, { publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined });
    async function load() {
      if (busy) return; busy = true;
      setState({ binding, items, cursor, busy: true, error: false });
      try {
        const page = await favorites.list(cursor);
        const next = await Promise.all(page.items.map(async item => {
          try { const detail = await catalog.getProductDetail(item.productId, { variantLimit: 1, reviewLimit: 1 }); fence();
            return { id: item.productId, name: detail.value.product.name, cover: detail.value.product.coverUrl };
          } catch (error) {
            fence();
            if (isMobileApiError(error) && error.status === 404) return { id: item.productId, name: copy.unavailableProduct, cover: null, unavailable: true };
            throw error;
          }
        }));
        fence();
        if (page.nextCursor && page.nextCursor === cursor) throw Error("FAVORITES_CURSOR_STALLED");
        const known = new Set(items.map(item => item.id)); items = [...items, ...next.filter(item => !known.has(item.id))]; cursor = page.nextCursor;
        setState({ binding, items, cursor, busy: false, error: false });
      } catch { if (live && isActive()) setState({ binding, items, cursor, busy: false, error: true }); }
      finally { busy = false; }
    }
    loadNext.current = () => { void load(); }; void load();
    return () => { live = false; loadNext.current = null; };
  }, [binding, active, revision, retry, client, isActive]);

  async function removeFavorite(productId: string) {
    if (!binding || !active || removingId) return;
    setRemovingId(productId);
    setRemoveError(null);
    try {
      const fence = () => { if (!isActive()) throw Error("FAVORITES_SCREEN_INACTIVE"); };
      const favorites = createProductFavorites(client, binding, fence);
      const key = createSessionBoundIdempotencyKey(binding, "product-favorite");
      await favorites.set(productId, false, key);
      if (isActive()) {
        setState(prev => prev.binding === binding ? { ...prev, items: prev.items.filter(item => item.id !== productId) } : prev);
      }
    } catch {
      if (isActive()) setRemoveError("取消收藏失败，请稍后重试。");
    } finally {
      if (isActive()) setRemovingId(null);
    }
  }

  if (!binding) return <Pressable accessibilityRole="button" onPress={onOpenAccount} style={styles.action}><Text style={styles.body}>{copy.signIn}</Text></Pressable>;
  const current = state.binding === binding ? state : { items: [], busy: true, error: false, cursor: null };
  return <View onLayout={grid.onLayout} style={styles.root}>
    {removeError ? <Text accessibilityRole="alert" style={styles.removeError}>{removeError}</Text> : null}
    {current.items.map(item => (
      <View key={item.id} style={[styles.item, { width: grid.cardWidth }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.view(item.name)}
          disabled={item.unavailable}
          onPress={() => { if (!item.unavailable) onOpenProduct(item.id); }}
          onPressIn={() => { if (!item.unavailable) touchProduct({ id: item.id, name: item.name, coverUrl: item.cover ?? null }); }}
          style={item.unavailable ? styles.unavailableCard : undefined}
        >
          {item.cover ? <RemoteImage uri={item.cover} label={item.name} usage="thumbnail" resizeMode="cover" style={styles.image} /> : <View style={styles.image} />}
          <Text numberOfLines={2} style={styles.title}>{item.name}</Text>
        </Pressable>
        <View style={styles.itemFoot}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`取消收藏${item.name}`}
            disabled={removingId !== null}
            onPress={() => void removeFavorite(item.id)}
            style={({ pressed }) => [styles.removeBtn, (pressed || removingId === item.id) && styles.dim]}
          >
            <Text style={styles.removeBtnText}>{removingId === item.id ? "移除中…" : "取消收藏"}</Text>
          </Pressable>
        </View>
      </View>
    ))}
    {current.busy ? (current.items.length ? <ActivityIndicator accessibilityLabel={copy.loading} /> : <CardsSkeleton label={copy.loading} count={4} imageHeight={150} style={{ width: "100%" }} />) : current.error
      ? <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)} style={styles.action}><Text style={styles.body}>{copy.listError}</Text></Pressable>
      : !current.items.length
        ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{copy.empty}</Text>
            {onExplore ? (
              <Pressable accessibilityRole="button" onPress={onExplore} style={({ pressed }) => [styles.exploreButton, pressed && styles.pressed]}>
                <Text style={styles.exploreButtonText}>{copy.explore}</Text>
              </Pressable>
            ) : null}
          </View>
        )
        : null}
    {current.cursor && !current.error ? <Pressable accessibilityRole="button" disabled={current.busy} onPress={() => loadNext.current?.()} style={styles.action}><Text style={styles.body}>{copy.more}</Text></Pressable> : null}
  </View>;
}
const styles = StyleSheet.create({
  root: { flexDirection: "row", flexWrap: "wrap", gap: productCards.gap, marginHorizontal: productCards.gutter - spacing.md },
  item: { minHeight: touchTargets.minimum, borderRadius: productCards.radius, overflow: "hidden", backgroundColor: colors.surface },
  unavailableCard: { opacity: 0.6 },
  image: { width: "100%", aspectRatio: productCards.imageAspectRatio, backgroundColor: colors.softFill },
  title: { ...typography.label, color: colors.ink, paddingHorizontal: spacing.sm, paddingTop: spacing.sm, paddingBottom: spacing.xs },
  itemFoot: { flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: spacing.sm, paddingBottom: spacing.sm },
  removeBtn: { paddingHorizontal: spacing.xs, paddingVertical: 4, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  removeBtnText: { ...typography.caption, color: colors.muted },
  removeError: { width: "100%", ...typography.small, color: colors.rose, paddingHorizontal: spacing.sm },
  dim: { opacity: 0.5 },
  body: { ...typography.body, color: colors.secondaryInk, flexShrink: 1 },
  action: { width: "100%", minHeight: touchTargets.minimum, justifyContent: "center", alignItems: "center", padding: spacing.md },
  empty: { width: "100%", minHeight: 200, alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.lg },
  emptyTitle: { ...typography.heading, color: colors.ink },
  exploreButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  exploreButtonText: { ...typography.small, color: colors.inverse, fontWeight: "800" },
  pressed: { opacity: 0.68 },
});
