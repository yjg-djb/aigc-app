import { productFavoritesCopy as copy } from "../../shared/messages/productFavorites.zh-CN.ts";
import { CardsSkeleton } from "../../shared/ui/Skeleton.tsx";
import { useDelayedFlag } from "../../shared/ui/useDelayedFlag.ts";
import { touchProduct } from "../market/usePublicProductDetail.ts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import { createProductFavorites } from "../../shared/commerce/productFavorites.ts";
import { createPublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { useProductGrid } from "../../shared/layout/useProductGrid";
import { colors, productCards, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { ProfileEmptyState } from "./ProfileEmptyState.tsx";

type Item = { id: string; name: string; cover: string | null; price?: string | null; unavailable?: boolean };

function extractFavoritePrice(detail: {
  readonly value?: {
    readonly product?: { readonly basePrice?: number; readonly minPrice?: number; readonly currency?: string };
    readonly variants?: { readonly items?: readonly { readonly price?: number }[] };
  };
}): string | null {
  const product = detail.value?.product;
  if (!product) return null;
  const currency = typeof product.currency === "string" && product.currency.trim() ? product.currency : "CNY";
  const amount = typeof product.minPrice === "number" && Number.isFinite(product.minPrice)
    ? product.minPrice
    : typeof product.basePrice === "number" && Number.isFinite(product.basePrice)
      ? product.basePrice
      : typeof detail.value?.variants?.items?.[0]?.price === "number" && Number.isFinite(detail.value.variants.items[0].price)
        ? detail.value.variants.items[0].price
        : null;
  if (amount === null) return null;
  const formatted = formatMoney(amount, currency);
  return formatted === "—" ? null : formatted;
}

export function ProfileProductFavorites({
  onOpenProduct,
  onOpenAccount,
  onExplore,
  dismissOverlaySignal,
  onOverlayActiveChange,
  onOverlayTouchStart,
}: {
  onOpenProduct: (id: string) => void;
  onOpenAccount: () => void;
  onExplore?: () => void;
  dismissOverlaySignal?: number;
  onOverlayActiveChange?: (active: boolean) => void;
  onOverlayTouchStart?: () => void;
}) {
  const viewport = useWindowDimensions();
  const grid = useProductGrid(viewport.fontScale >= 1.6 || viewport.width < 360 ? 1 : 2);
  const session = useMobileSession(), binding = resolveCommerceReadSession(session).binding;
  const { active, revision, client, isActive } = useScreenRequestGate(!!binding);
  const [retry, setRetry] = useState(0);
  const [activeAction, setActiveAction] = useState<{ readonly id: string; readonly binding: string | null; readonly revision: number; readonly dismissSignal: number | undefined } | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [state, setState] = useState<{ binding: string | null; items: Item[]; cursor: string | null; busy: boolean; error: boolean }>({ binding, items: [], cursor: null, busy: true, error: false });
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
    let live = true, busy = false, items: Item[] = [], cursor: string | null = null;
    const fence = () => { if (!live || !isActive()) throw Error("FAVORITES_SCREEN_INACTIVE"); };
    const favorites = createProductFavorites(client, binding, fence);
    const catalog = createPublicCatalogRepository(client, { publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined });
    async function load() {
      if (busy) return; busy = true;
      items = items.filter(item => !removedIdsRef.current.has(item.id));
      setState({ binding, items, cursor, busy: true, error: false });
      try {
        const page = await favorites.list(cursor);
        const next = await Promise.all(page.items.map(async item => {
          try { const detail = await catalog.getProductDetail(item.productId, { variantLimit: 1, reviewLimit: 1 }); fence();
            return { id: item.productId, name: detail.value.product.name, cover: detail.value.product.coverUrl, price: extractFavoritePrice(detail) };
          } catch (error) {
            fence();
            if (isMobileApiError(error) && error.status === 404) return { id: item.productId, name: copy.unavailableProduct, cover: null, price: null, unavailable: true };
            throw error;
          }
        }));
        fence();
        if (page.nextCursor && page.nextCursor === cursor) throw Error("FAVORITES_CURSOR_STALLED");
        items = items.filter(item => !removedIdsRef.current.has(item.id));
        const known = new Set(items.map(item => item.id));
        items = [...items, ...next.filter(item => !known.has(item.id) && !removedIdsRef.current.has(item.id))];
        cursor = page.nextCursor;
        setState({ binding, items, cursor, busy: false, error: false });
      } catch { if (live && isActive()) setState({ binding, items: items.filter(item => !removedIdsRef.current.has(item.id)), cursor, busy: false, error: true }); }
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
        removedIdsRef.current.add(productId);
        setState(prev => prev.binding === binding ? { ...prev, items: prev.items.filter(item => item.id !== productId) } : prev);
        setActiveAction(current => current?.id === productId ? null : current);
      }
    } catch {
      if (isActive()) {
        setRemoveError("取消收藏失败，请稍后重试。");
        setActiveAction(current => current?.id === productId ? null : current);
      }
    } finally {
      if (isActive()) setRemovingId(null);
    }
  }

  const current = state.binding === binding ? state : { items: [], busy: true, error: false, cursor: null };
  const showInitialSkeleton = useDelayedFlag(Boolean(binding) && current.busy && !current.items.length, 220);
  if (!binding) return <Pressable accessibilityRole="button" onPress={onOpenAccount} style={styles.action}><Text style={styles.body}>{copy.signIn}</Text></Pressable>;
  return <View onLayout={grid.onLayout} style={styles.root}>
    {removeError ? <Text accessibilityRole="alert" style={styles.removeError}>{removeError}</Text> : null}
    {current.items.map(item => {
      const overlayOpen = activeActionId === item.id;
      return (
        <View key={item.id} style={[styles.item, { width: grid.cardWidth }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.view(item.name)}
            accessibilityActions={[{ name: "remove", label: `取消收藏${item.name}` }]}
            onAccessibilityAction={(event) => {
              if (event.nativeEvent.actionName === "remove") void removeFavorite(item.id);
            }}
            delayLongPress={350}
            onLongPress={() => setActiveAction({ id: item.id, binding, revision, dismissSignal: dismissOverlaySignal })}
            onPress={() => {
              if (activeActionId !== null) {
                setActiveAction(null);
                return;
              }
              if (!item.unavailable) onOpenProduct(item.id);
            }}
            onPressIn={() => { if (!item.unavailable) touchProduct({ id: item.id, name: item.name, coverUrl: item.cover ?? null }); }}
            style={({ pressed }) => [item.unavailable && styles.unavailableCard, !item.unavailable && pressed && styles.pressed]}
          >
            {item.cover ? <RemoteImage uri={item.cover} label={item.name} usage="thumbnail" resizeMode="contain" style={styles.image} /> : <View style={styles.image} />}
            <View style={styles.details}>
              <Text numberOfLines={1} style={styles.title}>{item.name}</Text>
              {item.price ? <Text numberOfLines={1} style={styles.price}>{item.price}</Text> : null}
            </View>
          </Pressable>
          {overlayOpen ? (
            <View onTouchStart={onOverlayTouchStart} style={styles.actionOverlay}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`关闭${item.name}操作`}
                disabled={removingId === item.id}
                onPress={() => setActiveAction(null)}
                style={styles.actionBackdrop}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`取消收藏${item.name}`}
                disabled={removingId !== null}
                hitSlop={touchTargets.compactIconHitSlop}
                onPress={() => void removeFavorite(item.id)}
                style={({ pressed }) => [styles.actionPill, (pressed || removingId === item.id) && styles.dim]}
              >
                <Text style={styles.actionPillText}>{removingId === item.id ? "移除中…" : "取消收藏"}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      );
    })}
    {current.busy ? (current.items.length ? <ActivityIndicator accessibilityLabel={copy.loading} /> : showInitialSkeleton ? <CardsSkeleton label={copy.loading} count={4} imageHeight={150} style={{ width: "100%" }} /> : null) : current.error
      ? <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)} style={styles.action}><Text style={styles.body}>{copy.listError}</Text></Pressable>
      : !current.items.length
        ? (
          <ProfileEmptyState
            icon="package"
            title={copy.empty}
            body={copy.emptyBody}
            actionLabel={onExplore ? copy.explore : undefined}
            onAction={onExplore}
          />
        )
        : null}
    {current.cursor && !current.error ? <Pressable accessibilityRole="button" disabled={current.busy} onPress={() => loadNext.current?.()} style={styles.action}><Text style={styles.body}>{copy.more}</Text></Pressable> : null}
  </View>;
}
const styles = StyleSheet.create({
  root: { flexDirection: "row", flexWrap: "wrap", gap: productCards.gap, marginHorizontal: productCards.gutter - spacing.md },
  item: { position: "relative", minHeight: touchTargets.minimum, borderRadius: productCards.radius, overflow: "hidden", backgroundColor: colors.surface },
  unavailableCard: { opacity: 0.6 },
  image: { width: "100%", aspectRatio: productCards.imageAspectRatio, backgroundColor: "#EBEBEB" },
  details: { paddingHorizontal: 10, paddingVertical: 8, gap: 3 },
  title: { ...typography.label, lineHeight: 18, color: colors.ink },
  price: { ...typography.small, lineHeight: 18, fontWeight: "700", color: colors.ink },
  actionOverlay: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(17,19,24,0.56)", alignItems: "center", justifyContent: "center" },
  actionBackdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  actionPill: { minHeight: 36, paddingHorizontal: 18, paddingVertical: 8, borderRadius: radii.xs, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", shadowColor: "#000000", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.16, shadowRadius: 10, elevation: 4 },
  actionPillText: { ...typography.label, color: colors.rose },
  removeError: { width: "100%", ...typography.small, color: colors.rose, paddingHorizontal: spacing.sm },
  pressed: { opacity: 0.72 },
  dim: { opacity: 0.5 },
  body: { ...typography.body, color: colors.secondaryInk, flexShrink: 1 },
  action: { width: "100%", minHeight: touchTargets.minimum, justifyContent: "center", alignItems: "center", padding: spacing.md },
});
